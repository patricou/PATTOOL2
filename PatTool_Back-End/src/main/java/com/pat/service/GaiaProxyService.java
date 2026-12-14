package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.pat.controller.dto.GaiaDtos.GaiaAvailability;
import com.pat.controller.dto.GaiaDtos.GaiaCapabilities;
import com.pat.controller.dto.GaiaDtos.GaiaDataLink;
import com.pat.controller.dto.GaiaDtos.GaiaJob;
import com.pat.controller.dto.GaiaDtos.GaiaLink;
import com.pat.controller.dto.GaiaDtos.GaiaTable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Proxy lecture seule de l'archive publique ESA Gaia (TAP et DataLink).
 * Les hôtes sont figés sur {@code gea.esac.esa.int}. Les identifiants de job
 * ne sont jamais pris comme URL : seul le segment final est réutilisé.
 */
@Service
public class GaiaProxyService {

    private static final Logger log = LoggerFactory.getLogger(GaiaProxyService.class);
    private static final String UA = "PATTOOL-GaiaProxy/1.0";
    private static final String HOST = "gea.esac.esa.int";
    private static final String TAP = "https://gea.esac.esa.int/tap-server/tap";
    /** Miroir public utilisé quand l'archive ESA renvoie sa page de maintenance. Catalogue DR3 allégé. */
    private static final String MIRROR = "https://dc.g-vo.org/tap";
    private static final String DATALINK = "https://gea.esac.esa.int/data-server";
    private static final int MAX_ADQL = 6000;
    private static final int MAX_BYTES = 2_000_000;
    private static final int MAX_ROWS = 300;
    private static final int MAX_COLS = 220;
    private static final int MAX_CELL = 500;
    private static final int MAX_LINKS = 80;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(45);

    static final Set<String> RELEASES = Set.of("Gaia DR4", "Gaia DR3", "Gaia DR2", "Gaia DR1");
    private static final Pattern JOB_ID = Pattern.compile("[A-Za-z0-9]{4,80}");
    private static final Pattern SOURCE_IDS = Pattern.compile("\\d{1,20}(?:,\\d{1,20}){0,4}");
    private static final Pattern DESIGNATION = Pattern.compile("Gaia DR[1-4] \\d{1,20}");
    private static final Pattern RETRIEVAL = Pattern.compile("[A-Z][A-Z0-9_]{1,48}");
    private static final Pattern KEYWORD = Pattern.compile("[\\p{L}\\p{N} ._+\\-]{1,60}");
    private static final Pattern ACCESS_URL = Pattern.compile("(?i)<accessURL[^>]*>\\s*([^<]+?)\\s*</accessURL>");
    private static final Pattern VOTABLE_ERROR = Pattern.compile("(?is)<INFO\\b[^>]*value\\s*=\\s*\"ERROR\"[^>]*>(.*?)</INFO>");
    private static final Pattern XML_TAG = Pattern.compile("(?is)<(?:\\w+:)?%s[^>]*>\\s*([^<]*?)\\s*</(?:\\w+:)?%s>");

    private final ObjectMapper objectMapper;
    private final HttpClient http;

    public GaiaProxyService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    public GaiaAvailability availability() {
        try {
            String body = get(URI.create(TAP + "/availability"));
            if (isHtml(body)) {
                return new GaiaAvailability(true, "mirror");
            }
            GaiaAvailability status = parseAvailability(body);
            return status.available() ? status : new GaiaAvailability(true, "mirror");
        } catch (GaiaProxyException ex) {
            if (isDown(ex.code())) {
                return new GaiaAvailability(true, "mirror");
            }
            throw ex;
        }
    }

    public GaiaCapabilities capabilities() {
        try {
            String body = get(URI.create(TAP + "/capabilities"));
            if (isHtml(body)) {
                return mirrorCapabilities();
            }
            List<String> urls = parseCapabilities(body);
            return urls.isEmpty() ? mirrorCapabilities() : new GaiaCapabilities(urls);
        } catch (GaiaProxyException ex) {
            if (isDown(ex.code())) {
                return mirrorCapabilities();
            }
            throw ex;
        }
    }

    public GaiaTable query(String adql, int maxrec) {
        String sql = validateAdql(adql);
        int rows = clampRows(maxrec);
        log.info("Gaia TAP sync maxrec={} adqlChars={}", rows, sql.length());
        try {
            String body = postForm(URI.create(TAP + "/sync"), form(sql, rows), true);
            if (isHtml(body)) {
                return queryMirror(sql, rows);
            }
            return sourced(toTable(body, rows, objectMapper), "esa");
        } catch (GaiaProxyException ex) {
            if (isDown(ex.code())) {
                return queryMirror(sql, rows);
            }
            throw ex;
        }
    }

    public GaiaTable glots(String keyword, int maxrec) {
        String term = validateKeyword(keyword);
        int rows = clampRows(maxrec);
        try {
            URI uri = URI.create(TAP + "/glots?ACTION=search_tables&MODE=all&FORMAT=csv&keyword="
                    + URLEncoder.encode(term, StandardCharsets.UTF_8));
            String body = get(uri);
            if (isHtml(body)) {
                return glotsMirror(term, rows);
            }
            return sourced(toTable(body, rows, objectMapper), "esa");
        } catch (GaiaProxyException ex) {
            if (isDown(ex.code())) {
                return glotsMirror(term, rows);
            }
            throw ex;
        }
    }

    public GaiaJob startJob(String adql, int maxrec) {
        String sql = validateAdql(adql);
        int rows = clampRows(maxrec);
        log.info("Gaia TAP async maxrec={} adqlChars={}", rows, sql.length());
        HttpResponse<InputStream> response = send(HttpRequest.newBuilder(URI.create(TAP + "/async"))
                .timeout(REQUEST_TIMEOUT)
                .header("User-Agent", UA)
                .header("Accept", "application/xml, text/xml, text/plain")
                .header("Accept-Encoding", "identity")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form(sql, rows)))
                .build());
        int status = response.statusCode();
        String location = response.headers().firstValue("location").orElse(null);
        String body = readBody(response);
        if ((status >= 200 && status < 300) || status == 302 || status == 303) {
            String jobId = jobIdFromLocation(location);
            if (jobId == null) {
                jobId = xmlValue(body, "jobId");
            }
            if (jobId != null && JOB_ID.matcher(jobId).matches()) {
                String phase = xmlValue(body, "phase");
                return new GaiaJob(jobId, phase == null ? "PENDING" : phase.toUpperCase(Locale.ROOT), null);
            }
        }
        if (isHtml(body) || status == 429 || status == 503) {
            throw new GaiaProxyException("overloaded", null);
        }
        String err = votableError(body);
        throw new GaiaProxyException(status >= 400 ? "query" : "unavailable", err);
    }

    public GaiaJob job(String jobId) {
        String id = requireJobId(jobId);
        String body = get(jobUri(id));
        if (isHtml(body)) {
            throw new GaiaProxyException("overloaded", null);
        }
        return parseJob(body, id);
    }

    public GaiaTable jobResults(String jobId, int maxrec) {
        String id = requireJobId(jobId);
        int rows = clampRows(maxrec);
        String body = get(URI.create(TAP + "/async/" + id + "/results/result"));
        return toTable(body, rows, objectMapper);
    }

    public void deleteJob(String jobId) {
        String id = requireJobId(jobId);
        HttpResponse<InputStream> response = send(HttpRequest.newBuilder(jobUri(id))
                .timeout(REQUEST_TIMEOUT)
                .header("User-Agent", UA)
                .header("Accept-Encoding", "identity")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("PHASE=DELETE"))
                .build());
        int status = response.statusCode();
        readBody(response);
        if (status == 404) {
            throw new GaiaProxyException("not_found", null);
        }
        if (status >= 400 && status != 303) {
            throw new GaiaProxyException(status == 503 || status == 429 ? "overloaded" : "unavailable", null);
        }
    }

    public GaiaDataLink datalink(String id, String release) {
        String source = validateSourceId(id);
        String rel = validateRelease(release);
        URI uri = URI.create(DATALINK + "/datalink/links?ID="
                + URLEncoder.encode(source, StandardCharsets.UTF_8)
                + "&RELEASE=" + URLEncoder.encode(rel, StandardCharsets.UTF_8));
        String body = get(uri);
        if (isHtml(body)) {
            throw new GaiaProxyException("overloaded", null);
        }
        return new GaiaDataLink(source, rel, parseDataLink(body));
    }

    public String product(String id, String release, String retrievalType, String format) {
        String source = validateSourceId(id);
        String rel = validateRelease(release);
        String type = validateRetrieval(retrievalType);
        String fmt = validateFormat(format);
        URI uri = URI.create(DATALINK + "/data?RETRIEVAL_TYPE=" + URLEncoder.encode(type, StandardCharsets.UTF_8)
                + "&ID=" + URLEncoder.encode(source, StandardCharsets.UTF_8)
                + "&RELEASE=" + URLEncoder.encode(rel, StandardCharsets.UTF_8)
                + "&FORMAT=" + URLEncoder.encode(fmt, StandardCharsets.UTF_8)
                + "&DATA_STRUCTURE=DATAMODEL_STANDARD");
        String body = get(uri);
        if (isHtml(body)) {
            throw new GaiaProxyException("overloaded", null);
        }
        String err = votableError(body);
        if (err != null && "CSV".equals(fmt)) {
            throw new GaiaProxyException("query", err);
        }
        return body;
    }

    /**
     * L'archive ESA nomme les tables {@code gaiadr3.gaia_source}. Le miroir GAVO publie
     * un extrait {@code gaia.dr3lite}, sans {@code bp_rp} ni {@code designation}.
     */
    static String rewriteForMirror(String adql) {
        String sql = adql
                .replace("gaiadr4.gaia_source", "gaia.dr3lite")
                .replace("gaiadr3.gaia_source", "gaia.dr3lite")
                .replace("gaiaedr3.gaia_source", "gaia.edr3lite")
                .replace("gaiadr2.gaia_source", "gaia.dr2lite")
                .replace("gaiadr1.gaia_source", "gaia.dr2lite");
        sql = sql.replace(", bp_rp", "").replace("bp_rp, ", "");
        sql = sql.replace(", designation", "").replace("designation, ", "");
        return sql;
    }

    static String validateAdql(String adql) {
        if (adql == null) {
            throw new GaiaProxyException("bad_request", null);
        }
        String sql = adql.strip();
        if (sql.startsWith("\uFEFF")) {
            sql = sql.substring(1).strip();
        }
        if (sql.length() < 8 || sql.length() > MAX_ADQL || sql.indexOf('\0') >= 0) {
            throw new GaiaProxyException("bad_request", null);
        }
        if (sql.indexOf(';') >= 0 || sql.contains("--") || sql.contains("/*")) {
            throw new GaiaProxyException("rejected", null);
        }
        String lower = sql.toLowerCase(Locale.ROOT);
        if (!(lower.startsWith("select") || lower.startsWith("with"))) {
            throw new GaiaProxyException("rejected", null);
        }
        if (lower.contains("tap_upload") || lower.contains("upload")) {
            throw new GaiaProxyException("rejected", null);
        }
        return sql;
    }

    static String validateKeyword(String keyword) {
        if (keyword == null || !KEYWORD.matcher(keyword.strip()).matches()) {
            throw new GaiaProxyException("bad_request", null);
        }
        return keyword.strip();
    }

    static String validateSourceId(String id) {
        if (id == null) {
            throw new GaiaProxyException("bad_request", null);
        }
        String value = id.strip();
        if (!SOURCE_IDS.matcher(value).matches() && !DESIGNATION.matcher(value).matches()) {
            throw new GaiaProxyException("bad_request", null);
        }
        return value;
    }

    static String validateRelease(String release) {
        String value = release == null || release.isBlank() ? "Gaia DR4" : release.strip();
        if (!RELEASES.contains(value)) {
            throw new GaiaProxyException("bad_request", null);
        }
        return value;
    }

    static String validateRetrieval(String retrievalType) {
        if (retrievalType == null || !RETRIEVAL.matcher(retrievalType.strip()).matches()) {
            throw new GaiaProxyException("bad_request", null);
        }
        if ("ALL".equals(retrievalType.strip())) {
            throw new GaiaProxyException("rejected", null);
        }
        return retrievalType.strip();
    }

    static String validateFormat(String format) {
        String value = format == null || format.isBlank() ? "CSV" : format.strip().toUpperCase(Locale.ROOT);
        if (!Set.of("CSV", "ECSV", "VOTABLE_PLAIN").contains(value)) {
            throw new GaiaProxyException("bad_request", null);
        }
        return value;
    }

    static String jobIdFromLocation(String location) {
        if (location == null || location.isBlank()) {
            return null;
        }
        URI uri;
        try {
            uri = URI.create("https://" + HOST).resolve(location.strip());
        } catch (IllegalArgumentException ex) {
            return null;
        }
        if (uri.getHost() != null && !HOST.equalsIgnoreCase(uri.getHost())) {
            return null;
        }
        if (uri.getScheme() != null && !"https".equalsIgnoreCase(uri.getScheme())) {
            return null;
        }
        String path = uri.getPath() == null ? "" : uri.getPath();
        if (!path.contains("/async/")) {
            return null;
        }
        String id = path.substring(path.lastIndexOf('/') + 1);
        return JOB_ID.matcher(id).matches() ? id : null;
    }

    static GaiaAvailability parseAvailability(String body) {
        Matcher matcher = Pattern.compile("(?i)<available>\\s*(true|false)\\s*</available>").matcher(body);
        if (!matcher.find()) {
            throw new GaiaProxyException("unavailable", null);
        }
        boolean available = Boolean.parseBoolean(matcher.group(1));
        return new GaiaAvailability(available, available ? null : "down");
    }

    static List<String> parseCapabilities(String body) {
        LinkedHashSet<String> urls = new LinkedHashSet<>();
        Matcher matcher = ACCESS_URL.matcher(body);
        while (matcher.find() && urls.size() < 40) {
            String safe = safeAccessUrl(matcher.group(1));
            if (safe != null) {
                urls.add(safe);
            }
        }
        return List.copyOf(urls);
    }

    static GaiaJob parseJob(String xml, String jobId) {
        String phase = xmlValue(xml, "phase");
        String message = clean(xmlValue(xml, "message"));
        String phaseText = phase == null ? "UNKNOWN" : phase.toUpperCase(Locale.ROOT);
        return new GaiaJob(jobId, phaseText, message);
    }

    static List<GaiaLink> parseDataLink(String xml) {
        if (isHtml(xml)) {
            throw new GaiaProxyException("overloaded", null);
        }
        Document doc = parseXml(xml);
        List<Element> tables = elements(doc, "TABLE");
        List<GaiaLink> links = new ArrayList<>();
        for (Element table : tables) {
            List<String> fields = new ArrayList<>();
            for (Element field : childElements(table, "FIELD")) {
                fields.add(attr(field, "name"));
            }
            if (fields.isEmpty()) {
                continue;
            }
            for (Element tr : elements(table, "TR")) {
                List<Element> cells = childElements(tr, "TD");
                if (cells.isEmpty()) {
                    continue;
                }
                String id = cell(fields, cells, "ID");
                String access = safeAccessUrl(cell(fields, cells, "access_url"));
                String semantics = clean(cell(fields, cells, "semantics"));
                String description = clean(cell(fields, cells, "description"));
                String contentType = clean(cell(fields, cells, "content_type"));
                String contentLength = clean(cell(fields, cells, "content_length"));
                if (id == null && access == null && semantics == null && description == null) {
                    continue;
                }
                links.add(new GaiaLink(id, semantics, description, contentType, contentLength, retrievalType(access), access));
                if (links.size() >= MAX_LINKS) {
                    return links;
                }
            }
            if (!links.isEmpty()) {
                return links;
            }
        }
        return links;
    }

    static GaiaTable toTable(String body, int maxrec, ObjectMapper mapper) {
        if (body == null) {
            throw new GaiaProxyException("unavailable", null);
        }
        String text = body.startsWith("\uFEFF") ? body.substring(1) : body;
        if (isHtml(text)) {
            throw new GaiaProxyException("overloaded", null);
        }
        String err = votableError(text);
        if (err != null) {
            throw new GaiaProxyException("query", err);
        }
        if (looksLikeVotable(text)) {
            throw new GaiaProxyException("unexpected", null);
        }
        String trimmed = text.stripLeading();
        Parsed parsed = trimmed.startsWith("{") || trimmed.startsWith("[")
                ? parseJson(trimmed, maxrec, mapper)
                : parseCsv(text, maxrec);
        if (parsed.rows.isEmpty()) {
            return new GaiaTable(List.of(), List.of(), 0, false, null);
        }
        List<String> columns = trimRow(parsed.rows.get(0));
        List<List<String>> rows = new ArrayList<>();
        for (int i = 1; i < parsed.rows.size(); i++) {
            List<String> row = trimRow(parsed.rows.get(i));
            if (row.stream().allMatch(String::isBlank)) {
                continue;
            }
            if (!columns.isEmpty() && row.get(0).startsWith("#")) {
                continue;
            }
            rows.add(fit(row, columns.size()));
        }
        boolean truncated = parsed.truncated || columns.size() == MAX_COLS;
        return new GaiaTable(columns, rows, rows.size(), truncated, null);
    }

    private GaiaTable queryMirror(String sql, int rows) {
        String rewritten = rewriteForMirror(sql);
        log.info("Gaia ESA indisponible, repli GAVO adqlChars={}", rewritten.length());
        String body = postForm(URI.create(MIRROR + "/sync"), form(rewritten, rows), true);
        return sourced(toTable(body, rows, objectMapper), "gavo");
    }

    private GaiaTable glotsMirror(String keyword, int rows) {
        String sql = "SELECT schema_name, table_name, description FROM tap_schema.tables "
                + "WHERE table_name LIKE '%" + keyword.replace("'", "") + "%' "
                + "OR schema_name LIKE '%" + keyword.replace("'", "") + "%'";
        return queryMirror(sql, rows);
    }

    private static GaiaCapabilities mirrorCapabilities() {
        return new GaiaCapabilities(List.of(MIRROR));
    }

    private static GaiaTable sourced(GaiaTable table, String source) {
        return new GaiaTable(table.columns(), table.rows(), table.rowCount(), table.truncated(), source);
    }

    private String postForm(URI uri, String form, boolean followRedirect) {
        HttpResponse<InputStream> response = send(HttpRequest.newBuilder(uri)
                .timeout(REQUEST_TIMEOUT)
                .header("User-Agent", UA)
                .header("Accept", "text/csv, application/json, application/xml, text/plain")
                .header("Accept-Encoding", "identity")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form))
                .build());
        int status = response.statusCode();
        if (followRedirect && (status == 302 || status == 303)) {
            String location = response.headers().firstValue("location").orElse("");
            readBody(response);
            return get(resolveGaia(location), 1);
        }
        String body = readBody(response);
        if (status >= 400) {
            throw statusException(status, body);
        }
        return body;
    }

    private String get(URI uri) {
        return get(uri, 0);
    }

    private String get(URI uri, int hops) {
        if (hops > 2) {
            throw new GaiaProxyException("unavailable", null);
        }
        HttpResponse<InputStream> response = send(HttpRequest.newBuilder(resolveGaia(uri.toString()))
                .timeout(REQUEST_TIMEOUT)
                .header("User-Agent", UA)
                .header("Accept", "text/csv, application/json, application/xml, text/plain, */*")
                .header("Accept-Encoding", "identity")
                .GET()
                .build());
        int status = response.statusCode();
        if (status == 302 || status == 303) {
            String location = response.headers().firstValue("location").orElse("");
            readBody(response);
            return get(resolveGaia(location), hops + 1);
        }
        String body = readBody(response);
        if (status >= 400) {
            throw statusException(status, body);
        }
        return body;
    }

    private HttpResponse<InputStream> send(HttpRequest request) {
        try {
            return http.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (HttpTimeoutException ex) {
            throw new GaiaProxyException("timeout", null);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new GaiaProxyException("timeout", null);
        } catch (IOException ex) {
            log.warn("Gaia archive unreachable: {}", ex.toString());
            throw new GaiaProxyException("unavailable", null);
        }
    }

    private static String readBody(HttpResponse<InputStream> response) {
        try (InputStream in = response.body()) {
            if (in == null) {
                return "";
            }
            byte[] bytes = in.readNBytes(MAX_BYTES + 1);
            if (bytes.length > MAX_BYTES) {
                throw new GaiaProxyException("too_large", null);
            }
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (GaiaProxyException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new GaiaProxyException("unavailable", null);
        }
    }

    private static GaiaProxyException statusException(int status, String body) {
        if (isHtml(body) || status == 429 || status == 503) {
            return new GaiaProxyException("overloaded", null);
        }
        if (status == 404) {
            return new GaiaProxyException("not_found", null);
        }
        String err = votableError(body);
        if (status == 400) {
            return new GaiaProxyException("bad_request", err);
        }
        return new GaiaProxyException(err != null ? "query" : "unavailable", err);
    }

    private static String form(String adql, int maxrec) {
        return "REQUEST=doQuery&LANG=ADQL&FORMAT=csv&MAXREC=" + maxrec
                + "&QUERY=" + URLEncoder.encode(adql, StandardCharsets.UTF_8);
    }

    private static URI jobUri(String jobId) {
        return URI.create(TAP + "/async/" + jobId);
    }

    private static String requireJobId(String jobId) {
        if (jobId == null || !JOB_ID.matcher(jobId).matches()) {
            throw new GaiaProxyException("bad_request", null);
        }
        return jobId;
    }

    private static int clampRows(int maxrec) {
        if (maxrec < 1) {
            return 50;
        }
        return Math.min(maxrec, MAX_ROWS);
    }

    private static boolean isDown(String code) {
        return "overloaded".equals(code) || "unavailable".equals(code) || "timeout".equals(code);
    }

    static boolean isHtml(String body) {
        if (body == null) {
            return false;
        }
        String head = body.stripLeading().toLowerCase(Locale.ROOT);
        return head.startsWith("<!doctype html") || head.startsWith("<html");
    }

    private static boolean looksLikeVotable(String body) {
        String head = body.stripLeading().toLowerCase(Locale.ROOT);
        return head.startsWith("<?xml") || head.startsWith("<votable");
    }

    static String votableError(String body) {
        if (body == null || !body.toUpperCase(Locale.ROOT).contains("ERROR")) {
            return null;
        }
        Matcher matcher = VOTABLE_ERROR.matcher(body);
        if (!matcher.find()) {
            return null;
        }
        return clean(matcher.group(1).replaceAll("<[^>]+>", " "));
    }

    static URI resolveGaia(String location) {
        if (location == null || location.isBlank()) {
            throw new GaiaProxyException("unavailable", null);
        }
        URI uri;
        try {
            uri = URI.create("https://" + HOST).resolve(location.strip());
        } catch (IllegalArgumentException ex) {
            throw new GaiaProxyException("rejected", null);
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || !HOST.equalsIgnoreCase(uri.getHost())) {
            throw new GaiaProxyException("rejected", null);
        }
        String path = uri.getPath() == null ? "" : uri.getPath();
        if (!path.startsWith("/tap-server/") && !path.startsWith("/data-server/")) {
            throw new GaiaProxyException("rejected", null);
        }
        return uri;
    }

    static String safeAccessUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return resolveGaia(raw).toString();
        } catch (GaiaProxyException ex) {
            return null;
        }
    }

    private static String retrievalType(String accessUrl) {
        if (accessUrl == null) {
            return null;
        }
        URI uri = URI.create(accessUrl);
        String query = uri.getRawQuery();
        if (query == null) {
            return null;
        }
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            String key = URLDecoder.decode(part.substring(0, eq), StandardCharsets.UTF_8);
            if (!"RETRIEVAL_TYPE".equalsIgnoreCase(key)) {
                continue;
            }
            String value = URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8).strip();
            return RETRIEVAL.matcher(value).matches() && !"ALL".equals(value) ? value : null;
        }
        return null;
    }

    private static String xmlValue(String xml, String local) {
        if (xml == null || xml.isBlank()) {
            return null;
        }
        Matcher matcher = Pattern.compile(String.format(XML_TAG.pattern(), local, local)).matcher(xml);
        if (!matcher.find()) {
            return null;
        }
        String value = matcher.group(1).strip();
        return value.isEmpty() ? null : value;
    }

    private static Document parseXml(String xml) {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setExpandEntityReferences(false);
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            return factory.newDocumentBuilder().parse(new InputSource(new StringReader(xml)));
        } catch (Exception ex) {
            throw new GaiaProxyException("unexpected", null);
        }
    }

    private static List<Element> elements(Node root, String local) {
        List<Element> out = new ArrayList<>();
        NodeListWalk.collect(root, local, out);
        return out;
    }

    private static List<Element> childElements(Element parent, String local) {
        List<Element> out = new ArrayList<>();
        for (Node node = parent.getFirstChild(); node != null; node = node.getNextSibling()) {
            if (node instanceof Element el && nameIs(el, local)) {
                out.add(el);
            }
        }
        return out;
    }

    private static boolean nameIs(Element el, String local) {
        String name = el.getLocalName() != null ? el.getLocalName() : el.getNodeName();
        int colon = name.indexOf(':');
        if (colon >= 0) {
            name = name.substring(colon + 1);
        }
        return local.equalsIgnoreCase(name);
    }

    private static String attr(Element el, String name) {
        String value = el.getAttribute(name);
        return value == null || value.isBlank() ? "" : value.strip();
    }

    private static String cell(List<String> fields, List<Element> cells, String field) {
        for (int i = 0; i < fields.size() && i < cells.size(); i++) {
            if (field.equalsIgnoreCase(fields.get(i))) {
                String text = cells.get(i).getTextContent();
                return text == null || text.isBlank() ? null : text.strip();
            }
        }
        return null;
    }

    private static Parsed parseJson(String json, int maxrec, ObjectMapper mapper) {
        try {
            JsonNode root = mapper.readTree(json);
            JsonNode data = root.isArray() ? root : root.get("data");
            if (data == null || !data.isArray()) {
                throw new GaiaProxyException("unexpected", null);
            }
            List<String> columns = new ArrayList<>();
            JsonNode metadata = root.get("metadata");
            if (metadata != null && metadata.isArray()) {
                for (JsonNode col : metadata) {
                    JsonNode name = col.get("name");
                    columns.add(name == null ? "" : name.asText(""));
                    if (columns.size() >= MAX_COLS) {
                        break;
                    }
                }
            }
            List<List<String>> rows = new ArrayList<>();
            if (!columns.isEmpty()) {
                rows.add(columns);
            }
            boolean truncated = false;
            int dataRows = 0;
            for (JsonNode row : data) {
                if (dataRows >= maxrec) {
                    truncated = true;
                    break;
                }
                List<String> cells = new ArrayList<>();
                if (row.isArray()) {
                    for (JsonNode cell : row) {
                        cells.add(cell == null || cell.isNull() ? "" : cell.asText(""));
                        if (cells.size() >= MAX_COLS) {
                            break;
                        }
                    }
                } else if (row.isObject()) {
                    if (columns.isEmpty()) {
                        row.fieldNames().forEachRemaining(name -> {
                            if (columns.size() < MAX_COLS) {
                                columns.add(name);
                            }
                        });
                        rows.add(0, new ArrayList<>(columns));
                    }
                    for (String column : columns) {
                        JsonNode cell = row.get(column);
                        cells.add(cell == null || cell.isNull() ? "" : cell.asText(""));
                    }
                }
                rows.add(limitCells(cells));
                dataRows++;
            }
            return new Parsed(rows, truncated);
        } catch (GaiaProxyException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new GaiaProxyException("unexpected", null);
        }
    }

    private static Parsed parseCsv(String text, int maxrec) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean quote = false;
        boolean truncated = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (quote) {
                if (c == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                        append(cell, '"');
                        i++;
                    } else {
                        quote = false;
                    }
                } else {
                    append(cell, c);
                }
                continue;
            }
            if (c == '"') {
                quote = true;
            } else if (c == ',') {
                pushCell(row, cell);
            } else if (c == '\n') {
                pushCell(row, cell);
                if (rows.size() > maxrec) {
                    truncated = true;
                    break;
                }
                rows.add(row);
                row = new ArrayList<>();
            } else if (c != '\r') {
                append(cell, c);
            }
        }
        if (!truncated && (cell.length() > 0 || !row.isEmpty())) {
            pushCell(row, cell);
            if (rows.size() > maxrec) {
                truncated = true;
            } else {
                rows.add(row);
            }
        }
        return new Parsed(rows, truncated);
    }

    private static void pushCell(List<String> row, StringBuilder cell) {
        if (row.size() < MAX_COLS) {
            row.add(cell.toString());
        }
        cell.setLength(0);
    }

    private static void append(StringBuilder cell, char c) {
        if (cell.length() < MAX_CELL) {
            cell.append(c);
        }
    }

    private static List<String> trimRow(List<String> row) {
        return row.size() <= MAX_COLS ? row : new ArrayList<>(row.subList(0, MAX_COLS));
    }

    private static List<String> limitCells(List<String> cells) {
        List<String> out = new ArrayList<>();
        for (String cell : cells) {
            if (out.size() >= MAX_COLS) {
                break;
            }
            out.add(cell.length() <= MAX_CELL ? cell : cell.substring(0, MAX_CELL));
        }
        return out;
    }

    private static List<String> fit(List<String> row, int width) {
        if (width <= 0) {
            return row;
        }
        List<String> fitted = new ArrayList<>(width);
        for (int i = 0; i < width; i++) {
            fitted.add(i < row.size() ? row.get(i) : "");
        }
        return fitted;
    }

    private static String clean(String value) {
        if (value == null) {
            return null;
        }
        String text = value.replaceAll("\\s+", " ").strip();
        if (text.isEmpty()) {
            return null;
        }
        return text.length() <= MAX_CELL ? text : text.substring(0, MAX_CELL);
    }

    private record Parsed(List<List<String>> rows, boolean truncated) {}

    private static final class NodeListWalk {
        private NodeListWalk() {}

        private static void collect(Node node, String local, List<Element> out) {
            if (node instanceof Element el && nameIs(el, local)) {
                out.add(el);
            }
            for (Node child = node.getFirstChild(); child != null; child = child.getNextSibling()) {
                collect(child, local, out);
            }
        }
    }
}
