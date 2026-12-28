package com.pat.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.InetAddress;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Service to lookup IP geolocation information
 */
@Service
public class IpGeolocationService {

    private static final Logger log = LoggerFactory.getLogger(IpGeolocationService.class);
    
    private final RestTemplate restTemplate;
    private final GeocodeService geocodeService;
    
    // Cache to avoid repeated lookups for the same IP / coordinates
    // Using CacheEntry to store value with timestamp
    private final Map<String, CacheEntry> locationCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry> domainCache = new ConcurrentHashMap<>();
    private final Map<String, CoordinatesCacheEntry> coordinatesCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry> reverseGeocodeCache = new ConcurrentHashMap<>();
    /** Cache ISO 3166-1 alpha-2 (ip-api {@code countryCode}) par IP publique. */
    private final Map<String, CacheEntry> isoCountryCache = new ConcurrentHashMap<>();
    /** Structured public lookup (country, ISP, coordinates…) keyed by IP. */
    private final Map<String, DetailsCacheEntry> detailsCache = new ConcurrentHashMap<>();
    
    // Maximum cache size to prevent memory leak
    @Value("${app.ip.geolocation.cache.max-size:5000}")
    private int maxCacheSize;
    
    // Cache TTL in milliseconds (default: 24 hours)
    @Value("${app.ip.geolocation.cache.ttl-hours:24}")
    private long cacheTtlHours;
    
    private static class CacheEntry {
        final String value;
        final long timestamp;
        
        CacheEntry(String value) {
            this.value = value;
            this.timestamp = System.currentTimeMillis();
        }
        
        boolean isExpired(long ttlMillis) {
            return (System.currentTimeMillis() - timestamp) > ttlMillis;
        }
    }
    
    private static class DetailsCacheEntry {
        final Map<String, Object> value;
        final long timestamp;

        DetailsCacheEntry(Map<String, Object> value) {
            this.value = value;
            this.timestamp = System.currentTimeMillis();
        }

        boolean isExpired(long ttlMillis) {
            return (System.currentTimeMillis() - timestamp) > ttlMillis;
        }
    }

    private static class CoordinatesCacheEntry {
        final Double latitude;
        final Double longitude;
        final long timestamp;
        
        CoordinatesCacheEntry(Double latitude, Double longitude) {
            this.latitude = latitude;
            this.longitude = longitude;
            this.timestamp = System.currentTimeMillis();
        }
        
        boolean isExpired(long ttlMillis) {
            return (System.currentTimeMillis() - timestamp) > ttlMillis;
        }
    }
    
    // Private/local IP addresses that don't need lookup
    private static final String[] PRIVATE_IP_PATTERNS = {
        "127.", "localhost", "192.168.", "10.", "172.16.", "172.17.", 
        "172.18.", "172.19.", "172.20.", "172.21.", "172.22.", "172.23.",
        "172.24.", "172.25.", "172.26.", "172.27.", "172.28.", "172.29.",
        "172.30.", "172.31.", "unknown"
    };

    public IpGeolocationService(RestTemplate restTemplate, GeocodeService geocodeService) {
        this.restTemplate = restTemplate;
        this.geocodeService = geocodeService;
    }

    /**
     * True si l’IP ne doit pas être interrogée auprès d’ip-api (loopback, RFC1918, etc.).
     */
    private boolean isPrivateOrLocalIp(String ip) {
        if (ip == null || ip.isEmpty()) {
            return true;
        }
        String normalized = ip.trim().toLowerCase();
        if ("::1".equals(normalized) || "0:0:0:0:0:0:0:1".equals(normalized)) {
            return true;
        }
        for (String pattern : PRIVATE_IP_PATTERNS) {
            if (normalized.startsWith(pattern)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Code pays ISO alpha-2 pour une IP publique (ip-api.com). Null si IP privée / lookup impossible.
     */
    public String getIsoCountryCodeForIp(String rawIp) {
        if (rawIp == null || rawIp.isBlank()) {
            return null;
        }
        String ip = rawIp.trim();
        if (ip.startsWith("[") && ip.contains("]")) {
            ip = ip.substring(1, ip.indexOf(']')).trim();
        }
        int zone = ip.indexOf('%');
        if (zone > 0) {
            ip = ip.substring(0, zone).trim();
        }
        if (isPrivateOrLocalIp(ip)) {
            return null;
        }

        CacheEntry cached = isoCountryCache.get(ip);
        if (cached != null) {
            long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
            if (!cached.isExpired(ttlMillis)) {
                return cached.value;
            }
            isoCountryCache.remove(ip);
        }
        enforceCacheSizeLimit(isoCountryCache);

        try {
            java.net.URI uri = UriComponentsBuilder.fromUriString("http://ip-api.com/json/")
                    .pathSegment(ip)
                    .queryParam("fields", "status,message,countryCode")
                    .encode()
                    .build()
                    .toUri();

            @SuppressWarnings("unchecked")
            Map<String, Object> response = restTemplate.getForObject(uri, Map.class);

            if (response != null && "success".equals(response.get("status"))) {
                Object ccObj = response.get("countryCode");
                if (ccObj instanceof String) {
                    String cc = ((String) ccObj).trim().toUpperCase();
                    if (cc.length() == 2 && cc.chars().allMatch(Character::isLetter)) {
                        isoCountryCache.put(ip, new CacheEntry(cc));
                        log.debug("IP {} countryCode: {}", ip, cc);
                        return cc;
                    }
                }
            } else if (response != null) {
                log.debug("IP country lookup non-success for {}: {}", ip, response.get("message"));
            }
        } catch (Exception e) {
            log.warn("Error looking up country code for {}: {}", ip, e.getMessage());
        }

        return null;
    }

    /**
     * Get location information for an IP address
     * @param ipAddress IP address to lookup
     * @return Location string (e.g., "Paris, France" or "United States") or null if lookup fails
     */
    public String getLocationInfo(String ipAddress) {
        if (ipAddress == null || ipAddress.trim().isEmpty()) {
            return "Unknown IP";
        }

        // Check if it's a private/local IP
        for (String pattern : PRIVATE_IP_PATTERNS) {
            if (ipAddress.startsWith(pattern)) {
                return "Local/Private IP";
            }
        }

        // Check cache first
        CacheEntry cached = locationCache.get(ipAddress);
        if (cached != null) {
            long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
            if (!cached.isExpired(ttlMillis)) {
                return cached.value;
            } else {
                // Remove expired entry
                locationCache.remove(ipAddress);
            }
        }
        
        // Enforce cache size limit
        enforceCacheSizeLimit(locationCache);

        try {
            // Use ip-api.com free service (no API key required for basic usage)
            // Format: http://ip-api.com/json/{ip}?fields=status,message,country,regionName,city,isp,lat,lon
            String url = "http://ip-api.com/json/" + ipAddress + "?fields=status,message,country,regionName,city,isp,org,lat,lon";
            
            @SuppressWarnings("unchecked")
            Map<String, Object> response = restTemplate.getForObject(url, Map.class);
            
            if (response != null) {
                String status = (String) response.get("status");
                
                if ("success".equals(status)) {
                    String country = (String) response.get("country");
                    String region = (String) response.get("regionName");
                    String city = (String) response.get("city");
                    String isp = (String) response.get("isp");
                    String org = (String) response.get("org");
                    
                    StringBuilder location = new StringBuilder();
                    
                    if (city != null && !city.isEmpty()) {
                        location.append(city);
                    }
                    if (region != null && !region.isEmpty()) {
                        if (location.length() > 0) location.append(", ");
                        location.append(region);
                    }
                    if (country != null && !country.isEmpty()) {
                        if (location.length() > 0) location.append(", ");
                        location.append(country);
                    }
                    
                    // Add ISP/Organization info in parentheses if available
                    String ispOrOrg = isp != null && !isp.isEmpty() ? isp : (org != null && !org.isEmpty() ? org : null);
                    if (ispOrOrg != null) {
                        if (location.length() > 0) {
                            location.append(" (").append(ispOrOrg).append(")");
                        } else {
                            location.append(ispOrOrg);
                        }
                    }
                    
                    String locationStr = location.length() > 0 ? location.toString() : "Unknown Location";
                    
                    // Cache the result
                    locationCache.put(ipAddress, new CacheEntry(locationStr));
                    
                    log.debug("IP {} location: {}", ipAddress, locationStr);
                    return locationStr;
                } else {
                    String message = (String) response.get("message");
                    log.error("IP geolocation lookup failed for {}: {}", ipAddress, message);
                    String errorMsg = "Lookup failed: " + (message != null ? message : "Unknown error");
                    locationCache.put(ipAddress, new CacheEntry(errorMsg));
                    return errorMsg;
                }
            }
        } catch (Exception e) {
            log.warn("Error looking up IP geolocation for {}: {}", ipAddress, e.getMessage());
            // Don't cache errors - might be temporary network issues
        }
        
        return "Location lookup failed";
    }

    /**
     * Get domain name (reverse DNS lookup) for an IP address
     * @param ipAddress IP address to lookup
     * @return Domain name or null if lookup fails or is not available
     */
    public String getDomainName(String ipAddress) {
        if (ipAddress == null || ipAddress.trim().isEmpty()) {
            return null;
        }

        // Check if it's a private/local IP
        for (String pattern : PRIVATE_IP_PATTERNS) {
            if (ipAddress.startsWith(pattern)) {
                return null; // No domain name for private IPs
            }
        }

        // Check cache first
        CacheEntry cached = domainCache.get(ipAddress);
        if (cached != null) {
            long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
            if (!cached.isExpired(ttlMillis)) {
                return "N/A".equals(cached.value) ? null : cached.value;
            } else {
                // Remove expired entry
                domainCache.remove(ipAddress);
            }
        }
        
        // Enforce cache size limit
        enforceCacheSizeLimit(domainCache);

        try {
            InetAddress inetAddress = InetAddress.getByName(ipAddress);
            String hostName = inetAddress.getCanonicalHostName();
            
            // If the hostname is the same as the IP, reverse DNS lookup failed
            if (hostName != null && !hostName.equals(ipAddress)) {
                domainCache.put(ipAddress, new CacheEntry(hostName));
                log.debug("IP {} domain: {}", ipAddress, hostName);
                return hostName;
            } else {
                // No reverse DNS record found
                domainCache.put(ipAddress, new CacheEntry("N/A"));
                return null;
            }
        } catch (Exception e) {
            log.debug("Reverse DNS lookup failed for IP {}: {}", ipAddress, e.getMessage());
            // Cache the failure to avoid repeated attempts
            domainCache.put(ipAddress, new CacheEntry("N/A"));
            return null;
        }
    }

    /**
     * Get coordinates (latitude, longitude) for an IP address
     * @param ipAddress IP address to lookup
     * @return CoordinatesInfo object containing latitude and longitude, or null if lookup fails
     */
    public CoordinatesInfo getCoordinates(String ipAddress) {
        if (ipAddress == null || ipAddress.trim().isEmpty()) {
            return null;
        }

        // Private / loopback: ip-api would refuse the address. Query without IP so
        // ip-api uses this server's public egress address (typical for localhost dev).
        if (isPrivateOrLocalIp(ipAddress)) {
            ipAddress = "";
        }

        // Check cache first
        String cacheKey = (ipAddress == null || ipAddress.isBlank()) ? "__egress__" : ipAddress.trim();
        CoordinatesCacheEntry cached = coordinatesCache.get(cacheKey);
        if (cached != null) {
            long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
            if (!cached.isExpired(ttlMillis)) {
                return new CoordinatesInfo(cached.latitude, cached.longitude);
            } else {
                // Remove expired entry
                coordinatesCache.remove(cacheKey);
            }
        }
        
        // Enforce cache size limit
        enforceCoordinatesCacheSizeLimit();

        try {
            String lookupKey = (ipAddress == null || ipAddress.isBlank()) ? "__egress__" : ipAddress.trim();
            String url = lookupKey.equals("__egress__")
                    ? "http://ip-api.com/json/?fields=status,message,lat,lon"
                    : "http://ip-api.com/json/" + lookupKey + "?fields=status,message,lat,lon";
            
            @SuppressWarnings("unchecked")
            Map<String, Object> response = restTemplate.getForObject(url, Map.class);
            
            if (response != null) {
                String status = (String) response.get("status");
                
                if ("success".equals(status)) {
                    Object latObj = response.get("lat");
                    Object lonObj = response.get("lon");
                    
                    if (latObj instanceof Number && lonObj instanceof Number) {
                        Double latitude = ((Number) latObj).doubleValue();
                        Double longitude = ((Number) lonObj).doubleValue();
                        
                        // Cache the result
                        coordinatesCache.put(lookupKey, new CoordinatesCacheEntry(latitude, longitude));
                        
                        log.debug("IP {} coordinates: lat={}, lon={}", lookupKey, latitude, longitude);
                        return new CoordinatesInfo(latitude, longitude);
                    }
                } else {
                    String message = (String) response.get("message");
                    log.warn("IP coordinates lookup failed for {}: {}", ipAddress, message);
                }
            }
        } catch (Exception e) {
            log.warn("Error looking up IP coordinates for {}: {}", ipAddress, e.getMessage());
            // Don't cache errors - might be temporary network issues
        }
        
        return null;
    }

    /**
     * Structured lookup for a public IP: country, region, city, ISP, organisation, AS, coordinates.
     * Returns null for a private address or when the lookup fails. One HTTP call, then cached.
     */
    public Map<String, Object> lookupPublicDetails(String ipAddress) {
        if (ipAddress == null || ipAddress.isBlank() || isPrivateOrLocalIp(ipAddress.trim())) {
            return null;
        }
        String ip = ipAddress.trim();
        DetailsCacheEntry cached = detailsCache.get(ip);
        long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
        if (cached != null) {
            if (!cached.isExpired(ttlMillis)) {
                return cached.value;
            }
            detailsCache.remove(ip);
        }
        if (detailsCache.size() >= maxCacheSize) {
            String firstKey = detailsCache.keySet().iterator().next();
            detailsCache.remove(firstKey);
        }
        try {
            java.net.URI uri = UriComponentsBuilder.fromUriString("http://ip-api.com/json/")
                    .pathSegment(ip)
                    .queryParam("fields", "status,message,country,countryCode,regionName,city,zip,lat,lon,timezone,isp,org,as,reverse,query")
                    .encode()
                    .build()
                    .toUri();
            @SuppressWarnings("unchecked")
            Map<String, Object> response = restTemplate.getForObject(uri, Map.class);
            if (response == null || !"success".equals(response.get("status"))) {
                return null;
            }
            Map<String, Object> details = new java.util.LinkedHashMap<>();
            copyDetail(details, response, "country");
            copyDetail(details, response, "countryCode");
            copyDetail(details, response, "regionName");
            copyDetail(details, response, "city");
            copyDetail(details, response, "zip");
            copyDetail(details, response, "lat");
            copyDetail(details, response, "lon");
            copyDetail(details, response, "timezone");
            copyDetail(details, response, "isp");
            copyDetail(details, response, "org");
            copyDetail(details, response, "as");
            copyDetail(details, response, "reverse");
            detailsCache.put(ip, new DetailsCacheEntry(details));
            return details;
        } catch (Exception e) {
            log.warn("Error looking up IP details for {}: {}", ip, e.getMessage());
            return null;
        }
    }

    private static void copyDetail(Map<String, Object> target, Map<String, Object> source, String key) {
        Object value = source.get(key);
        if (value == null) {
            return;
        }
        if (value instanceof String s && s.isBlank()) {
            return;
        }
        target.put(key, value);
    }

    /**
     * Get complete IP information including location and domain name
     * @param ipAddress IP address to lookup
     * @return IPInfo object containing location and domain name
     */
    public IPInfo getCompleteIpInfo(String ipAddress) {
        String location = getLocationInfo(ipAddress);
        String domain = getDomainName(ipAddress);
        return new IPInfo(ipAddress, location, domain);
    }
    
    /**
     * Get complete IP information including location, domain name, and coordinates
     * @param ipAddress IP address to lookup
     * @return ExtendedIPInfo object containing location, domain name, and coordinates
     */
    public ExtendedIPInfo getCompleteIpInfoWithCoordinates(String ipAddress) {
        String location = getLocationInfo(ipAddress);
        String domain = getDomainName(ipAddress);
        CoordinatesInfo coordinates = getCoordinates(ipAddress);
        return new ExtendedIPInfo(ipAddress, location, domain, 
            coordinates != null ? coordinates.getLatitude() : null,
            coordinates != null ? coordinates.getLongitude() : null);
    }

    /**
     * Clear all caches (useful for testing or if needed)
     */
    public void clearCache() {
        locationCache.clear();
        domainCache.clear();
        coordinatesCache.clear();
        reverseGeocodeCache.clear();
        isoCountryCache.clear();
        detailsCache.clear();
    }

    public int cacheEntryCount() {
        return locationCache.size()
                + domainCache.size()
                + coordinatesCache.size()
                + reverseGeocodeCache.size()
                + isoCountryCache.size()
                + detailsCache.size();
    }
    
    /**
     * Enforce cache size limit by removing oldest entries
     */
    private void enforceCacheSizeLimit(Map<String, CacheEntry> cache) {
        if (cache.size() >= maxCacheSize) {
            // Remove oldest entries (simple approach: remove first entry found)
            // In practice, with TTL, entries expire naturally
            String firstKey = cache.keySet().iterator().next();
            cache.remove(firstKey);
            log.debug("Cache size limit reached, removed entry: {}", firstKey);
        }
    }
    
    /**
     * Enforce coordinates cache size limit by removing oldest entries
     */
    private void enforceCoordinatesCacheSizeLimit() {
        if (coordinatesCache.size() >= maxCacheSize) {
            String firstKey = coordinatesCache.keySet().iterator().next();
            coordinatesCache.remove(firstKey);
            log.debug("Coordinates cache size limit reached, removed entry: {}", firstKey);
        }
    }
    
    /**
     * Cleanup expired entries from caches
     */
    public void cleanupExpiredEntries() {
        long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
        locationCache.entrySet().removeIf(entry -> entry.getValue().isExpired(ttlMillis));
        domainCache.entrySet().removeIf(entry -> entry.getValue().isExpired(ttlMillis));
        coordinatesCache.entrySet().removeIf(entry -> entry.getValue().isExpired(ttlMillis));
        reverseGeocodeCache.entrySet().removeIf(entry -> entry.getValue().isExpired(ttlMillis));
        detailsCache.entrySet().removeIf(entry -> entry.getValue().isExpired(ttlMillis));
    }

    /**
     * Data class to hold coordinates information
     */
    public static class CoordinatesInfo {
        private final Double latitude;
        private final Double longitude;

        public CoordinatesInfo(Double latitude, Double longitude) {
            this.latitude = latitude;
            this.longitude = longitude;
        }

        public Double getLatitude() {
            return latitude;
        }

        public Double getLongitude() {
            return longitude;
        }
    }

    /**
     * Reverse geocode GPS coordinates to a human readable address.
     * Delegates to {@link GeocodeService} so requests use a valid User-Agent and rate limiting
     * per <a href="https://operations.osmfoundation.org/policies/nominatim/">OSMF Nominatim policy</a>.
     * Raw {@code RestTemplate.getForObject} to nominatim.openstreetmap.org without headers gets 403 Forbidden.
     */
    public String getAddressFromCoordinates(Double latitude, Double longitude) {
        if (latitude == null || longitude == null) {
            return null;
        }

        String key = String.format(java.util.Locale.ENGLISH, "%.6f,%.6f", latitude, longitude);

        // Check cache first
        CacheEntry cached = reverseGeocodeCache.get(key);
        if (cached != null) {
            long ttlMillis = cacheTtlHours * 60 * 60 * 1000;
            if (!cached.isExpired(ttlMillis)) {
                return cached.value;
            } else {
                reverseGeocodeCache.remove(key);
            }
        }

        // Enforce cache size limit
        enforceCacheSizeLimit(reverseGeocodeCache);

        try {
            Map<String, Object> response = geocodeService.reverse(latitude, longitude);
            if (response == null) {
                return null;
            }
            Object displayNameObj = response.get("display_name");
            if (!(displayNameObj instanceof String)) {
                displayNameObj = response.get("displayName");
            }
            if (displayNameObj instanceof String) {
                String displayName = ((String) displayNameObj).trim();
                if (!displayName.isEmpty()) {
                    reverseGeocodeCache.put(key, new CacheEntry(displayName));
                    log.debug("Reverse geocode for {} -> {}", key, displayName);
                    return displayName;
                }
            }
        } catch (Exception e) {
            log.warn("Error during reverse geocoding for {}: {}", key, e.getMessage());
            // Do not cache errors (could be temporary)
        }

        return null;
    }

    /**
     * Data class to hold complete IP information
     */
    public static class IPInfo {
        private final String ipAddress;
        private final String location;
        private final String domainName;

        public IPInfo(String ipAddress, String location, String domainName) {
            this.ipAddress = ipAddress;
            this.location = location;
            this.domainName = domainName;
        }

        public String getIpAddress() {
            return ipAddress;
        }

        public String getLocation() {
            return location;
        }

        public String getDomainName() {
            return domainName;
        }
    }
    
    /**
     * Data class to hold complete IP information including coordinates
     */
    public static class ExtendedIPInfo {
        private final String ipAddress;
        private final String location;
        private final String domainName;
        private final Double latitude;
        private final Double longitude;

        public ExtendedIPInfo(String ipAddress, String location, String domainName, Double latitude, Double longitude) {
            this.ipAddress = ipAddress;
            this.location = location;
            this.domainName = domainName;
            this.latitude = latitude;
            this.longitude = longitude;
        }

        public String getIpAddress() {
            return ipAddress;
        }

        public String getLocation() {
            return location;
        }

        public String getDomainName() {
            return domainName;
        }

        public Double getLatitude() {
            return latitude;
        }

        public Double getLongitude() {
            return longitude;
        }
    }
}
