package com.pat.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.bson.Document;
import com.mongodb.client.gridfs.model.GridFSFile;
import com.pat.repo.domain.Evenement;
import com.pat.repo.domain.FileUploaded;
import com.pat.repo.domain.Member;
import com.pat.repo.EvenementsRepository;
import com.pat.repo.MembersRepository;
import com.pat.service.DiscussionService;
import com.pat.service.FriendsService;
import com.pat.service.ImageCompressionService;
import com.pat.service.MemoryMonitoringService;
import com.pat.util.SafePaths;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.InputStreamResource;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.gridfs.GridFsTemplate;
import org.springframework.data.mongodb.gridfs.GridFsResource;
import org.bson.types.ObjectId;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;




/**
 * Created by patricou on 5/8/2017.
 */
@RestController
public class FileRestController {

    @Value("${app.uploaddir:C:\\temp}")
    private String uploadDir;
    
    @Value("${app.imagemaxsizekb:500}")
    private int imagemaxsizekb;

    /** Same TTL as {@link ImageCompressionService} wall / compression cache (HTTP revalidation hint for browsers). */
    @Value("${app.image.compression.cache.ttl:PT2H}")
    private Duration imageCompressionCacheTtl;
    
    @Autowired
    private EvenementsRepository evenementsRepository;
    @Autowired
    private MembersRepository membersRepository;
    @Autowired
    private GridFsTemplate gridFsTemplate;
    @Autowired
    private MailController mailController;
    @Autowired
    private ImageCompressionService imageCompressionService;
    
    @Autowired
    private MemoryMonitoringService memoryMonitoringService;

    @Autowired
    private FriendsService friendsService;

    @Autowired
    private DiscussionService discussionService;

    private static final Logger log = LoggerFactory.getLogger(FileRestController.class);
    
    // In-memory storage for upload session logs (thread-safe)
    // Map: sessionId -> UploadLogEntry (contains logs and timestamp)
    private final Map<String, UploadLogEntry> uploadLogs = new ConcurrentHashMap<>();
    
    // Maximum number of upload sessions to keep in memory
    private static final int MAX_UPLOAD_SESSIONS = 100;
    
    // Maximum age for upload logs in milliseconds (default: 5 minutes)
    private static final long MAX_LOG_AGE_MS = 5 * 60 * 1000;

    /** Max bytes read into memory when generating optional wall preview (?maxEdge=). */
    private static final long MAX_READ_BYTES_FOR_WALL_PREVIEW = 45L * 1024 * 1024;

    /**
     * Buckets for wall preview cache keys: same canonical size for nearby {@code maxEdge} requests
     * so all users share one JPEG entry in {@link ImageCompressionService}'s compression cache.
     * Always {@code >= requested} (never worse than asked).
     */
    private static final int[] WALL_PREVIEW_MAX_EDGE_BUCKETS = {
        400, 480, 560, 640, 720, 800, 960, 1120, 1280, 1440, 1600, 1920, 2048
    };

    private static int canonicalWallMaxEdge(int requested) {
        int e = Math.min(2048, Math.max(64, requested));
        for (int b : WALL_PREVIEW_MAX_EDGE_BUCKETS) {
            if (e <= b) {
                return b;
            }
        }
        return 2048;
    }

    private long wallPreviewHttpCacheMaxAgeSeconds() {
        Duration ttl = imageCompressionCacheTtl != null ? imageCompressionCacheTtl : Duration.ofHours(2);
        long seconds = (long) Math.ceil(ttl.toMillis() / 1000.0);
        if (seconds <= 0) {
            return TimeUnit.MINUTES.toSeconds(5);
        }
        return Math.min(TimeUnit.DAYS.toSeconds(1), Math.max(TimeUnit.MINUTES.toSeconds(1), seconds));
    }
    
    /**
     * Internal class to store upload log entry with timestamp
     */
    private static class UploadLogEntry {
        final List<String> logs;
        final long createdAt;
        
        UploadLogEntry() {
            this.logs = Collections.synchronizedList(new ArrayList<>());
            this.createdAt = System.currentTimeMillis();
        }
    }

    @RequestMapping( value = "/api/file/test", method = RequestMethod.GET )
    public ResponseEntity<String> testFileEndpoint(){
        
        log.debug("Testing file endpoint configuration");
        
        try {
            if (gridFsTemplate == null) {
                return ResponseEntity.ok("GridFsTemplate is null - MongoDB GridFS not configured");
            }
            
            return ResponseEntity.ok("GridFsTemplate is available - MongoDB GridFS configured");
        } catch (Exception e) {
            log.debug("Error testing file endpoint", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body("Error: " + e.getMessage());
        }
    }

    /**
     * Expose la configuration d'upload utilisée par le frontend pour décider
     * si la modale de compression doit proposer un switch ou simplement
     * informer l'utilisateur que l'image est déjà assez petite.
     *
     * Source: propriété {@code app.imagemaxsizekb} de application.properties.
     */
    @GetMapping(value = "/api/file/upload-config")
    public ResponseEntity<Map<String, Object>> getUploadConfig() {
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("imageMaxSizeKb", imagemaxsizekb);
        return ResponseEntity.ok()
            .cacheControl(CacheControl.maxAge(5, TimeUnit.MINUTES))
            .body(body);
    }
    
    /**
     * Get upload logs (REST endpoint for polling)
     */
    @GetMapping(value = "/api/file/upload-logs/{sessionId}")
    public ResponseEntity<List<String>> getUploadLogs(@PathVariable String sessionId) {
        UploadLogEntry entry = uploadLogs.get(sessionId);
        List<String> logs = entry != null ? entry.logs : Collections.emptyList();
        return ResponseEntity.ok()
            .header(HttpHeaders.CACHE_CONTROL, "no-cache, no-store, must-revalidate")
            .header(HttpHeaders.PRAGMA, "no-cache")
            .header(HttpHeaders.EXPIRES, "0")
            .body(logs);
    }
    
    /**
     * Helper method to add log to session
     */
    private void addUploadLog(String sessionId, String message) {
        // Enforce size limit before adding
        enforceUploadLogsSizeLimit();
        
        uploadLogs.computeIfAbsent(sessionId, k -> new UploadLogEntry())
                  .logs.add(message);
    }
    
    /**
     * Clear logs for a session
     */
    private void clearUploadLogs(String sessionId) {
        uploadLogs.remove(sessionId);
    }
    
    private static byte[] readInputStreamWithLimit(InputStream in, long maxBytes) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        long total = 0;
        int n;
        while ((n = in.read(buf)) >= 0) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("stream exceeds max bytes for preview");
            }
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static String wallPreviewDispositionName(String filename) {
        if (filename == null || filename.isEmpty()) {
            return "wall-preview.jpg";
        }
        int dot = filename.lastIndexOf('.');
        if (dot <= 0) {
            return filename + "_wall.jpg";
        }
        return filename.substring(0, dot) + "_wall.jpg";
    }

    /**
     * Build Content-Disposition header value with proper RFC 5987 encoding for Unicode filenames
     * @param disposition "inline" or "attachment"
     * @param filename The filename (may contain Unicode characters)
     * @return Properly encoded Content-Disposition header value
     */
    private String buildContentDispositionHeader(String disposition, String filename) {
        if (filename == null || filename.isEmpty()) {
            return disposition;
        }
        
        // Create ASCII-safe fallback filename (replace non-ASCII and header-breaking characters)
        String asciiFilename = filename.replaceAll("[^\\x20-\\x7E]", "_").replace("\\", "_").replace("\"", "_");
        String quotedAscii = "\"" + asciiFilename + "\"";
        
        // Encode filename for filename* parameter (RFC 5987)
        try {
            String encodedFilename = URLEncoder.encode(filename, StandardCharsets.UTF_8.toString())
                .replace("+", "%20"); // URLEncoder uses + for spaces, but RFC 5987 uses %20
            
            // Build the header value with both filename (ASCII fallback) and filename* (UTF-8)
            return disposition + "; filename=" + quotedAscii + "; filename*=UTF-8''" + encodedFilename;
        } catch (Exception e) {
            log.warn("Error encoding filename for Content-Disposition header: " + filename, e);
            // Fallback to ASCII version only if encoding fails
            return disposition + "; filename=" + quotedAscii;
        }
    }
    
    /**
     * Enforce size limit on uploadLogs map to prevent memory leak
     */
    private void enforceUploadLogsSizeLimit() {
        if (uploadLogs.size() >= MAX_UPLOAD_SESSIONS) {
            // Remove oldest entries based on timestamp
            List<Map.Entry<String, UploadLogEntry>> sorted = new ArrayList<>(uploadLogs.entrySet());
            sorted.sort(Comparator.comparing(e -> e.getValue().createdAt));
            
            int toRemove = uploadLogs.size() - MAX_UPLOAD_SESSIONS + 1; // +1 to make room
            for (int i = 0; i < toRemove && i < sorted.size(); i++) {
                uploadLogs.remove(sorted.get(i).getKey());
            }
            
            log.debug("Upload logs map size limit reached, removed {} oldest session(s)", toRemove);
        }
    }
    
    /**
     * Periodic cleanup of expired upload logs (runs every minute)
     * This prevents memory leaks from upload logs that were not properly cleaned up
     */
    @Scheduled(fixedRate = 60000) // Every minute
    public void cleanupExpiredUploadLogs() {
        try {
            long now = System.currentTimeMillis();
            int removedCount = 0;
            
            Iterator<Map.Entry<String, UploadLogEntry>> iterator = uploadLogs.entrySet().iterator();
            while (iterator.hasNext()) {
                Map.Entry<String, UploadLogEntry> entry = iterator.next();
                UploadLogEntry logEntry = entry.getValue();
                
                // Remove logs older than MAX_LOG_AGE_MS
                if (now - logEntry.createdAt > MAX_LOG_AGE_MS) {
                    iterator.remove();
                    removedCount++;
                }
            }
            
            // If still too many logs, remove oldest ones
            if (uploadLogs.size() > MAX_UPLOAD_SESSIONS) {
                List<Map.Entry<String, UploadLogEntry>> sorted = new ArrayList<>(uploadLogs.entrySet());
                sorted.sort(Comparator.comparing(e -> e.getValue().createdAt));
                
                int toRemove = uploadLogs.size() - MAX_UPLOAD_SESSIONS;
                for (int i = 0; i < toRemove && i < sorted.size(); i++) {
                    uploadLogs.remove(sorted.get(i).getKey());
                    removedCount++;
                }
            }
            
            if (removedCount > 0) {
                log.debug("Cleaned up {} expired/old upload log sessions. Remaining: {}", removedCount, uploadLogs.size());
            }
        } catch (Exception e) {
            log.error("Error during upload logs cleanup", e);
        }
    }

    @RequestMapping( value = "/api/file/debug/{fileId}", method = RequestMethod.GET )
    public ResponseEntity<String> debugFileEndpoint(@PathVariable String fileId){
        
        log.debug("Debug file endpoint for ID: " + fileId);
        
        try {
            if (gridFsTemplate == null) {
                return ResponseEntity.ok("GridFsTemplate is null");
            }
            
            // Validate ObjectId format
            ObjectId objectId;
            try {
                objectId = new ObjectId(fileId);
                log.debug("ObjectId validation passed: " + objectId);
            } catch (IllegalArgumentException e) {
                return ResponseEntity.ok("Invalid ObjectId format: " + fileId + " - " + e.getMessage());
            }
            
            // Try to get resource
            try {
                GridFsResource gridFsResource = gridFsTemplate.getResource(fileId);
                if (gridFsResource == null) {
                    return ResponseEntity.ok("GridFsResource is null for ID: " + fileId);
                } else {
                    return ResponseEntity.ok("GridFsResource found - Filename: " + gridFsResource.getFilename() + 
                                           ", ContentType: " + gridFsResource.getContentType() + 
                                           ", Length: " + gridFsResource.contentLength());
                }
            } catch (IllegalStateException e) {
                return ResponseEntity.ok("IllegalStateException: " + e.getMessage());
            }
            
        } catch (Exception e) {
            log.debug("Error in debug endpoint", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body("Error: " + e.getMessage());
        }
    }

    @RequestMapping( value = "/api/file/list", method = RequestMethod.GET )
    public ResponseEntity<String> listFilesEndpoint(){
        
        log.debug("List files endpoint");
        
        try {
            if (gridFsTemplate == null) {
                return ResponseEntity.ok("GridFsTemplate is null");
            }
            
            StringBuilder result = new StringBuilder();
            result.append("GridFS Files List:\n");
            result.append("==================\n");
            
            // Try to find any files in GridFS
            try {
                // This will help us see what files actually exist
                result.append("Note: This endpoint lists files in the current GridFS bucket.\n");
                result.append("If your file exists but is not listed here, it might be in:\n");
                result.append("- A different MongoDB database\n");
                result.append("- A different GridFS bucket\n");
                result.append("- A different collection structure\n\n");
                
                result.append("Current MongoDB connection: 192.168.1.39:27018\n");
                result.append("Current database: rando (from application.properties)\n");
                result.append("GridFS bucket: fs (default)\n\n");
                
                result.append("To verify file existence, you can:\n");
                result.append("1. Connect to MongoDB directly using MongoDB Compass\n");
                result.append("2. Check database: rando\n");
                result.append("3. Check collections: fs.files and fs.chunks\n");
                result.append("4. Search for ObjectId: ").append("6847177c50b5ef3eb05f59b3").append("\n");
                
            } catch (Exception e) {
                result.append("Error listing files: ").append(e.getMessage()).append("\n");
            }
            
            return ResponseEntity.ok(result.toString());
            
        } catch (Exception e) {
            log.debug("Error in list endpoint", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body("Error: " + e.getMessage());
        }
    }

    @RequestMapping( value = "/api/file/search/{fileId}", method = RequestMethod.GET )
    public ResponseEntity<String> searchFileEndpoint(@PathVariable String fileId){
        
        log.debug("Search file endpoint for ID: " + fileId);
        
        try {
            if (gridFsTemplate == null) {
                return ResponseEntity.ok("GridFsTemplate is null");
            }
            
            StringBuilder result = new StringBuilder();
            result.append("Searching for file ID: ").append(fileId).append("\n");
            
            // Validate ObjectId format
            ObjectId objectId;
            try {
                objectId = new ObjectId(fileId);
                result.append("✓ ObjectId validation passed: ").append(objectId).append("\n");
            } catch (IllegalArgumentException e) {
                return ResponseEntity.ok("Invalid ObjectId format: " + fileId + " - " + e.getMessage());
            }
            
            // Try different approaches to find the file
            result.append("\n--- Search Methods ---\n");
            
            // Method 1: Direct getResource with string
            try {
                GridFsResource resource1 = gridFsTemplate.getResource(fileId);
                if (resource1 != null) {
                    result.append("✓ Method 1 (getResource with string): FOUND\n");
                    result.append("  Filename: ").append(resource1.getFilename()).append("\n");
                    result.append("  ContentType: ").append(resource1.getContentType()).append("\n");
                    result.append("  Length: ").append(resource1.contentLength()).append("\n");
                } else {
                    result.append("✗ Method 1 (getResource with string): NOT FOUND\n");
                }
            } catch (IllegalStateException e) {
                result.append("✗ Method 1 (getResource with string): ").append(e.getMessage()).append("\n");
            }
            
            // Method 2: Try with ObjectId
            try {
                GridFsResource resource2 = gridFsTemplate.getResource(objectId.toString());
                if (resource2 != null) {
                    result.append("✓ Method 2 (getResource with ObjectId string): FOUND\n");
                    result.append("  Filename: ").append(resource2.getFilename()).append("\n");
                    result.append("  ContentType: ").append(resource2.getContentType()).append("\n");
                    result.append("  Length: ").append(resource2.contentLength()).append("\n");
                } else {
                    result.append("✗ Method 2 (getResource with ObjectId string): NOT FOUND\n");
                }
            } catch (IllegalStateException e) {
                result.append("✗ Method 2 (getResource with ObjectId string): ").append(e.getMessage()).append("\n");
            }
            
            // Method 3: Check GridFS status
            try {
                result.append("\n--- GridFS Status ---\n");
                result.append("GridFsTemplate is available and configured\n");
                result.append("File ID format: ").append(fileId).append(" (24 characters)\n");
                result.append("ObjectId format: ").append(objectId.toString()).append("\n");
            } catch (Exception e) {
                result.append("Error getting GridFS info: ").append(e.getMessage()).append("\n");
            }
            
            return ResponseEntity.ok(result.toString());
            
        } catch (Exception e) {
            log.debug("Error in search endpoint", e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body("Error: " + e.getMessage());
        }
    }

    @RequestMapping( value = "/api/file/{fileId}", method = RequestMethod.GET )
    public ResponseEntity< InputStreamResource> getFile(@PathVariable String fileId,
            @RequestParam(value = "maxEdge", required = false) Integer maxEdgeParam,
            HttpServletRequest request, HttpServletResponse response){
        
        log.debug("[GET_FILE] Request received: fileId={}", fileId);

        try {
            // Check if GridFsTemplate is available
            if (gridFsTemplate == null) {
                log.debug("[GET_FILE] Rejected: GridFsTemplate is null (GridFS not configured)");
                return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(new InputStreamResource(new java.io.ByteArrayInputStream("GridFS not configured".getBytes())));
            }

            // Convert string ID to ObjectId for validation
            ObjectId objectId;
            try {
                objectId = new ObjectId(fileId);
            } catch (IllegalArgumentException e) {
                log.debug("[GET_FILE] Rejected: invalid ObjectId format, fileId={}", fileId);
                return ResponseEntity.badRequest()
                    .body(new InputStreamResource(new java.io.ByteArrayInputStream("Invalid file ID format".getBytes())));
            }
            
            // Try to find the file by ObjectId using findOne
            log.debug("[GET_FILE] Looking up GridFS document for _id={}", fileId);
            GridFSFile gridFsFile = gridFsTemplate.findOne(new Query(Criteria.where("_id").is(objectId)));
            
            if (gridFsFile == null) {
                log.debug("[GET_FILE] File not found in GridFS: fileId={}", fileId);
                return ResponseEntity.notFound().build();
            }
            
            log.debug("[GET_FILE] GridFS document found: fileId={}, filename={}, length={}",
                    fileId, gridFsFile.getFilename(), gridFsFile.getLength());
            // Get the resource from the found file
            GridFsResource gridFsResource = gridFsTemplate.getResource(gridFsFile);

            HttpHeaders headers = new HttpHeaders();
            
            // Handle content type with fallback for missing metadata
            String contentType;
            try {
                contentType = gridFsResource.getContentType();
                if (contentType == null || contentType.isEmpty()) {
                    // Fallback to application/octet-stream if no content type is available
                    contentType = "application/octet-stream";
                    log.debug("No content type found for file: " + fileId + ", using fallback: " + contentType);
                }
            } catch (com.mongodb.MongoGridFSException e) {
                // Specifically handle the "No contentType data" exception
                // Try to determine content type from filename extension
                String filename = gridFsResource.getFilename();
                contentType = getContentTypeFromFilename(filename);
                log.debug("[GET_FILE] No contentType metadata for fileId={}, filename={}, using: {}", fileId, filename, contentType);
            } catch (Exception e) {
                log.debug("[GET_FILE] Error getting content type for fileId={}, using fallback: {}", fileId, e.getMessage());
                contentType = "application/octet-stream";
            }
            
            // Handle filename with fallback (needed for Content-Disposition and for resolving wildcard content-type)
            String filename = gridFsResource.getFilename();
            if (filename == null || filename.isEmpty()) {
                filename = "file_" + fileId; // Fallback filename
                log.debug("No filename found for file: " + fileId + ", using fallback: " + filename);
            }

            if (maxEdgeParam != null && maxEdgeParam > 0 && imageCompressionService.isImageType(contentType)) {
                int requestedMaxEdge = Math.min(2048, Math.max(64, maxEdgeParam));
                int canonicalMaxEdge = canonicalWallMaxEdge(requestedMaxEdge);
                String wallCacheKey = "gfs-wall:" + fileId + ":" + canonicalMaxEdge;
                try {
                    ImageCompressionService.CompressionResult preview = imageCompressionService.getFromCache(wallCacheKey);
                    if (preview == null) {
                        byte[] fileBytes = readInputStreamWithLimit(
                                gridFsResource.getInputStream(), MAX_READ_BYTES_FOR_WALL_PREVIEW);
                        preview = imageCompressionService.buildMaxEdgeJpegPreview(
                                wallCacheKey, fileBytes, filename, contentType, canonicalMaxEdge, null);
                        log.debug("[GET_FILE] Wall preview generated: fileId={}, canonicalMaxEdge={}, req={}, jpegBytes={}",
                                fileId, canonicalMaxEdge, requestedMaxEdge, preview.getData().length);
                    } else {
                        log.debug("[GET_FILE] Wall preview JVM cache hit (shared): fileId={}, canonicalMaxEdge={}, req={}",
                                fileId, canonicalMaxEdge, requestedMaxEdge);
                    }
                    byte[] jpeg = preview.getData();
                    HttpHeaders prevHeaders = new HttpHeaders();
                    prevHeaders.setContentType(MediaType.IMAGE_JPEG);
                    prevHeaders.setContentLength(jpeg.length);
                    prevHeaders.set("Content-Disposition", buildContentDispositionHeader("inline", wallPreviewDispositionName(filename)));
                    prevHeaders.set("X-Pat-Wall-Preview", "maxEdge=" + canonicalMaxEdge + ";req=" + requestedMaxEdge);
                    prevHeaders.set("Access-Control-Expose-Headers",
                            "X-Pat-Wall-Preview, X-Pat-Compression, X-Pat-Image-Size-Before, X-Pat-Image-Size-After, X-Pat-Exif");
                    return ResponseEntity.ok()
                            .cacheControl(CacheControl.maxAge(wallPreviewHttpCacheMaxAgeSeconds(), TimeUnit.SECONDS).cachePrivate())
                            .headers(prevHeaders)
                            .body(new InputStreamResource(new ByteArrayInputStream(jpeg)));
                } catch (Exception e) {
                    log.debug("[GET_FILE] Wall preview failed for fileId={}, streaming original: {}", fileId, e.getMessage());
                    gridFsResource = gridFsTemplate.getResource(gridFsFile);
                }
            }
            
            // Spring's MediaType.parseMediaType() rejects wildcards (e.g. image/*). Resolve to concrete type from filename.
            if (contentType != null && contentType.contains("*")) {
                String resolved = getContentTypeFromFilename(filename);
                log.debug("[GET_FILE] Resolving wildcard contentType '{}' from filename to: {}", contentType, resolved);
                contentType = resolved != null && !resolved.isEmpty() ? resolved : "application/octet-stream";
            }
            
            headers.setContentType(MediaType.parseMediaType(contentType));
            
            log.debug("Request file " + filename);
            // Build properly encoded Content-Disposition header (RFC 5987 compliant)
            headers.set("Content-Disposition", buildContentDispositionHeader("inline", filename));
            
            try {
                // Handle content length with fallback
                long contentLength = -1; // -1 indicates unknown length
                try {
                    contentLength = gridFsResource.contentLength();
                    if (contentLength > 0) {
                        headers.set("Content-Length", Long.toString(contentLength));
                    }
                } catch (Exception e) {
                    log.debug("Could not determine content length for file: " + fileId, e);
                }
                
                // No resizing - return original image as-is
                // Enrich response with size/EXIF headers (consumed by the front-end)
                long originalSizeForHeader = contentLength > 0 ? contentLength : -1;
                if (originalSizeForHeader <= 0) {
                    try {
                        originalSizeForHeader = gridFsResource.contentLength();
                    } catch (Exception ignore) { }
                }
                if (originalSizeForHeader > 0) {
                    headers.set("X-Pat-Image-Size-Before", Long.toString(originalSizeForHeader));
                    long kb = Math.max(1, originalSizeForHeader / 1024);
                    headers.set("X-Pat-Exif", "PatOriginalFileSizeBytes=" + originalSizeForHeader + "; PatOriginalFileSizeKB=" + kb);
                }
                // Make sure custom headers are readable by browsers (CORS)
                headers.set("Access-Control-Expose-Headers", "X-Pat-Compression, X-Pat-Image-Size-Before, X-Pat-Image-Size-After, X-Pat-Exif");
                
                // Check if client connection is still open before returning response
                // This helps prevent AsyncRequestNotUsableException when client closes connection
                if (request != null && !response.isCommitted()) {
                    try {
                        // Check if output stream is available
                        response.getOutputStream();
                    } catch (IOException e) {
                        // Connection closed by client - log at debug level and return null
                        if (e.getMessage() != null && (e.getMessage().contains("Connection reset") || 
                                                         e.getMessage().contains("Broken pipe") ||
                                                         e.getMessage().contains("An established connection was aborted by the software in your host machine"))) {
                            log.debug("Client closed connection before file transfer completed for file: " + fileId);
                            return null; // Connection already closed, can't send response
                        }
                        throw e; // Re-throw if it's a different IOException
                    }
                }
                
                log.debug("[GET_FILE] Returning 200 OK: fileId={}, filename={}, contentType={}", fileId, filename, contentType);
                return ResponseEntity.ok()
                        .headers(headers)
                        .body(new InputStreamResource(gridFsResource.getInputStream()));
            } catch (IOException e) {
                // Handle connection reset gracefully - this is normal when client closes modal/slideshow
                String errorMsg = e.getMessage();
                if (errorMsg != null && (errorMsg.contains("Connection reset") || 
                                         errorMsg.contains("Broken pipe") ||
                                         errorMsg.contains("Connection closed") ||
                                         errorMsg.contains("An established connection was aborted by the software in your host machine"))) {
                    log.debug("[GET_FILE] Client closed connection during transfer: fileId={}", fileId);
                    return null; // Connection already closed, can't send response
                }
                
                log.debug("[GET_FILE] IOException when reading file content -> 500: fileId={}, message={}", fileId, errorMsg);
                return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(new InputStreamResource(new java.io.ByteArrayInputStream("Error accessing file content".getBytes())));
            }
        } catch (IllegalStateException e) {
            log.debug("[GET_FILE] IllegalStateException (file does not exist) -> 404: fileId={}, message={}", fileId, e.getMessage());
            return ResponseEntity.notFound().build();
        } catch (com.mongodb.MongoGridFSException e) {
            log.debug("[GET_FILE] MongoGridFSException -> 500: fileId={}, message={}", fileId, e.getMessage());
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new InputStreamResource(new java.io.ByteArrayInputStream(("GridFS error: " + e.getMessage()).getBytes())));
        } catch (Exception e) {
            // Check if wrapped IOException is a connection reset
            Throwable cause = e.getCause();
            if (cause instanceof IOException) {
                String causeMsg = cause != null ? cause.getMessage() : null;
                if (causeMsg != null && (causeMsg.contains("Connection reset") || 
                                         causeMsg.contains("Broken pipe") ||
                                         causeMsg.contains("An established connection was aborted by the software in your host machine"))) {
                    log.debug("[GET_FILE] Client closed connection (wrapped) for fileId={}", fileId);
                    return null; // Connection already closed
                }
            }
            
            log.debug("[GET_FILE] Exception -> 500: fileId={}, exception={}, message={}", fileId, e.getClass().getSimpleName(), e.getMessage());
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new InputStreamResource(new java.io.ByteArrayInputStream(("Error: " + (e.getMessage() != null ? e.getMessage() : "unknown")).getBytes())));
        }
    }


    @PostMapping({"/uploadondisk", "/uploadondisk/"})
    public ResponseEntity<String> handleFileUpload(@RequestParam("files") MultipartFile[] files, 
                                                   @RequestParam(value = "allowOriginal", required = false, defaultValue = "false") boolean allowOriginal,
                                                   HttpServletRequest request) {
        
        // Check memory before processing large file uploads
        if (!memoryMonitoringService.checkMemoryUsage()) {
            double usagePercent = memoryMonitoringService.getMemoryUsagePercent();
            String errorMessage = String.format(
                "Cannot process file upload: Server memory usage is critical (%.1f%%). Please try again later.",
                usagePercent
            );
            log.warn("Rejecting file upload due to critical memory usage: {}", memoryMonitoringService.getMemoryInfo());
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(errorMessage);
        }

        LocalDate date = LocalDate.now();

        // Create a formatter
        DateTimeFormatter formatter = DateTimeFormatter.ofPattern("yyyy_MM_dd");
        Integer year = date.getYear();

        // Format the LocalDateTime object using the formatter
        String formattedDate = date.format(formatter);

        String dir  = uploadDir + year + File.separator+formattedDate+"_from_uploaded";
        log.debug("Dir : " +dir);


        for (MultipartFile file : files) {

                if (!file.isEmpty()) {
                    try {
                        
                        String contentType = file.getContentType();
                        long fileSize = file.getSize();
                        long maxSizeInBytes = imagemaxsizekb * 1024L; // Convert KB to bytes
                        
                        byte[] fileBytesToWrite;
                        
                        // ALWAYS compress images unless allowOriginal is explicitly set to true (O button upload)
                        // This ensures non-compressed photos can only be uploaded via the O button path
                        if (imageCompressionService.isImageType(contentType) && !allowOriginal) {
                            log.debug("Image detected for disk upload: {} bytes, compressing... (allowOriginal={})", fileSize, allowOriginal);
                            
                            try {
                                // Read entire file into byte array
                                byte[] fileBytes = file.getBytes();
                                
                                // Read the image from bytes
                                BufferedImage originalImage = ImageIO.read(new ByteArrayInputStream(fileBytes));
                                if (originalImage != null) {
                                    // Compress the image
                                    ImageCompressionService.CompressionResult compressionResult = imageCompressionService.resizeImageIfNeeded(
                                        file.getOriginalFilename(), 
                                        originalImage, 
                                        contentType, 
                                        fileSize, 
                                        maxSizeInBytes,
                                        fileBytes,
                                        null
                                    );
                                    byte[] compressedBytes = compressionResult.getData();
                                    fileBytesToWrite = compressedBytes;
                                    log.debug("Image compressed from {} to {} bytes", fileSize, compressionResult.getCompressedSize());
                                } else {
                                    // ImageIO couldn't read it, use original bytes
                                    fileBytesToWrite = fileBytes;
                                    log.debug("Could not read image with ImageIO, using original");
                                }
                            } catch (Exception e) {
                                log.debug("Error compressing image: {}, using original", e.getMessage());
                                fileBytesToWrite = file.getBytes();
                            }
                        } else if (imageCompressionService.isImageType(contentType) && allowOriginal) {
                            // O button upload path: allow non-compressed upload
                            log.debug("O button upload: Allowing original quality image upload ({} bytes)", fileSize);
                            fileBytesToWrite = file.getBytes();
                        } else {
                            // Non-image file: use original
                            fileBytesToWrite = file.getBytes();
                        }

                        Path uploadPath = Paths.get(dir);

                        if (!Files.exists(uploadPath)) {
                            Files.createDirectories(uploadPath);
                        }

                        Path filePath = SafePaths.resolveInside(uploadPath, SafePaths.safeFileName(file.getOriginalFilename()));
                        Files.write(filePath, fileBytesToWrite);

                        // log.info("File Uploaded : " + filePath + " Successfully");

                        String ipAddress = request.getHeader("X-Forwarded-For");
                        if (ipAddress == null) {
                            ipAddress = request.getRemoteAddr();
                        }

                        String subject = "Upload Photo on Disk " + filePath.getFileName();
                        String body = subject + "\n" + " from IP : " + ipAddress;
                        body = body + "\n\nHeader : ";

                        Enumeration<String> headerNames = request.getHeaderNames();
                        
                        while (headerNames.hasMoreElements()) {
                            String headerName = headerNames.nextElement();
                            String headerValue = request.getHeader(headerName);

                            ObjectMapper objectMapper = new ObjectMapper();

                            if ("user".equals(headerName.toString())){
                                try{
                                    Member user = objectMapper.readValue(headerValue, Member.class);
                                    subject = subject + " from : "+ user.getUserName() + " ( " + user.getFirstName()+" "+user.getLastName()+" )";
                                }catch(JsonProcessingException je){
                                    log.debug("Issue to Unwrap user : " + je.getMessage());
                                }
                            }

                            if (! "authorization".equals(headerName.toString()) )
                                body = body + "\n" + headerName + " : "+ headerValue;
                        }

                        mailController.sendMailWithAttachement(subject,body,filePath.toString());


                    } catch (IOException e) {
                        log.debug("File Exception : " + e.getMessage());
                        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body("File Upload error : " + e.getMessage());
                    }
                }
            }
        return ResponseEntity.ok("Upload successful");
    }

    @RequestMapping(value = "/uploadfile/{userId}/{evenementid}", method = RequestMethod.POST, consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    // Important note : the name associate with RequestParam is 'file' --> seen in the browser network request.
    public ResponseEntity<List<FileUploaded>> postFile(@RequestParam("file") MultipartFile[] files, 
                                                        @RequestParam(value = "sessionId", required = false) String sessionId,
                                                        @RequestParam(value = "allowOriginal", required = false, defaultValue = "false") boolean allowOriginal,
                                                        @PathVariable String userId, 
                                                        @PathVariable String evenementid  ){
        log.debug("[UPLOAD] postFile received: userId={}, evenementid={}, filesCount={}, allowOriginal={}",
                userId, evenementid, files != null ? files.length : 0, allowOriginal);
        if (files != null) {
            for (int i = 0; i < files.length; i++) {
                MultipartFile f = files[i];
                log.debug("[UPLOAD]   file[{}]: name={}, size={} bytes, empty={}, contentType={}",
                        i, f.getOriginalFilename(), f.getSize(), f.isEmpty(), f.getContentType());
            }
        }
        
        // Check memory before processing large file uploads
        if (!memoryMonitoringService.checkMemoryUsage()) {
            double usagePercent = memoryMonitoringService.getMemoryUsagePercent();
            String errorMessage = String.format(
                "Cannot process file upload: Server memory usage is critical (%.1f%%). Please try again later.",
                usagePercent
            );
            log.warn("Rejecting file upload due to critical memory usage: {}", memoryMonitoringService.getMemoryInfo());
            if (sessionId != null && !sessionId.isEmpty()) {
                addUploadLog(sessionId, "❌ Upload rejected: " + errorMessage);
            }
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(null);
        }
        
        // Clean sessionId if it contains duplicates (comma-separated)
        String cleanSessionId = sessionId;
        if (sessionId != null && sessionId.contains(",")) {
            cleanSessionId = sessionId.split(",")[0].trim();
        }
        
        // Make a final variable for use in lambdas
        final String finalSessionId = cleanSessionId;
        
        // Initialize session logs if sessionId provided
        if (finalSessionId != null && !finalSessionId.isEmpty()) {
            uploadLogs.computeIfAbsent(finalSessionId, k -> new UploadLogEntry());
            addUploadLog(finalSessionId, String.format("📤 Processing %d file(s)", files.length));
        }
        
        List<FileUploaded> uploadedFiles = new ArrayList<>();
        
        // Log memory state before processing
        Runtime rt = Runtime.getRuntime();
        long freeBeforeUpload = rt.maxMemory() - rt.totalMemory() + rt.freeMemory();
        log.debug("Upload start for event {}: {} file(s), available heap: {} MB / {} MB max",
                evenementid, files.length, freeBeforeUpload / (1024 * 1024), rt.maxMemory() / (1024 * 1024));
        
        try {
            Member uploaderMember = friendsService.getCurrentUser(
                    SecurityContextHolder.getContext().getAuthentication());
            if (uploaderMember == null || uploaderMember.getId() == null || !uploaderMember.getId().equals(userId)) {
                log.warn("[UPLOAD] Rejected: authenticated member does not match userId={}", userId);
                return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
            }

            // Find the evenement
            Evenement evenement = evenementsRepository.findById(evenementid).orElse(null);
            if (evenement == null) {
                log.debug("[UPLOAD] Rejected: event not found, evenementid={}", evenementid);
                return ResponseEntity.status(HttpStatus.BAD_REQUEST).build();
            }
            
            // CRITICAL: Ensure fileUploadeds list is initialized
            if (evenement.getFileUploadeds() == null) {
                evenement.setFileUploadeds(new ArrayList<>());
                log.warn("fileUploadeds was null for event {}, initializing new list before upload", evenementid);
            }
            
            int filesBeforeUpload = evenement.getFileUploadeds().size();
            log.debug("Event {} found. Current files in event: {}", evenementid, filesBeforeUpload);

            // Process each file
            for (int fileIndex = 0; fileIndex < files.length; fileIndex++) {
                MultipartFile filedata = files[fileIndex];
                if (filedata.isEmpty()) {
                    log.warn("[UPLOAD] Skipping empty file at index {}", fileIndex);
                    continue;
                }
                log.debug("[UPLOAD] Processing file {}/{}: {} ({} bytes) -> will store in GridFS then add metadata to event",
                        fileIndex + 1, files.length, filedata.getOriginalFilename(), filedata.getSize());

                if (finalSessionId != null) {
                    addUploadLog(finalSessionId, String.format("📄 Processing file %d/%d: %s (%d KB)", 
                        fileIndex + 1, files.length, filedata.getOriginalFilename(), filedata.getSize() / 1024));
                }

                // Use modern Document API instead of deprecated DBObject
                Document metaData = new Document();
                metaData.put("UploaderName", uploaderMember.getFirstName()+" "+uploaderMember.getLastName());
                metaData.put("UploaderId", uploaderMember.getId());

                // Check if file is an image
                String contentType = filedata.getContentType();
                long fileSize = filedata.getSize();
                long maxSizeInBytes = imagemaxsizekb * 1024L; // Convert KB to bytes
                
                // Determine correct content type from filename (more reliable than browser's contentType)
                String correctContentType = getContentTypeFromFilename(filedata.getOriginalFilename());
                // Use browser's contentType if it's valid, otherwise use filename-based detection
                if (contentType == null || contentType.isEmpty() || contentType.equals("application/octet-stream")) {
                    contentType = correctContentType;
                } else {
                    // Validate browser's contentType matches the file extension
                    String browserType = contentType.toLowerCase();
                    String filenameType = correctContentType != null ? correctContentType.toLowerCase() : "";
                    // If they don't match, prefer filename-based detection for images and videos
                    if ((browserType.startsWith("image/") && !filenameType.startsWith("image/")) ||
                        (browserType.startsWith("video/") && !filenameType.startsWith("video/"))) {
                        log.warn("ContentType mismatch for file {}: browser says {}, filename suggests {}. Using filename-based type.",
                                filedata.getOriginalFilename(), contentType, correctContentType);
                        contentType = correctContentType;
                    }
                }
                // Wildcard types (e.g. image/*) are stored by GridFS but rejected when serving; normalize to concrete type
                if (contentType != null && contentType.contains("*")) {
                    log.debug("[UPLOAD] Resolving wildcard contentType '{}' from filename to: {}", contentType, correctContentType);
                    contentType = (correctContentType != null && !correctContentType.isEmpty()) ? correctContentType : "application/octet-stream";
                }

                // Save the doc ( all type ) in  MongoDB
                // Use try-with-resources to ensure InputStream is properly closed
                String fieldId;

                // Safety threshold: skip in-memory compression to prevent OutOfMemoryError that crashes the JVM.
                // We only skip when the *decoded* image (width*height*4 bytes for an RGB BufferedImage) plus a
                // working copy plus the raw file bytes wouldn't safely fit in the available heap.
                // We deliberately avoid using the raw file size as a gate: a 10+ MB JPEG of a normal photo
                // (e.g. 24 MP, 6000x4000) decodes to ~96 MB and is perfectly fine to compress on a typical heap.
                long availableHeap = rt.maxMemory() - rt.totalMemory() + rt.freeMemory();
                boolean fileTooLargeForCompression = false;
                String tooLargeReason = null;
                byte[] preReadImageBytes = null;
                int[] preReadDimensions = null;
                if (imageCompressionService.isImageType(contentType) && !allowOriginal) {
                    // First defence: never load a file into memory that's already bigger than ~1/4 of the heap.
                    if (fileSize > (availableHeap / 4)) {
                        fileTooLargeForCompression = true;
                        tooLargeReason = String.format("file %d MB > 1/4 of available heap (%d MB)",
                                fileSize / (1024 * 1024), availableHeap / (1024 * 1024));
                    } else {
                        try {
                            preReadImageBytes = filedata.getBytes();
                            preReadDimensions = ImageCompressionService.getImageDimensions(preReadImageBytes);
                            if (preReadDimensions != null) {
                                long estimatedDecoded = (long) preReadDimensions[0] * preReadDimensions[1] * 4L;
                                // Need ~2x estimatedDecoded (decoded image + a working copy/resize buffer) on top
                                // of the file bytes we're already holding.
                                long requiredHeap = estimatedDecoded * 2L + preReadImageBytes.length;
                                if (requiredHeap > availableHeap) {
                                    fileTooLargeForCompression = true;
                                    tooLargeReason = String.format("decoded image ~%d MB (%dx%d) won't fit in available heap (%d MB)",
                                            estimatedDecoded / (1024 * 1024), preReadDimensions[0], preReadDimensions[1],
                                            availableHeap / (1024 * 1024));
                                }
                            } else {
                                // Couldn't read dimensions cheaply — fall back to a conservative file-size heuristic
                                // (decoded RGB + working copy is typically ~8x JPEG file size).
                                if (fileSize * 8L > availableHeap) {
                                    fileTooLargeForCompression = true;
                                    tooLargeReason = String.format("dimensions unreadable, file %d MB * 8 > available heap (%d MB)",
                                            fileSize / (1024 * 1024), availableHeap / (1024 * 1024));
                                }
                            }
                        } catch (IOException e) {
                            log.warn("Could not pre-read image bytes for safety check: {}. Will try compression anyway.", e.getMessage());
                            preReadImageBytes = null;
                            preReadDimensions = null;
                        } catch (OutOfMemoryError oom) {
                            log.warn("OOM while pre-reading bytes for {} — falling back to streaming original",
                                    filedata.getOriginalFilename());
                            preReadImageBytes = null;
                            preReadDimensions = null;
                            fileTooLargeForCompression = true;
                            tooLargeReason = "OOM while reading file bytes";
                            try { System.gc(); } catch (Throwable ignored) {}
                        }
                    }
                }

                if (fileTooLargeForCompression && imageCompressionService.isImageType(contentType) && !allowOriginal) {
                    log.warn("File {} too large for in-memory compression ({}). Streaming directly to GridFS.",
                            filedata.getOriginalFilename(), tooLargeReason);
                    if (finalSessionId != null) {
                        addUploadLog(finalSessionId, String.format("⚠️ File too large for compression (%s) — saving original to avoid server crash",
                                tooLargeReason));
                    }
                    // Drop any pre-read bytes we couldn't use, then stream from the multipart input
                    preReadImageBytes = null;
                    try (java.io.InputStream inputStream = filedata.getInputStream()) {
                        fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                        log.debug("[UPLOAD] GridFS store (stream, file too large for compression): fieldId={}, filename={}, bytes sent via stream",
                                fieldId, filedata.getOriginalFilename());
                    }
                } else if (imageCompressionService.isImageType(contentType) && !allowOriginal) {
                    // Image compression path (switch ON in UI: allowOriginal=false)
                    log.debug("[UPLOAD] Compression applied (allowOriginal=false): filename={}, originalSize={} bytes", filedata.getOriginalFilename(), fileSize);
                    if (finalSessionId != null) {
                        addUploadLog(finalSessionId, String.format("⚙️ Image detected (%d KB) - Compression in progress... (allowOriginal=%s)", 
                            fileSize / 1024, allowOriginal));
                    }
                    
                    log.debug("Starting compression for {} ({} KB), available heap: {} MB",
                            filedata.getOriginalFilename(), fileSize / 1024, availableHeap / (1024 * 1024));
                    
                    try {
                        // Reuse the bytes we already read for the safety check (avoid reading twice from the multipart).
                        byte[] fileBytes = preReadImageBytes != null ? preReadImageBytes : filedata.getBytes();
                        preReadImageBytes = null;

                        // Read the image from bytes
                        BufferedImage originalImage = ImageIO.read(new ByteArrayInputStream(fileBytes));
                        if (originalImage != null) {
                            if (finalSessionId != null) {
                                addUploadLog(finalSessionId, String.format("🖼️ Starting image compression for: %s", 
                                    filedata.getOriginalFilename()));
                            }
                            
                            // Compress the image
                            ImageCompressionService.CompressionResult compressionResult = imageCompressionService.resizeImageIfNeeded(
                                filedata.getOriginalFilename(), 
                                originalImage, 
                                contentType, 
                                fileSize, 
                                maxSizeInBytes,
                                fileBytes,
                                finalSessionId != null ? message -> addUploadLog(finalSessionId, message) : null
                            );
                            
                            // Release references to free memory before storing
                            originalImage = null;
                            fileBytes = null;
                            
                            // Create input stream from compressed bytes (ByteArrayInputStream doesn't need closing)
                            byte[] compressedBytes = compressionResult.getData();
                            try (java.io.InputStream inputStream = new ByteArrayInputStream(compressedBytes)) {
                                fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                            }
                            long compressedSize = compressedBytes.length;
                            log.debug("[UPLOAD] GridFS store (compressed image): fieldId={}, filename={}, originalSize={} bytes, compressedSize={} bytes (switch ON)",
                                    fieldId, filedata.getOriginalFilename(), fileSize, compressedSize);
                            if (finalSessionId != null) {
                                addUploadLog(finalSessionId, String.format("✅ Compression completed: %d KB → %d KB", 
                                    fileSize / 1024, compressionResult.getCompressedSize() / 1024));
                            }
                            log.debug("Image compressed from {} to {} bytes", fileSize, compressedSize);
                        } else {
                            // ImageIO couldn't read it, use original bytes
                            try (java.io.InputStream inputStream = new ByteArrayInputStream(fileBytes)) {
                                fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                            }
                            log.debug("[UPLOAD] GridFS store (original bytes, ImageIO could not read): fieldId={}, filename={}, size={} bytes",
                                    fieldId, filedata.getOriginalFilename(), fileBytes.length);
                        }
                    } catch (OutOfMemoryError oom) {
                        log.error("OutOfMemoryError during compression of {} ({} KB). Attempting stream fallback.",
                                filedata.getOriginalFilename(), fileSize / 1024);
                        System.err.println("OOM during compression of " + filedata.getOriginalFilename() + " - attempting stream fallback");
                        try { System.gc(); } catch (Throwable ignored) {}
                        if (finalSessionId != null) {
                            try { addUploadLog(finalSessionId, "⚠️ Out of memory during compression — saving original"); } catch (Throwable ignored) {}
                        }
                        try (java.io.InputStream inputStream = filedata.getInputStream()) {
                            fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                            log.debug("[UPLOAD] GridFS store (OOM fallback stream): fieldId={}, filename={}", fieldId, filedata.getOriginalFilename());
                        }
                    } catch (Exception e) {
                        if (finalSessionId != null) {
                            addUploadLog(finalSessionId, "⚠️ Compression error, using original file");
                        }
                        log.debug("[UPLOAD] Compression error for {}: {}, storing original via stream", filedata.getOriginalFilename(), e.getMessage());
                        // Fallback to original file bytes
                        try (java.io.InputStream inputStream = filedata.getInputStream()) {
                            fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                            log.debug("[UPLOAD] GridFS store (compression fallback): fieldId={}, filename={}", fieldId, filedata.getOriginalFilename());
                        }
                    }
                } else if (imageCompressionService.isImageType(contentType) && allowOriginal) {
                    // O button upload path: allow non-compressed upload
                    if (finalSessionId != null) {
                        addUploadLog(finalSessionId, String.format("✓ O button upload: Allowing original quality image (%d KB)", fileSize / 1024));
                    }
                    log.debug("[UPLOAD] O button / allowOriginal: storing original image ({} bytes) in GridFS", fileSize);
                    // Use try-with-resources to ensure InputStream from MultipartFile is properly closed
                    try (java.io.InputStream inputStream = filedata.getInputStream()) {
                        fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                        log.debug("[UPLOAD] GridFS store (original image): fieldId={}, filename={}, size={} bytes",
                                fieldId, filedata.getOriginalFilename(), fileSize);
                    }
                } else {
                    // Non-image file: use original
                    if (finalSessionId != null && imageCompressionService.isImageType(contentType)) {
                        addUploadLog(finalSessionId, String.format("✓ Image OK, no compression needed (%d KB)", fileSize / 1024));
                    }
                    // Use try-with-resources to ensure InputStream from MultipartFile is properly closed
                    try (java.io.InputStream inputStream = filedata.getInputStream()) {
                        fieldId = gridFsTemplate.store(inputStream, filedata.getOriginalFilename(), contentType, metaData).toString();
                    }
                    log.debug("[UPLOAD] GridFS store (non-image or no compression): fieldId={}, filename={}, size={} bytes",
                            fieldId, filedata.getOriginalFilename(), fileSize);
                }

                // create the file info with correct content type (metadata only; binary is in GridFS under fieldId)
                FileUploaded fileUploaded = new FileUploaded(fieldId, filedata.getOriginalFilename(), contentType, uploaderMember);
                uploadedFiles.add(fileUploaded);
                
                // Ensure fileUploadeds list is still initialized (defensive check)
                if (evenement.getFileUploadeds() == null) {
                    evenement.setFileUploadeds(new ArrayList<>());
                    log.error("[UPLOAD] fileUploadeds became null during upload for event {}! Re-initializing.", evenementid);
                }
                
                // Add file metadata to evenement (binary is already in GridFS under fieldId)
                evenement.getFileUploadeds().add(fileUploaded);
                log.debug("[UPLOAD] Metadata added to event: eventId={}, fieldId={}, fileName={}, totalFilesInEvent={}",
                        evenementid, fieldId, filedata.getOriginalFilename(), evenement.getFileUploadeds().size());
                
                // If file name contains "thumbnail", also set it as the thumbnail
                String fileName = filedata.getOriginalFilename();
                if (fileName != null && fileName.toLowerCase().contains("thumbnail")) {
                    evenement.setThumbnail(fileUploaded);
                    log.debug("Thumbnail set for evenement {}: {}", evenementid, fileName);
                    if (finalSessionId != null) {
                        addUploadLog(finalSessionId, String.format("🖼️ Thumbnail detected and set: %s", fileName));
                    }
                }
            }

            // Ensure fileUploadeds list is initialized
            if (evenement.getFileUploadeds() == null) {
                evenement.setFileUploadeds(new ArrayList<>());
                log.warn("fileUploadeds was null for event {}, initializing new list", evenementid);
            }
            
            // Save the evenement (with updated fileUploadeds metadata list) to MongoDB
            int fileUploadedsSize = evenement.getFileUploadeds() != null ? evenement.getFileUploadeds().size() : 0;
            log.debug("[UPLOAD] Saving event to DB: eventId={}, fileUploadedsCount={} (was {} before this upload)",
                    evenementid, fileUploadedsSize, filesBeforeUpload);
            
            Evenement eventSaved = evenementsRepository.save(evenement);
            
            // Immediately verify the save worked by re-reading from database
            Evenement verifyEvent = evenementsRepository.findById(evenementid).orElse(null);
            int savedFileCount = verifyEvent != null && verifyEvent.getFileUploadeds() != null 
                ? verifyEvent.getFileUploadeds().size() : 0;
            int expectedFileCount = filesBeforeUpload + uploadedFiles.size();
            String fieldIds = uploadedFiles.stream().map(FileUploaded::getFieldId).reduce("", (a, b) -> a.isEmpty() ? b : a + "," + b);
            log.debug("[UPLOAD] Event saved. Verification: eventId={}, filesInEventAfterSave={}, expected={} ({} existing + {} new). GridFS binaries stored under fieldIds: {}",
                    evenementid, savedFileCount, expectedFileCount, filesBeforeUpload, uploadedFiles.size(), fieldIds);
            
            if (savedFileCount != expectedFileCount) {
                log.error("[UPLOAD] CRITICAL: File count mismatch! Expected {} files ({} existing + {} new) but database has {} files for event {}. " +
                    "Metadata may not have been saved correctly.", 
                    expectedFileCount, filesBeforeUpload, uploadedFiles.size(), savedFileCount, evenementid);
            }

            if (finalSessionId != null) {
                addUploadLog(finalSessionId, String.format("✅ Upload completed! %d file(s) saved", uploadedFiles.size()));
                // Clean up logs after 5 seconds
                new Thread(() -> {
                    try {
                        Thread.sleep(5000);
                        clearUploadLogs(finalSessionId);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }).start();
            }

            HttpHeaders httpHeaders = new HttpHeaders();
            httpHeaders.setLocation(ServletUriComponentsBuilder
                    .fromCurrentRequest().path("/{id}")
                    .buildAndExpand(eventSaved.getId()).toUri());

            log.debug("[UPLOAD] Returning 201 CREATED with {} file(s) for event {}", uploadedFiles.size(), evenementid);
            return new ResponseEntity<List<FileUploaded>>(uploadedFiles, httpHeaders, HttpStatus.CREATED);

        } catch (com.mongodb.MongoException mongoEx) {
            String mongoMsg = mongoEx.getMessage();
            log.error("MongoDB error during file upload for event {}: {}", evenementid, mongoMsg, mongoEx);
            if (finalSessionId != null) {
                addUploadLog(finalSessionId, "❌ MongoDB error: " + mongoMsg);
            }
            return ResponseEntity.status(HttpStatus.INSUFFICIENT_STORAGE)
                .header("X-Upload-Error", "MongoDB: " + (mongoMsg != null ? mongoMsg.substring(0, Math.min(mongoMsg.length(), 200)) : "unknown"))
                .body(null);
        } catch (java.io.IOException ioEx) {
            log.error("I/O error during file upload for event {}: {}", evenementid, ioEx.getMessage(), ioEx);
            if (finalSessionId != null) {
                addUploadLog(finalSessionId, "❌ I/O error: " + ioEx.getMessage());
            }
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .header("X-Upload-Error", "IO: " + (ioEx.getMessage() != null ? ioEx.getMessage().substring(0, Math.min(ioEx.getMessage().length(), 200)) : "unknown"))
                .body(null);
        } catch (OutOfMemoryError oomError) {
            log.error("CRITICAL: OutOfMemoryError during file upload for event {}", evenementid);
            System.err.println("CRITICAL: OutOfMemoryError during file upload for event " + evenementid);
            if (finalSessionId != null) {
                try { addUploadLog(finalSessionId, "❌ Server out of memory!"); } catch (Throwable ignored) {}
            }
            try { System.gc(); } catch (Throwable ignored) {}
            return ResponseEntity.status(HttpStatus.INSUFFICIENT_STORAGE)
                .header("X-Upload-Error", "Server out of memory")
                .body(null);
        } catch (Exception e) {
            log.error("Exception error during file upload for event {}: {}", evenementid, e.getMessage(), e);
            if (finalSessionId != null) {
                addUploadLog(finalSessionId, "❌ Upload failed: " + e.getMessage());
            }
        }

        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();

    }

    /**
     * Copies a place photo already shown on the map into an activity the user can open.
     * The browser cannot fetch Wikimedia, Flickr or Mapillary (CORS), so the server downloads it
     * and stores it in GridFS like a normal activity upload.
     */
    @PostMapping("/api/file/place-photo/{evenementId}")
    public ResponseEntity<Map<String, String>> savePlacePhoto(
            @PathVariable String evenementId,
            @RequestBody Map<String, String> body) {
        Member me = friendsService.getCurrentUser(SecurityContextHolder.getContext().getAuthentication());
        if (me == null || !StringUtils.hasText(me.getId())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        Evenement evenement = evenementsRepository.findById(evenementId).orElse(null);
        if (evenement == null || !discussionService.canUserAccessEventForDetail(evenementId, me.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        String imageUrl = body == null ? "" : text(body.get("imageUrl"));
        if (!placePhotoHostAllowed(imageUrl)) {
            return ResponseEntity.badRequest().build();
        }
        byte[] bytes;
        String contentType;
        try {
            SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
            factory.setConnectTimeout(Duration.ofSeconds(4));
            factory.setReadTimeout(Duration.ofSeconds(12));
            RestTemplate client = new RestTemplate(factory);
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT, "PatTool/1.0 (wikipedia helper; https://www.patrickdeschamps.com)");
            headers.set(HttpHeaders.ACCEPT, "image/*,*/*");
            ResponseEntity<byte[]> response = client.exchange(
                    URI.create(imageUrl), HttpMethod.GET, new HttpEntity<>(headers), byte[].class);
            bytes = response.getBody();
            MediaType type = response.getHeaders().getContentType();
            contentType = type == null ? "image/jpeg" : type.toString();
        } catch (RestClientException | IllegalArgumentException e) {
            log.warn("Place photo download failed: {}", e.getClass().getSimpleName());
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
        if (bytes == null || bytes.length < 32 || bytes.length > 8_000_000 || !contentType.startsWith("image/")) {
            return ResponseEntity.badRequest().build();
        }
        String title = text(body.get("title"));
        String fileName = placePhotoFileName(title, contentType);
        Document metaData = new Document();
        metaData.put("evenementId", evenementId);
        metaData.put("source", text(body.get("source")));
        String fieldId;
        try (ByteArrayInputStream input = new ByteArrayInputStream(bytes)) {
            fieldId = gridFsTemplate.store(input, fileName, contentType, metaData).toString();
        } catch (Exception e) {
            log.warn("Place photo store failed for event {}", evenementId);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build();
        }
        if (evenement.getFileUploadeds() == null) {
            evenement.setFileUploadeds(new java.util.ArrayList<>());
        }
        FileUploaded uploaded = new FileUploaded(fieldId, fileName, contentType, me);
        if (StringUtils.hasText(title)) {
            uploaded.setDisplayName(title.length() > 160 ? title.substring(0, 160) : title);
        }
        evenement.getFileUploadeds().add(uploaded);
        evenementsRepository.save(evenement);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "fieldId", fieldId,
                "fileName", fileName,
                "evenementId", evenementId));
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }

    private static boolean placePhotoHostAllowed(String url) {
        if (!StringUtils.hasText(url) || !url.startsWith("https://")) {
            return false;
        }
        try {
            String host = URI.create(url).getHost();
            if (!StringUtils.hasText(host)) {
                return false;
            }
            host = host.toLowerCase(java.util.Locale.ROOT);
            return host.endsWith(".wikimedia.org") || "wikimedia.org".equals(host)
                    || host.endsWith(".staticflickr.com") || "staticflickr.com".equals(host)
                    || "images.unsplash.com".equals(host)
                    || host.endsWith(".mapillary.com") || "mapillary.com".equals(host)
                    || host.endsWith(".fbcdn.net")
                    || "media.camptocamp.org".equals(host)
                    || "inaturalist-open-data.s3.amazonaws.com".equals(host)
                    || "static.inaturalist.org".equals(host)
                    || "cdn.kartaview.org".equals(host)
                    || host.endsWith(".mapilio.com") || "mapilio.com".equals(host)
                    || "data.geopf.fr".equals(host)
                    || "wms.geo.admin.ch".equals(host)
                    || "www.ign.es".equals(host)
                    || host.endsWith(".panoramax.xyz") || "panoramax.xyz".equals(host)
                    || host.endsWith(".panoramax.fr") || "panoramax.fr".equals(host)
                    || "panoramax.openstreetmap.fr".equals(host)
                    || host.endsWith(".panoramax.ign.fr") || "panoramax.ign.fr".equals(host);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static String placePhotoFileName(String title, String contentType) {
        String base = title.replaceAll("[^\\p{L}\\p{N}]+", "-").replaceAll("^-+|-+$", "");
        if (!StringUtils.hasText(base)) {
            base = "photo";
        }
        if (base.length() > 60) {
            base = base.substring(0, 60);
        }
        String ext = "jpg";
        String type = contentType.toLowerCase(java.util.Locale.ROOT);
        if (type.contains("png")) {
            ext = "png";
        } else if (type.contains("webp")) {
            ext = "webp";
        } else if (type.contains("gif")) {
            ext = "gif";
        }
        return base + "." + ext;
    }

    @RequestMapping( value = "/api/file", method = RequestMethod.PUT )
    public ResponseEntity<Evenement> updateFile(@RequestBody Evenement evenement){

        log.debug("Update file for evenement " + evenement.getId());

        // retrieve the evenement id ( with file to delete )
        Evenement evenementNotUpdated = evenementsRepository.findById(evenement.getId()).orElse(null);
        
        if (evenementNotUpdated == null) {
            log.error("Evenement not found: " + evenement.getId());
            return new ResponseEntity<>(HttpStatus.NOT_FOUND);
        }

        // Find all files that were removed (files in old event but not in new event)
        List<FileUploaded> filesToDelete = findRemovedFiles(evenementNotUpdated, evenement);

        log.info("File update for event {}: {} file(s) to remove from GridFS", evenement.getId(), filesToDelete.size());

        // Check if the thumbnail file was deleted
        FileUploaded oldThumbnail = evenementNotUpdated.getThumbnail();
        if (oldThumbnail != null) {
            boolean thumbnailDeleted = filesToDelete.stream()
                .anyMatch(file -> file.getFieldId().equals(oldThumbnail.getFieldId()));
            if (thumbnailDeleted) {
                // Thumbnail was deleted, clear the thumbnail field
                evenement.setThumbnail(null);
                log.debug("Thumbnail cleared for evenement {} (file was deleted)", evenement.getId());
            }
        }

        // Always check if there's a thumbnail file in the updated event
        // This ensures that if a new file with "thumbnail" in name was added, it's set as thumbnail
        // Also handles the case where thumbnail was set during upload but event was updated
        FileUploaded newThumbnail = evenement.getFileUploadeds().stream()
            .filter(file -> file != null && 
                           file.getFileName() != null && 
                           file.getFileName().toLowerCase().contains("thumbnail"))
            .findFirst()
            .orElse(null);
        
        if (newThumbnail != null) {
            // Check if this is a different thumbnail than the current one
            if (evenement.getThumbnail() == null || 
                !newThumbnail.getFieldId().equals(evenement.getThumbnail().getFieldId())) {
                evenement.setThumbnail(newThumbnail);
                log.debug("Thumbnail updated for evenement {}: {}", evenement.getId(), newThumbnail.getFileName());
            }
        } else if (evenement.getThumbnail() != null) {
            // No thumbnail file found in fileUploadeds, but thumbnail field is set
            // Check if the current thumbnail still exists in fileUploadeds
            boolean thumbnailStillExists = evenement.getFileUploadeds().stream()
                .anyMatch(file -> file != null && 
                                 file.getFieldId() != null &&
                                 file.getFieldId().equals(evenement.getThumbnail().getFieldId()));
            if (!thumbnailStillExists) {
                // Thumbnail file was removed, clear the thumbnail field
                evenement.setThumbnail(null);
                log.debug("Thumbnail cleared for evenement {} (file no longer in fileUploadeds)", evenement.getId());
            }
        }

        // update the evenement without the files ( the save erase all )
        Evenement savedEvenement = evenementsRepository.save(evenement);

        // delete all removed files from MongoDB GridFS
        int deletedFromGridFs = 0;
        int failedGridFsDeletes = 0;
        for (FileUploaded f : filesToDelete) {
            if (deleteFileFromGridFs(f)) {
                deletedFromGridFs++;
            } else {
                failedGridFsDeletes++;
            }
        }
        
        if (!filesToDelete.isEmpty()) {
            long videoCount = filesToDelete.stream()
                .filter(file -> isVideoFile(file.getFileName()))
                .count();
            long otherFilesCount = filesToDelete.size() - videoCount;
            
            log.info("GridFS deletion summary for event {}: {} deleted, {} failed, {} total ({} video(s), {} other file(s))",
                    evenement.getId(), deletedFromGridFs, failedGridFsDeletes, filesToDelete.size(), videoCount, otherFilesCount);
        }

        // return the evenement
        HttpHeaders httpHeaders = new HttpHeaders();
        httpHeaders.setLocation(ServletUriComponentsBuilder
                .fromCurrentRequest().path("/{id}")
                .buildAndExpand(evenement.getId()).toUri());

        return new ResponseEntity<Evenement>(savedEvenement, httpHeaders, HttpStatus.CREATED);

    }

    /**
     * Files present in the old event but missing from the updated payload.
     */
    private List<FileUploaded> findRemovedFiles(Evenement oldEvent, Evenement newEvent) {
        List<FileUploaded> oldFiles = oldEvent.getFileUploadeds() != null
                ? oldEvent.getFileUploadeds()
                : Collections.emptyList();
        List<FileUploaded> newFiles = newEvent.getFileUploadeds() != null
                ? newEvent.getFileUploadeds()
                : Collections.emptyList();

        return oldFiles.stream()
                .filter(Objects::nonNull)
                .filter(file -> file.getFieldId() != null && !file.getFieldId().isBlank())
                .filter(file -> newFiles.stream()
                        .noneMatch(newFile -> newFile != null
                                && file.getFieldId().equals(newFile.getFieldId())))
                .collect(java.util.stream.Collectors.toList());
    }

    /**
     * Deletes one GridFS file and verifies it no longer exists in MongoDB.
     * @return true when the file is absent from GridFS after the operation
     */
    private boolean deleteFileFromGridFs(FileUploaded fileUploaded) {
        if (fileUploaded == null || fileUploaded.getFieldId() == null || fileUploaded.getFieldId().isBlank()) {
            log.warn("Skipping GridFS deletion: missing file id");
            return false;
        }

        String fileName = fileUploaded.getFileName() != null ? fileUploaded.getFileName() : "unknown";
        String fileId = fileUploaded.getFieldId();
        boolean isVideo = isVideoFile(fileName);
        String fileType = isVideo ? "VIDEO" : "FILE";

        log.info("Deleting {} from GridFS: id={}, name={}", fileType, fileId, fileName);

        try {
            ObjectId fileObjectId = new ObjectId(fileId);
            GridFSFile existingFile = gridFsTemplate.findOne(new Query(Criteria.where("_id").is(fileObjectId)));
            if (existingFile == null) {
                log.warn("{} already absent from GridFS: id={}, name={}", fileType, fileId, fileName);
                return true;
            }

            long fileSize = existingFile.getLength();
            gridFsTemplate.delete(new Query(Criteria.where("_id").is(fileObjectId)));

            GridFSFile remainingFile = gridFsTemplate.findOne(new Query(Criteria.where("_id").is(fileObjectId)));
            if (remainingFile != null) {
                log.error("{} still present in GridFS after delete: id={}, name={}", fileType, fileId, fileName);
                return false;
            }

            log.info("Deleted {} from GridFS: id={}, name={}, size={} bytes", fileType, fileId, fileName, fileSize);
            return true;
        } catch (IllegalArgumentException invalidObjectId) {
            log.warn("Invalid ObjectId for GridFS delete, retrying with string id: id={}, name={}", fileId, fileName);
            try {
                GridFSFile existingFile = gridFsTemplate.findOne(new Query(Criteria.where("_id").is(fileId)));
                if (existingFile == null) {
                    log.warn("{} already absent from GridFS (string id): id={}, name={}", fileType, fileId, fileName);
                    return true;
                }

                long fileSize = existingFile.getLength();
                gridFsTemplate.delete(new Query(Criteria.where("_id").is(fileId)));

                GridFSFile remainingFile = gridFsTemplate.findOne(new Query(Criteria.where("_id").is(fileId)));
                if (remainingFile != null) {
                    log.error("{} still present in GridFS after delete (string id): id={}, name={}", fileType, fileId, fileName);
                    return false;
                }

                log.info("Deleted {} from GridFS using string id: id={}, name={}, size={} bytes",
                        fileType, fileId, fileName, fileSize);
                return true;
            } catch (Exception retryError) {
                log.error("Error deleting {} from GridFS with string id: id={}, name={}",
                        fileType, fileId, fileName, retryError);
                return false;
            }
        } catch (Exception e) {
            log.error("Error deleting {} from GridFS: id={}, name={}", fileType, fileId, fileName, e);
            return false;
        }
    }

    /**
     * Check if a file is a video based on its filename
     */
    private boolean isVideoFile(String filename) {
        if (filename == null || filename.isEmpty()) {
            return false;
        }
        
        String extension = filename.toLowerCase();
        return extension.endsWith(".mp4") ||
               extension.endsWith(".webm") ||
               extension.endsWith(".ogg") ||
               extension.endsWith(".ogv") ||
               extension.endsWith(".mov") ||
               extension.endsWith(".avi") ||
               extension.endsWith(".mkv") ||
               extension.endsWith(".flv") ||
               extension.endsWith(".wmv") ||
               extension.endsWith(".m4v") ||
               extension.endsWith(".3gp");
    }

    /**
     * Helper method to determine content type from filename extension
     */
    private String getContentTypeFromFilename(String filename) {
        if (filename == null || filename.isEmpty()) {
            return "application/octet-stream";
        }
        
        String extension = filename.toLowerCase();
        if (extension.endsWith(".jpg") || extension.endsWith(".jpeg")) {
            return "image/jpeg";
        } else if (extension.endsWith(".png")) {
            return "image/png";
        } else if (extension.endsWith(".gif")) {
            return "image/gif";
        } else if (extension.endsWith(".bmp")) {
            return "image/bmp";
        } else if (extension.endsWith(".webp")) {
            return "image/webp";
        } else if (extension.endsWith(".svg")) {
            return "image/svg+xml";
        } else if (extension.endsWith(".pdf")) {
            return "application/pdf";
        } else if (extension.endsWith(".txt")) {
            return "text/plain";
        } else if (extension.endsWith(".html") || extension.endsWith(".htm")) {
            return "text/html";
        } else if (extension.endsWith(".css")) {
            return "text/css";
        } else if (extension.endsWith(".js")) {
            return "application/javascript";
        } else if (extension.endsWith(".json")) {
            return "application/json";
        } else if (extension.endsWith(".xml")) {
            return "application/xml";
        } else if (extension.endsWith(".zip")) {
            return "application/zip";
        } else if (extension.endsWith(".mp4")) {
            return "video/mp4";
        } else if (extension.endsWith(".webm")) {
            return "video/webm";
        } else if (extension.endsWith(".ogg") || extension.endsWith(".ogv")) {
            return "video/ogg";
        } else if (extension.endsWith(".mov")) {
            return "video/quicktime";
        } else if (extension.endsWith(".avi")) {
            return "video/x-msvideo";
        } else if (extension.endsWith(".mkv")) {
            return "video/x-matroska";
        } else if (extension.endsWith(".flv")) {
            return "video/x-flv";
        } else if (extension.endsWith(".wmv")) {
            return "video/x-ms-wmv";
        } else if (extension.endsWith(".m4v")) {
            return "video/x-m4v";
        } else if (extension.endsWith(".3gp")) {
            return "video/3gpp";
        } else if (extension.endsWith(".mp3")) {
            return "audio/mpeg";
        } else if (extension.endsWith(".wav")) {
            return "audio/wav";
        } else {
            return "application/octet-stream";
        }
    }

}
