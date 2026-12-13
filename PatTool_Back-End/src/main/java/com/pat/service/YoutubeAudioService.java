package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Plays a YouTube clip as sound only. The picture is never forwarded.
 * Phones get the audio file itself (Opus in WebM, or AAC in a fragmented MP4).
 * A raw ADTS stream has no timestamps: the mobile decoder then loses the frame
 * edges and the sound saturates or crackles.
 */
@Service
public class YoutubeAudioService {

    private static final Logger log = LoggerFactory.getLogger(YoutubeAudioService.class);
    private static final String PLAYER = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
    /** The API host answers JSON from a server. The site host often answers a consent page instead. */
    private static final String PLAYER_API = "https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false";
    private static final String VISITOR_API = "https://youtubei.googleapis.com/youtubei/v1/visitor_id?prettyPrint=false";
    /**
     * Versions above 1.65 return streams with no URL. This one still sends a direct googlevideo address,
     * which is what a server can play when the web and phone clients refuse the machine.
     */
    private static final String VR_VERSION = "1.65.10";
    private static final String VR_UA =
            "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
    private static final Duration CACHE_TTL = Duration.ofMinutes(10);
    private static final Duration VISITOR_TTL = Duration.ofHours(6);
    private static final Pattern VISITOR_ID = Pattern.compile("\"visitorData\"\\s*:\\s*\"([^\"]+)\"");
    private static final String UA = "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip";
    private static final String IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
    /**
     * A direct googlevideo URL often answers 403 as soon as the request goes past the
     * first megabyte. The HLS audio playlist from the same player response still plays.
     */
    private static final String VISION_UA =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

    private final RestTemplate http;
    private final ObjectMapper objectMapper;
    private final String configuredFfmpeg;
    private final ConcurrentHashMap<String, CachedAudio> cache = new ConcurrentHashMap<>();
    private final Object visitorLock = new Object();
    private volatile String ffmpegBin;
    private String visitorId;
    private Instant visitorExpires = Instant.EPOCH;

    public YoutubeAudioService(
            RestTemplateBuilder builder,
            ObjectMapper objectMapper,
            @Value("${app.video.ffmpeg.path:ffmpeg}") String configuredFfmpeg) {
        this.http = builder.connectTimeout(Duration.ofSeconds(5)).readTimeout(Duration.ofSeconds(12)).build();
        this.objectMapper = objectMapper;
        this.configuredFfmpeg = configuredFfmpeg;
    }

    public void stream(String videoId, String range, String format, HttpServletResponse response) throws IOException {
        String id = safeId(videoId);
        if (id.isEmpty()) {
            response.sendError(HttpServletResponse.SC_BAD_REQUEST);
            return;
        }
        Clients clients = new Clients(id);
        if (wantsWebm(format) && proxy(clients, id, range, response)) {
            return;
        }
        if (response.isCommitted()) {
            return;
        }
        if (streamHls(clients, id, response)) {
            return;
        }
        if (response.isCommitted()) {
            return;
        }
        if (remuxFirst(clients, response)) {
            return;
        }
        if (response.isCommitted()) {
            return;
        }
        streamProgressive(clients, id, response);
    }

    /**
     * Opus/WebM is one finite file. The phone can buffer it and keep the sample
     * clock, which a live AAC pipe cannot do.
     */
    private boolean proxy(Clients clients, String id, String clientRange, HttpServletResponse response) throws IOException {
        Set<String> skip = new HashSet<>();
        CachedAudio audio = null;
        HttpURLConnection conn = null;
        int status = 0;
        while (true) {
            audio = nextAudio(clients, true, skip);
            if (audio == null) {
                return false;
            }
            if (!audio.mime().startsWith("audio/webm")) {
                skip.add(audio.url());
                continue;
            }
            if (!wholeFile(audio)) {
                log.warn("YouTube audio stops after the first megabyte for {}", id);
                skip.add(audio.url());
                continue;
            }
            conn = openAudio(audio, clientRange);
            status = conn.getResponseCode();
            if (status == 200 || status == 206) {
                break;
            }
            log.warn("YouTube audio upstream HTTP {} for {}", status, id);
            conn.disconnect();
            skip.add(audio.url());
        }
        boolean partial = partialRequest(clientRange, audio.bytes()) && status == 206;
        response.setStatus(partial ? HttpServletResponse.SC_PARTIAL_CONTENT : HttpServletResponse.SC_OK);
        response.setCharacterEncoding((String) null);
        response.setBufferSize(32 * 1024);
        response.setHeader(HttpHeaders.CONTENT_TYPE, "audio/webm");
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        response.setHeader(HttpHeaders.ACCEPT_RANGES, "bytes");
        if (partial) {
            copyHeader(conn, response, HttpHeaders.CONTENT_RANGE);
            copyHeader(conn, response, HttpHeaders.CONTENT_LENGTH);
        } else {
            long len = conn.getContentLengthLong();
            if (len <= 0 && !partialRequest(clientRange, audio.bytes())) {
                len = audio.bytes();
            }
            if (len > 0) {
                response.setContentLengthLong(len);
            }
        }
        try (InputStream in = conn.getInputStream(); OutputStream out = response.getOutputStream()) {
            copyFlush(in, out, response);
        } catch (IOException e) {
            log.debug("YouTube audio pipe closed for {}", id);
        } finally {
            conn.disconnect();
        }
        return true;
    }

    /** AAC wrapped as a fragmented MP4, so Safari gets timestamps instead of raw ADTS. */
    private boolean remuxMp4(CachedAudio audio, HttpServletResponse response) throws IOException {
        String ffmpeg = ffmpegBin();
        if (ffmpeg == null || audio.url() == null || audio.url().isBlank()) {
            return false;
        }
        List<String> cmd = new ArrayList<>();
        cmd.add(ffmpeg);
        cmd.add("-hide_banner");
        cmd.add("-loglevel");
        cmd.add("error");
        cmd.add("-nostdin");
        cmd.add("-rw_timeout");
        cmd.add("20000000");
        cmd.add("-user_agent");
        cmd.add(agentOf(audio));
        String range = fileRange(null, audio.bytes());
        if (range != null) {
            cmd.add("-headers");
            cmd.add("Range: " + range + "\r\n");
        }
        cmd.add("-i");
        cmd.add(audio.url());
        cmd.add("-vn");
        cmd.add("-c:a");
        cmd.add("copy");
        cmd.add("-movflags");
        cmd.add("frag_keyframe+empty_moov+default_base_moof");
        cmd.add("-frag_duration");
        cmd.add("1000000");
        cmd.add("-f");
        cmd.add("mp4");
        cmd.add("pipe:1");
        Process process;
        try {
            process = new ProcessBuilder(cmd)
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (IOException e) {
            log.warn("ffmpeg could not remux audio");
            return false;
        }
        try (InputStream in = process.getInputStream()) {
            byte[] buf = new byte[64 * 1024];
            int n = in.read(buf);
            if (n < 0) {
                process.destroy();
                return false;
            }
            response.setStatus(HttpServletResponse.SC_OK);
            response.setCharacterEncoding((String) null);
            response.setBufferSize(32 * 1024);
            response.setHeader(HttpHeaders.CONTENT_TYPE, "audio/mp4");
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            response.setHeader(HttpHeaders.ACCEPT_RANGES, "none");
            OutputStream out = response.getOutputStream();
            out.write(buf, 0, n);
            response.flushBuffer();
            copyFlush(in, out, response);
            return true;
        } catch (IOException e) {
            log.debug("YouTube audio remux closed");
            return true;
        } finally {
            if (process.isAlive()) {
                process.destroy();
            }
        }
    }

    /**
     * Last resort: the combined picture file, re-encoded to 48 kHz AAC in a
     * fragmented MP4. 44.1 kHz ADTS is what makes phone decoders crackle.
     */
    private boolean remuxFirst(Clients clients, HttpServletResponse response) throws IOException {
        Set<String> skip = new HashSet<>();
        while (true) {
            CachedAudio audio = nextAudio(clients, false, skip);
            if (audio == null) {
                return false;
            }
            if (remuxMp4(audio, response)) {
                return true;
            }
            skip.add(audio.url());
        }
    }

    /**
     * The direct file is cut off after the first megabyte on this network.
     * The HLS audio playlist from the same response is still a sequence of short
     * segments, which ffmpeg turns into one fragmented MP4 the page can play.
     */
    private boolean streamHls(Clients clients, String id, HttpServletResponse response) throws IOException {
        String ffmpeg = ffmpegBin();
        if (ffmpeg == null) {
            return false;
        }
        for (int i = 3; i >= 0; i--) {
            PlayerSource hit = clients.get(i);
            if (hit == null) {
                continue;
            }
            String master = hit.root().path("streamingData").path("hlsManifestUrl").asText("");
            if (!master.startsWith("https://") || !googlevideo(master)) {
                continue;
            }
            String playlist = audioPlaylist(fetchText(master, hit.agent()));
            if (playlist == null) {
                continue;
            }
            if (remuxPlaylist(ffmpeg, playlist, hit.agent(), response)) {
                return true;
            }
            if (response.isCommitted()) {
                log.debug("YouTube HLS audio pipe closed for {}", id);
                return true;
            }
        }
        return false;
    }

    private boolean remuxPlaylist(String ffmpeg, String playlist, String agent, HttpServletResponse response)
            throws IOException {
        List<String> cmd = new ArrayList<>();
        cmd.add(ffmpeg);
        cmd.add("-hide_banner");
        cmd.add("-loglevel");
        cmd.add("error");
        cmd.add("-nostdin");
        cmd.add("-rw_timeout");
        cmd.add("20000000");
        cmd.add("-user_agent");
        cmd.add(agent == null || agent.isBlank() ? VISION_UA : agent);
        cmd.add("-i");
        cmd.add(playlist);
        cmd.add("-vn");
        cmd.add("-c:a");
        cmd.add("copy");
        cmd.add("-bsf:a");
        cmd.add("aac_adtstoasc");
        cmd.add("-movflags");
        cmd.add("frag_keyframe+empty_moov+default_base_moof");
        cmd.add("-frag_duration");
        cmd.add("1000000");
        cmd.add("-f");
        cmd.add("mp4");
        cmd.add("pipe:1");
        Process process;
        try {
            process = new ProcessBuilder(cmd)
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (IOException e) {
            log.warn("ffmpeg could not read the HLS audio playlist");
            return false;
        }
        try (InputStream in = process.getInputStream()) {
            byte[] buf = new byte[64 * 1024];
            int n = in.read(buf);
            if (n < 0) {
                process.destroy();
                return false;
            }
            response.setStatus(HttpServletResponse.SC_OK);
            response.setCharacterEncoding((String) null);
            response.setBufferSize(32 * 1024);
            response.setHeader(HttpHeaders.CONTENT_TYPE, "audio/mp4");
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            response.setHeader(HttpHeaders.ACCEPT_RANGES, "none");
            OutputStream out = response.getOutputStream();
            out.write(buf, 0, n);
            response.flushBuffer();
            copyFlush(in, out, response);
            return true;
        } catch (IOException e) {
            log.debug("YouTube HLS audio pipe closed");
            return true;
        } finally {
            if (process.isAlive()) {
                process.destroy();
            }
        }
    }

    private String fetchText(String url, String agent) {
        HttpURLConnection conn = null;
        try {
            conn = open(url, null, agent);
            conn.setReadTimeout(12_000);
            if (conn.getResponseCode() != 200) {
                return null;
            }
            try (InputStream in = conn.getInputStream()) {
                byte[] body = in.readNBytes(512 * 1024);
                return new String(body, StandardCharsets.UTF_8);
            }
        } catch (IOException e) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void streamProgressive(Clients clients, String id, HttpServletResponse response) throws IOException {
        String ffmpeg = ffmpegBin();
        if (ffmpeg == null) {
            log.warn("ffmpeg is not available, audio-only playback cannot drop the picture");
            response.sendError(HttpServletResponse.SC_BAD_GATEWAY);
            return;
        }
        Set<String> skip = new HashSet<>();
        HttpURLConnection conn = null;
        while (true) {
            CachedAudio picture = nextPicture(clients, skip);
            if (picture == null) {
                response.sendError(HttpServletResponse.SC_NOT_FOUND);
                return;
            }
            HttpURLConnection trial = open(picture.url(), null, picture.agent());
            int status = trial.getResponseCode();
            if (status == 200 || status == 206) {
                conn = trial;
                break;
            }
            log.warn("YouTube picture upstream HTTP {} for {}", status, id);
            trial.disconnect();
            skip.add(picture.url());
        }
        final HttpURLConnection source = conn;
        Process ffmpegProcess;
        try {
            ffmpegProcess = new ProcessBuilder(
                    ffmpeg,
                    "-hide_banner",
                    "-loglevel", "error",
                    "-nostdin",
                    "-i", "pipe:0",
                    "-vn",
                    "-af", "aresample=async=1:first_pts=0",
                    "-c:a", "aac",
                    "-b:a", "160k",
                    "-ar", "48000",
                    "-ac", "2",
                    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
                    "-frag_duration", "1000000",
                    "-f", "mp4",
                    "pipe:1")
                    .redirectError(ProcessBuilder.Redirect.DISCARD)
                    .start();
        } catch (IOException e) {
            conn.disconnect();
            log.warn("ffmpeg could not start for {}", id);
            response.sendError(HttpServletResponse.SC_BAD_GATEWAY);
            return;
        }
        Thread feeder = Thread.startVirtualThread(() -> {
            try (InputStream in = source.getInputStream(); OutputStream toFfmpeg = ffmpegProcess.getOutputStream()) {
                in.transferTo(toFfmpeg);
            } catch (IOException e) {
                log.debug("YouTube picture feed closed for {}", id);
            } finally {
                source.disconnect();
                try {
                    ffmpegProcess.getOutputStream().close();
                } catch (IOException ignored) {
                    /* the encoder already stopped */
                }
            }
        });
        response.setStatus(HttpServletResponse.SC_OK);
        response.setCharacterEncoding((String) null);
        response.setBufferSize(32 * 1024);
        response.setHeader(HttpHeaders.CONTENT_TYPE, "audio/mp4");
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        response.setHeader(HttpHeaders.ACCEPT_RANGES, "none");
        try (InputStream audio = ffmpegProcess.getInputStream(); OutputStream out = response.getOutputStream()) {
            copyFlush(audio, out, response);
        } catch (IOException e) {
            log.debug("YouTube audio pipe closed for {}", id);
            ffmpegProcess.destroy();
        } finally {
            if (ffmpegProcess.isAlive()) {
                ffmpegProcess.destroy();
            }
            try {
                feeder.join(Duration.ofSeconds(5).toMillis());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    /** False when googlevideo will refuse any range that ends past the first megabyte. */
    private static boolean wholeFile(CachedAudio audio) {
        long total = audio.bytes();
        if (total <= 1024L * 1024L) {
            return true;
        }
        HttpURLConnection conn = null;
        try {
            conn = open(audio.url(), "bytes=" + (total - 1) + "-" + (total - 1), agentOf(audio));
            conn.setReadTimeout(8_000);
            int status = conn.getResponseCode();
            return status == 200 || status == 206;
        } catch (IOException e) {
            return false;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private HttpURLConnection openAudio(CachedAudio audio, String clientRange) throws IOException {
        String closed = fileRange(clientRange, audio.bytes());
        HttpURLConnection conn = open(audio.url(), closed, audio.agent());
        int status = conn.getResponseCode();
        if (closed != null && (status == 400 || status == 403 || status == 416)) {
            conn.disconnect();
            return open(audio.url(), null, audio.agent());
        }
        return conn;
    }

    /** A cached URL, fetched again when the previous one has expired. */
    private CachedAudio fresh(String id, boolean webm) {
        return resolve(id, webm);
    }

    private static void copyFlush(InputStream in, OutputStream out, HttpServletResponse response) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) >= 0) {
            out.write(buf, 0, n);
            response.flushBuffer();
        }
    }

    private CachedAudio resolvePicture(String id) {
        String key = id + "|picture";
        CachedAudio cached = cache.get(key);
        if (cached != null && cached.expires.isAfter(Instant.now())) {
            return cached;
        }
        PlayerSource hit = lookup(id);
        String url = hit == null ? null : pickProgressiveUrl(hit.root());
        if (url == null) {
            cache.remove(key);
            return null;
        }
        CachedAudio picture = new CachedAudio(url, "video/mp4", Instant.now().plus(CACHE_TTL), -1, hit.agent());
        cache.put(key, picture);
        return picture;
    }

    private String ffmpegBin() {
        String cached = ffmpegBin;
        if (cached != null) {
            return cached.isBlank() ? null : cached;
        }
        String found = firstWorking(
                configuredFfmpeg,
                "ffmpeg",
                "C:\\Program Files\\BluOS Controller\\resources\\bin\\ffmpeg.exe");
        ffmpegBin = found == null ? "" : found;
        return found;
    }

    private static String firstWorking(String... candidates) {
        for (String candidate : candidates) {
            if (candidate == null || candidate.isBlank()) {
                continue;
            }
            try {
                Process process = new ProcessBuilder(candidate, "-version")
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                if (process.waitFor() == 0) {
                    return candidate;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return null;
            } catch (IOException ignored) {
                /* try the next location */
            }
        }
        return null;
    }

    private CachedAudio resolve(String id, boolean webm) {
        String key = id + (webm ? "|webm" : "|mp4");
        CachedAudio cached = cache.get(key);
        if (cached != null && cached.expires.isAfter(Instant.now())) {
            return cached;
        }
        CachedAudio fresh = fetch(id, webm);
        if (fresh == null) {
            cache.remove(key);
            return null;
        }
        cache.put(key, fresh);
        return fresh;
    }

    private CachedAudio fetch(String id, boolean webm) {
        PlayerSource hit = lookup(id);
        if (hit == null) {
            return null;
        }
        CachedAudio picked = pickAudio(hit.root(), webm);
        if (picked == null) {
            return null;
        }
        return new CachedAudio(picked.url(), picked.mime(), picked.expires(), picked.bytes(), hit.agent());
    }

    /**
     * The headset client first: a server often gets a direct URL from it when the
     * phone clients answer "sign in". visionOS next, because that URL plays the
     * whole file. Android and iOS stay last: their URLs stop after the first megabyte.
     */
    private PlayerSource lookup(String id) {
        PlayerSource oculus = oculus(id);
        if (oculus != null) {
            return oculus;
        }
        PlayerSource vision = vision(id);
        if (vision != null) {
            return vision;
        }
        PlayerSource android = mobile(id, "ANDROID", "20.10.38", UA, client -> {
            client.put("androidSdkVersion", 30);
            client.put("osName", "Android");
            client.put("osVersion", "11");
        });
        if (android != null) {
            return android;
        }
        PlayerSource ios = mobile(id, "IOS", "20.10.4", IOS_UA, client -> {
            client.put("deviceModel", "iPhone16,2");
            client.put("osName", "iPhone");
            client.put("osVersion", "18.3.2.22D82");
        });
        if (ios != null) {
            return ios;
        }
        log.warn("YouTube audio has no playable stream for {}", id);
        return null;
    }

    /** Audio from the next client whose URL was not already refused by googlevideo. */
    private CachedAudio nextAudio(Clients clients, boolean webm, Set<String> skip) {
        for (int i = 0; i < 4; i++) {
            PlayerSource hit = clients.get(i);
            if (hit == null) {
                continue;
            }
            CachedAudio picked = pickAudio(hit.root(), webm);
            if (picked == null || skip.contains(picked.url())) {
                continue;
            }
            return new CachedAudio(picked.url(), picked.mime(), picked.expires(), picked.bytes(), hit.agent());
        }
        return null;
    }

    /** Progressive file from the next client, used only when the audio-only URLs failed. */
    private CachedAudio nextPicture(Clients clients, Set<String> skip) {
        for (int i = 0; i < 4; i++) {
            PlayerSource hit = clients.get(i);
            if (hit == null) {
                continue;
            }
            String url = pickProgressiveUrl(hit.root());
            if (url == null || skip.contains(url)) {
                continue;
            }
            return new CachedAudio(url, "video/mp4", Instant.now().plus(CACHE_TTL), -1, hit.agent());
        }
        return null;
    }

    /**
     * Clients in the order a server can actually play them. The headset client is first
     * when it returns a direct URL. Android is next: it is the one that played in production
     * before visionOS was preferred. visionOS is last, because a catalog entry that cannot
     * be downloaded must not hide the client that still works.
     */
    private PlayerSource loadClient(String id, int index) {
        return switch (index) {
            case 0 -> oculus(id);
            case 1 -> mobile(id, "ANDROID", "20.10.38", UA, client -> {
                client.put("androidSdkVersion", 30);
                client.put("osName", "Android");
                client.put("osVersion", "11");
            });
            case 2 -> mobile(id, "IOS", "20.10.4", IOS_UA, client -> {
                client.put("deviceModel", "iPhone16,2");
                client.put("osName", "iPhone");
                client.put("osVersion", "18.3.2.22D82");
            });
            case 3 -> vision(id);
            default -> null;
        };
    }

    private final class Clients {
        private final String id;
        private final PlayerSource[] slot = new PlayerSource[4];
        private final boolean[] asked = new boolean[4];

        private Clients(String id) {
            this.id = id;
        }

        private PlayerSource get(int index) {
            if (index < 0 || index >= slot.length) {
                return null;
            }
            if (!asked[index]) {
                asked[index] = true;
                slot[index] = loadClient(id, index);
            }
            return slot[index];
        }
    }

    /** Direct URL, no signature. A datacenter is refused by the web player and still answered here. */
    private PlayerSource oculus(String id) {
        String visitor = visitorData();
        JsonNode root = oculusPlayer(id, visitor);
        if (loginRequired(root)) {
            forgetVisitor();
            visitor = visitorData();
            root = oculusPlayer(id, visitor);
        }
        if (!hasStream(root)) {
            notePlayability("ANDROID_VR", id, root);
            return null;
        }
        return new PlayerSource(root, VR_UA);
    }

    private JsonNode oculusPlayer(String id, String visitor) {
        return postPlayer(id, "ANDROID_VR", VR_VERSION, VR_UA, client -> {
            client.put("deviceMake", "Oculus");
            client.put("deviceModel", "Quest 3");
            client.put("osName", "Android");
            client.put("osVersion", "12L");
            client.put("androidSdkVersion", 32);
            if (visitor != null && !visitor.isBlank()) {
                client.put("visitorData", visitor);
            }
        });
    }

    private PlayerSource mobile(String id, String name, String version, String agent, Consumer<ObjectNode> extras) {
        String visitor = visitorData();
        JsonNode root = postPlayer(id, name, version, agent, client -> {
            extras.accept(client);
            if (visitor != null && !visitor.isBlank()) {
                client.put("visitorData", visitor);
            }
        });
        if (loginRequired(root)) {
            forgetVisitor();
            String fresh = visitorData();
            root = postPlayer(id, name, version, agent, client -> {
                extras.accept(client);
                if (fresh != null && !fresh.isBlank()) {
                    client.put("visitorData", fresh);
                }
            });
        }
        if (!hasStream(root)) {
            notePlayability(name, id, root);
            return null;
        }
        return new PlayerSource(root, agent);
    }

    private void notePlayability(String client, String id, JsonNode root) {
        if (root == null) {
            log.warn("YouTube audio {} returned nothing for {}", client, id);
            return;
        }
        String status = root.path("playabilityStatus").path("status").asText("");
        String reason = root.path("playabilityStatus").path("reason").asText("");
        if (status.isBlank() && reason.isBlank()) {
            log.warn("YouTube audio {} has no stream for {}", client, id);
            return;
        }
        log.warn("YouTube audio {} status {} for {}: {}", client, status, id, reason);
    }

    private PlayerSource vision(String id) {
        String visitor = visitorData();
        if (visitor == null || visitor.isBlank()) {
            return null;
        }
        JsonNode root = visionPlayer(id, visitor);
        if (loginRequired(root)) {
            forgetVisitor();
            visitor = visitorData();
            if (visitor == null || visitor.isBlank()) {
                return null;
            }
            root = visionPlayer(id, visitor);
        }
        if (!hasStream(root)) {
            return null;
        }
        return new PlayerSource(root, VISION_UA);
    }

    private JsonNode visionPlayer(String id, String visitor) {
        return postPlayer(id, "VISIONOS", "1.02", VISION_UA, client -> {
            client.put("deviceMake", "Apple");
            client.put("deviceModel", "RealityDevice17,1");
            client.put("osName", "visionOS");
            client.put("osVersion", "26.5.23O471");
            client.put("visitorData", visitor);
        });
    }

    private String visitorData() {
        synchronized (visitorLock) {
            if (visitorId != null && visitorExpires.isAfter(Instant.now())) {
                return visitorId;
            }
            String fresh = loadVisitor();
            if (fresh == null || fresh.isBlank()) {
                log.warn("YouTube audio lookup has no visitor id");
                return visitorId;
            }
            visitorId = fresh;
            visitorExpires = Instant.now().plus(VISITOR_TTL);
            return visitorId;
        }
    }

    private void forgetVisitor() {
        synchronized (visitorLock) {
            visitorId = null;
            visitorExpires = Instant.EPOCH;
        }
    }

    private String loadVisitor() {
        String fromApi = visitorFromApi();
        if (fromApi != null) {
            return fromApi;
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set(HttpHeaders.USER_AGENT,
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
            headers.set(HttpHeaders.ACCEPT, "text/html");
            headers.set(HttpHeaders.ACCEPT_LANGUAGE, "en");
            ResponseEntity<String> response = http.exchange(
                    "https://www.youtube.com/", HttpMethod.GET, new HttpEntity<>(headers), String.class);
            return visitorId(response.getBody());
        } catch (RestClientException e) {
            log.warn("YouTube visitor lookup failed");
            return null;
        }
    }

    /** The homepage scrape is a consent page from a server. This call still returns a visitor id. */
    private String visitorFromApi() {
        try {
            ObjectNode root = objectMapper.createObjectNode();
            ObjectNode client = root.putObject("context").putObject("client");
            client.put("clientName", "ANDROID_VR");
            client.put("clientVersion", VR_VERSION);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set(HttpHeaders.USER_AGENT, VR_UA);
            ResponseEntity<String> response = http.postForEntity(
                    VISITOR_API, new HttpEntity<>(root.toString(), headers), String.class);
            return visitorId(response.getBody());
        } catch (RestClientException e) {
            log.warn("YouTube visitor api failed");
            return null;
        }
    }

    static String visitorId(String html) {
        if (html == null || html.isBlank()) {
            return null;
        }
        Matcher matcher = VISITOR_ID.matcher(html);
        if (!matcher.find()) {
            return null;
        }
        String id = matcher.group(1).trim();
        return id.isEmpty() ? null : id;
    }

    private static boolean hasStream(JsonNode root) {
        return pickAudio(root, true) != null || pickProgressiveUrl(root) != null;
    }

    private static boolean loginRequired(JsonNode root) {
        return root != null && "LOGIN_REQUIRED".equals(root.path("playabilityStatus").path("status").asText(""));
    }

    private JsonNode postPlayer(
            String id,
            String clientName,
            String clientVersion,
            String userAgent,
            Consumer<ObjectNode> extras) {
        ObjectNode root = objectMapper.createObjectNode();
        ObjectNode client = root.putObject("context").putObject("client");
        client.put("clientName", clientName);
        client.put("clientVersion", clientVersion);
        client.put("hl", "fr");
        client.put("gl", "FR");
        extras.accept(client);
        root.put("videoId", id);
        root.put("contentCheckOk", true);
        root.put("racyCheckOk", true);
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set(HttpHeaders.USER_AGENT, userAgent);
            headers.set(HttpHeaders.ACCEPT, "application/json");
            if ("VISIONOS".equals(clientName)) {
                headers.set("X-YouTube-Client-Name", "101");
                headers.set("X-YouTube-Client-Version", clientVersion);
            }
            if (client.hasNonNull("visitorData")) {
                headers.set("X-Goog-Visitor-Id", client.get("visitorData").asText());
            }
            HttpEntity<String> entity = new HttpEntity<>(root.toString(), headers);
            String body = null;
            for (String url : new String[] { PLAYER_API, PLAYER }) {
                try {
                    ResponseEntity<String> response = http.postForEntity(url, entity, String.class);
                    String candidate = response.getBody();
                    if (candidate != null && candidate.trim().startsWith("{")) {
                        body = candidate;
                        break;
                    }
                } catch (RestClientException e) {
                    body = null;
                }
            }
            if (body == null || body.isBlank()) {
                log.warn("YouTube audio lookup failed for {}", id);
                return null;
            }
            return objectMapper.readTree(body);
        } catch (IOException e) {
            log.warn("YouTube audio lookup failed for {}", id);
            return null;
        }
    }

    /** Combined picture-and-sound file. Itag 18 is the small one YouTube still sends whole. */
    static String pickProgressiveUrl(JsonNode root) {
        JsonNode formats = root == null ? null : root.path("streamingData").path("formats");
        if (formats == null || !formats.isArray()) {
            return null;
        }
        String smallest = null;
        long smallestLen = Long.MAX_VALUE;
        for (JsonNode format : formats) {
            String url = format.path("url").asText("");
            String mime = format.path("mimeType").asText("");
            if (!mime.startsWith("video/") || !url.startsWith("https://") || !googlevideo(url)) {
                continue;
            }
            if (format.path("itag").asInt(0) == 18) {
                return url;
            }
            long len = format.path("contentLength").asLong(Long.MAX_VALUE);
            if (len < smallestLen) {
                smallestLen = len;
                smallest = url;
            }
        }
        return smallest;
    }

    /** An audio-only adaptive format. Video itags are ignored. */
    static CachedAudio pickAudio(JsonNode root) {
        return pickAudio(root, true);
    }

    /** WebM Opus plays in the page audio element. The MP4 from YouTube is a video fragment and does not. */
    static CachedAudio pickAudio(JsonNode root, boolean webm) {
        JsonNode formats = root == null ? null : root.path("streamingData").path("adaptiveFormats");
        if (formats == null || !formats.isArray()) {
            return null;
        }
        CachedAudio best = null;
        int bestRank = -1;
        for (JsonNode format : formats) {
            String mime = format.path("mimeType").asText("");
            String url = format.path("url").asText("");
            if (!mime.startsWith("audio/") || !url.startsWith("https://") || !googlevideo(url)) {
                continue;
            }
            int rank = audioRank(format.path("itag").asInt(0), mime, webm);
            if (rank > bestRank) {
                bestRank = rank;
                String type = mime.split(";")[0].trim().toLowerCase(Locale.ROOT);
                best = new CachedAudio(url, type, Instant.now().plus(CACHE_TTL), contentLength(format));
            }
        }
        return best;
    }

    private static int audioRank(int itag, String mime, boolean webm) {
        boolean opus = mime.startsWith("audio/webm");
        if (webm && itag == 251) {
            return 4;
        }
        boolean aac = itag == 140 || mime.startsWith("audio/mp4");
        if (webm) {
            if (opus) {
                return 3;
            }
            if (aac) {
                return 2;
            }
        } else if (aac) {
            return 3;
        } else if (opus) {
            return 2;
        }
        return 1;
    }

    /** Chrome and the Android WebView ask for webm. Safari asks for mp4. */
    static boolean wantsWebm(String format) {
        if (format == null || format.isBlank()) {
            return true;
        }
        String fmt = format.trim().toLowerCase(Locale.ROOT);
        return !fmt.equals("mp4") && !fmt.equals("m4a") && !fmt.equals("aac");
    }

    /**
     * Closed byte range covering the whole file, or the slice the player asked for.
     * YouTube rejects an open-ended {@code bytes=0-}.
     */
    static String fileRange(String clientRange, long total) {
        if (total <= 0) {
            return null;
        }
        long start = 0;
        long end = total - 1;
        if (clientRange != null && clientRange.startsWith("bytes=")) {
            String spec = clientRange.substring("bytes=".length()).trim();
            int comma = spec.indexOf(',');
            if (comma >= 0) {
                spec = spec.substring(0, comma).trim();
            }
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String left = spec.substring(0, dash).trim();
                String right = spec.substring(dash + 1).trim();
                if (left.isEmpty()) {
                    long suffix = 0;
                    try {
                        suffix = right.isEmpty() ? 0 : Long.parseLong(right);
                    } catch (NumberFormatException ignored) {
                        suffix = 0;
                    }
                    if (suffix > 0) {
                        start = Math.max(0, total - suffix);
                    }
                } else {
                    try {
                        start = Long.parseLong(left);
                    } catch (NumberFormatException ignored) {
                        start = 0;
                    }
                    if (!right.isEmpty()) {
                        try {
                            end = Long.parseLong(right);
                        } catch (NumberFormatException ignored) {
                            end = total - 1;
                        }
                    }
                }
            }
        }
        if (start < 0) {
            start = 0;
        }
        if (start >= total) {
            start = total - 1;
        }
        if (end < start || end >= total) {
            end = total - 1;
        }
        return "bytes=" + start + "-" + end;
    }

    /** True when the player asked for a slice, not the whole file. */
    static boolean partialRequest(String clientRange, long total) {
        if (clientRange == null || !clientRange.startsWith("bytes=") || total <= 0) {
            return false;
        }
        String closed = fileRange(clientRange, total);
        return closed != null && !closed.equals("bytes=0-" + (total - 1));
    }

    static long contentLength(JsonNode format) {
        long len = format == null ? -1 : format.path("contentLength").asLong(-1);
        if (len > 0) {
            return len;
        }
        String url = format == null ? "" : format.path("url").asText("");
        int at = url.indexOf("clen=");
        if (at < 0) {
            return -1;
        }
        int start = at + "clen=".length();
        int end = start;
        while (end < url.length() && Character.isDigit(url.charAt(end))) {
            end++;
        }
        if (end == start) {
            return -1;
        }
        try {
            long parsed = Long.parseLong(url.substring(start, end));
            return parsed > 0 ? parsed : -1;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** YouTube rejects an open-ended range. Keep each pull to one megabyte. */
    static String upstreamRange(String clientRange) {
        long chunk = 1024L * 1024L;
        long start = 0;
        long end = chunk - 1;
        if (clientRange != null && clientRange.startsWith("bytes=")) {
            String spec = clientRange.substring("bytes=".length()).trim();
            int dash = spec.indexOf('-');
            if (dash > 0) {
                try {
                    start = Long.parseLong(spec.substring(0, dash).trim());
                } catch (NumberFormatException ignored) {
                    start = 0;
                }
                String tail = spec.substring(dash + 1).trim();
                int comma = tail.indexOf(',');
                if (comma >= 0) {
                    tail = tail.substring(0, comma).trim();
                }
                if (!tail.isEmpty()) {
                    try {
                        end = Long.parseLong(tail);
                    } catch (NumberFormatException ignored) {
                        end = start + chunk - 1;
                    }
                } else {
                    end = start + chunk - 1;
                }
            }
        }
        if (start < 0) {
            start = 0;
        }
        if (end < start || end - start + 1 > chunk) {
            end = start + chunk - 1;
        }
        return "bytes=" + start + "-" + end;
    }

    /** The audio rendition inside an HLS master playlist. The higher itag is the clearer one. */
    static String audioPlaylist(String master) {
        if (master == null || master.isBlank()) {
            return null;
        }
        String best = null;
        int bestItag = -1;
        for (String raw : master.split("\\R")) {
            String line = raw.trim();
            if (!line.contains("TYPE=AUDIO")) {
                continue;
            }
            String uri = attribute(line, "URI");
            if (!googlevideo(uri)) {
                continue;
            }
            int itag = hlsItag(uri);
            if (itag >= bestItag) {
                bestItag = itag;
                best = uri;
            }
        }
        return best;
    }

    static String attribute(String line, String name) {
        if (line == null || name == null) {
            return null;
        }
        String key = name + "=\"";
        int at = line.indexOf(key);
        if (at < 0) {
            return null;
        }
        int start = at + key.length();
        int end = line.indexOf('"', start);
        if (end < 0) {
            return null;
        }
        return line.substring(start, end);
    }

    static int hlsItag(String url) {
        if (url == null) {
            return 0;
        }
        int at = url.indexOf("/itag/");
        if (at < 0) {
            return 0;
        }
        int start = at + "/itag/".length();
        int end = start;
        while (end < url.length() && Character.isDigit(url.charAt(end))) {
            end++;
        }
        if (end == start) {
            return 0;
        }
        try {
            return Integer.parseInt(url.substring(start, end));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    static boolean googlevideo(String url) {
        if (url == null || url.isBlank()) {
            return false;
        }
        try {
            String host = URI.create(url).getHost();
            if (host == null) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            return host.equals("googlevideo.com") || host.endsWith(".googlevideo.com");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static String agentOf(CachedAudio audio) {
        if (audio == null || audio.agent() == null || audio.agent().isBlank()) {
            return UA;
        }
        return audio.agent();
    }

    private static HttpURLConnection open(String url, String range, String agent) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) URI.create(url).toURL().openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(8_000);
        conn.setReadTimeout(180_000);
        conn.setRequestProperty("User-Agent", agent == null || agent.isBlank() ? UA : agent);
        conn.setRequestProperty("Accept", "*/*");
        if (range != null && range.startsWith("bytes=")) {
            conn.setRequestProperty("Range", range);
        }
        return conn;
    }

    private static void copyHeader(HttpURLConnection conn, HttpServletResponse response, String name) {
        String value = conn.getHeaderField(name);
        if (value != null && !value.isBlank()) {
            response.setHeader(name, value);
        }
    }

    static String safeId(String raw) {
        if (raw == null) {
            return "";
        }
        String id = raw.trim();
        return id.matches("[a-zA-Z0-9_-]{11}") ? id : "";
    }

    record CachedAudio(String url, String mime, Instant expires, long bytes, String agent) {
        CachedAudio(String url, String mime, Instant expires, long bytes) {
            this(url, mime, expires, bytes, null);
        }
    }

    private record PlayerSource(JsonNode root, String agent) {}
}
