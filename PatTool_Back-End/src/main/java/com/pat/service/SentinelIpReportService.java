package com.pat.service;

import com.pat.dto.SentinelCaptureResult;
import com.pat.dto.SentinelFlowDto;
import com.pat.dto.SentinelLogonDto;
import com.pat.dto.SentinelPrefsDto;
import com.pat.repo.NetworkDeviceMappingRepository;
import com.pat.repo.domain.NetworkDeviceMapping;
import com.pat.repo.domain.NetworkSentinelFinding;
import com.pat.repo.domain.NetworkSentinelSweep;
import com.pat.service.NetworkSentinelHostProbeService.HostNetworkContext;
import com.pat.service.SentinelIpUtil.Cidr;
import org.springframework.stereotype.Service;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Everything the sentinel can say about one IP: scope, reverse DNS, public geolocation,
 * LAN inventory, and the flows, findings, logons and capture rows that mention it.
 */
@Service
public class SentinelIpReportService {

    private static final int LIST_CAP = 40;

    private final NetworkSentinelHostProbeService probe;
    private final NetworkSentinelService sentinelService;
    private final NetworkSentinelPrefsService prefsService;
    private final IpGeolocationService ipGeolocationService;
    private final NetworkDeviceMappingRepository deviceMappingRepository;
    private final ExecutorService reverseDnsPool = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "sentinel-rdns");
        t.setDaemon(true);
        return t;
    });

    public SentinelIpReportService(NetworkSentinelHostProbeService probe, NetworkSentinelService sentinelService,
            NetworkSentinelPrefsService prefsService, IpGeolocationService ipGeolocationService,
            NetworkDeviceMappingRepository deviceMappingRepository) {
        this.probe = probe;
        this.sentinelService = sentinelService;
        this.prefsService = prefsService;
        this.ipGeolocationService = ipGeolocationService;
        this.deviceMappingRepository = deviceMappingRepository;
    }

    public Map<String, Object> report(String rawAddress) {
        InetAddress parsed = SentinelIpUtil.parseAddress(rawAddress);
        if (parsed == null) {
            throw new IllegalArgumentException("Invalid IP address");
        }
        String ip = parsed.getHostAddress();
        HostNetworkContext ctx = probe.networkContext();
        String scope = SentinelIpUtil.classify(ip, ctx.lanCidrs());
        SentinelPrefsDto prefs = prefsService.getPrefs();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("address", ip);
        out.put("version", parsed instanceof Inet4Address ? "IPv4" : "IPv6");
        out.put("scope", scope);
        out.put("localHost", isLocalHost(ip, ctx));
        out.put("interfaceName", ctx.ifaceByAddress() != null ? ctx.ifaceByAddress().get(ip) : null);
        out.put("reverseDns", reverseDns(ip));
        out.put("trusted", SentinelIpUtil.inAny(ip, SentinelIpUtil.parseCidrs(prefs.trustedRemoteCidrs())));
        out.put("lanCidrs", ctx.lanCidrs().stream().map(Cidr::toString).toList());

        if (SentinelFlowDto.SCOPE_PUBLIC.equals(scope)) {
            Map<String, Object> geo = ipGeolocationService.lookupPublicDetails(ip);
            out.put("geo", geo);
            out.put("geoAvailable", geo != null);
        } else {
            out.put("geo", null);
            out.put("geoAvailable", false);
            out.put("geoSkipped", "local");
        }

        deviceMappingRepository.findByIpAddress(ip).ifPresent(mapping -> out.put("mapping", mappingMap(mapping)));

        Map<String, Object> live = sentinelService.liveSnapshot();
        out.put("liveAt", live.get("at"));
        out.put("flows", cap(flowsMentioning(castFlows(live.get("flows")), ip)));
        out.put("sessions", cap(logonsMentioning(castLogons(live.get("sessions")), ip)));
        out.put("findings", cap(findingsMentioning(castFindings(live.get("findings")), ip)));

        sentinelService.latest().ifPresent(sweep -> addSweep(out, sweep, ip));

        String baselineMac = sentinelService.loadBaseline().getArpTable().get(ip);
        if (baselineMac == null) {
            baselineMac = sentinelService.loadBaseline().getArpTable().get(rawAddress == null ? ip : rawAddress.trim());
        }
        if (baselineMac != null) {
            out.put("baselineMac", baselineMac);
        }
        return out;
    }

    private void addSweep(Map<String, Object> out, NetworkSentinelSweep sweep, String ip) {
        out.put("sweepId", sweep.getId());
        out.put("sweepStartedAt", sweep.getStartedAt());
        List<Map<String, Object>> sweepFlows = flowsMentioning(sweep.getFlows(), ip);
        if (!sweepFlows.isEmpty()) {
            out.put("sweepFlows", cap(sweepFlows));
        }
        List<Map<String, Object>> sweepFindings = findingsMentioning(sweep.getFindings(), ip);
        if (!sweepFindings.isEmpty()) {
            out.put("sweepFindings", cap(sweepFindings));
        }
        List<Map<String, Object>> logons = logonsMentioning(sweep.getLogons(), ip);
        if (!logons.isEmpty()) {
            out.put("logons", cap(logons));
        }
        List<Map<String, Object>> sessions = logonsMentioning(sweep.getSessions(), ip);
        if (!sessions.isEmpty()) {
            out.put("sweepSessions", cap(sessions));
        }
        if (sweep.getUnknownDevices() != null) {
            for (Map<String, Object> device : sweep.getUnknownDevices()) {
                if (device != null && sameIp(String.valueOf(device.get("ipAddress")), ip)) {
                    out.put("device", device);
                    break;
                }
            }
        }
        SentinelCaptureResult capture = sweep.getCapture();
        if (capture == null || !capture.available()) {
            return;
        }
        Map<String, Object> cap = new LinkedHashMap<>();
        List<Map<String, Object>> conversations = new ArrayList<>();
        if (capture.conversations() != null) {
            for (SentinelCaptureResult.Conversation c : capture.conversations()) {
                if (sameIp(c.srcAddress(), ip) || sameIp(c.dstAddress(), ip)) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("protocol", c.protocol());
                    row.put("srcAddress", c.srcAddress());
                    row.put("srcPort", c.srcPort());
                    row.put("dstAddress", c.dstAddress());
                    row.put("dstPort", c.dstPort());
                    row.put("packets", c.packets());
                    row.put("bytes", c.bytes());
                    row.put("distinctDstPorts", c.distinctDstPorts());
                    row.put("synOnly", c.synOnly());
                    conversations.add(row);
                }
            }
        }
        List<Map<String, Object>> dns = new ArrayList<>();
        if (capture.dnsQueries() != null) {
            for (SentinelCaptureResult.DnsQuery q : capture.dnsQueries()) {
                if (sameIp(q.client(), ip)) {
                    dns.add(Map.of("client", q.client(), "name", q.name(), "count", q.count()));
                }
            }
        }
        List<Map<String, Object>> arp = new ArrayList<>();
        if (capture.arpObservations() != null) {
            for (SentinelCaptureResult.ArpObservation a : capture.arpObservations()) {
                if (sameIp(a.ip(), ip)) {
                    arp.add(Map.of("ip", a.ip(), "mac", a.mac(), "count", a.count(), "reply", a.reply()));
                }
            }
        }
        if (capture.packetsByHost() != null) {
            for (SentinelCaptureResult.HostCount h : capture.packetsByHost()) {
                if (sameIp(h.address(), ip)) {
                    cap.put("packets", h.packets());
                    cap.put("bytes", h.bytes());
                    break;
                }
            }
        }
        if (capture.ipToMac() != null) {
            for (SentinelCaptureResult.IpMac m : capture.ipToMac()) {
                if (sameIp(m.ip(), ip)) {
                    cap.put("mac", m.mac());
                    break;
                }
            }
        }
        cap.put("conversations", cap(conversations));
        cap.put("dnsQueries", cap(dns));
        cap.put("arp", cap(arp));
        if (!conversations.isEmpty() || !dns.isEmpty() || !arp.isEmpty() || cap.containsKey("mac") || cap.containsKey("packets")) {
            out.put("capture", cap);
        }
    }

    private List<Map<String, Object>> flowsMentioning(List<SentinelFlowDto> flows, String ip) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (flows == null) {
            return out;
        }
        Set<String> seen = new LinkedHashSet<>();
        for (SentinelFlowDto f : flows) {
            if (f == null || (!sameIp(f.localAddress(), ip) && !sameIp(f.remoteAddress(), ip))) {
                continue;
            }
            String key = f.protocol() + "|" + f.localAddress() + ":" + f.localPort() + "|" + f.remoteAddress() + ":" + f.remotePort() + "|" + f.pid();
            if (!seen.add(key)) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("protocol", f.protocol());
            row.put("localAddress", f.localAddress());
            row.put("localPort", f.localPort());
            row.put("remoteAddress", f.remoteAddress());
            row.put("remotePort", f.remotePort());
            row.put("state", f.state());
            row.put("pid", f.pid());
            row.put("processName", f.processName());
            row.put("direction", f.direction());
            row.put("remoteScope", f.remoteScope());
            out.add(row);
        }
        return out;
    }

    private List<Map<String, Object>> findingsMentioning(List<NetworkSentinelFinding> findings, String ip) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (findings == null) {
            return out;
        }
        for (NetworkSentinelFinding f : findings) {
            if (f == null || !findingMentions(f, ip)) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("key", f.getKey());
            row.put("category", f.getCategory());
            row.put("severity", f.getSeverity());
            row.put("title", f.getTitle());
            row.put("detail", f.getDetail());
            row.put("acknowledged", f.isAcknowledged());
            row.put("intrusionSucceeded", f.isIntrusionSucceeded());
            out.add(row);
        }
        return out;
    }

    private List<Map<String, Object>> logonsMentioning(List<SentinelLogonDto> logons, String ip) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (logons == null) {
            return out;
        }
        for (SentinelLogonDto l : logons) {
            if (l == null || !sameIp(l.sourceAddress(), ip)) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("kind", l.kind());
            row.put("user", l.user());
            row.put("sourceAddress", l.sourceAddress());
            row.put("sourceScope", l.sourceScope());
            row.put("method", l.method());
            row.put("when", l.when());
            out.add(row);
        }
        return out;
    }

    private boolean findingMentions(NetworkSentinelFinding finding, String ip) {
        if (textMentions(finding.getKey(), ip) || textMentions(finding.getTitle(), ip) || textMentions(finding.getDetail(), ip)) {
            return true;
        }
        if (finding.getEvidence() == null) {
            return false;
        }
        for (Object value : finding.getEvidence().values()) {
            if (value != null && textMentions(String.valueOf(value), ip)) {
                return true;
            }
        }
        return false;
    }

    private boolean textMentions(String text, String ip) {
        if (text == null || text.isBlank()) {
            return false;
        }
        if (sameIp(text, ip)) {
            return true;
        }
        int from = 0;
        while (from < text.length()) {
            int at = text.indexOf(ip, from);
            if (at < 0) {
                return mentionsNormalized(text, ip);
            }
            boolean leftOk = at == 0 || !isIpChar(text.charAt(at - 1));
            int end = at + ip.length();
            boolean rightOk = end >= text.length() || !isIpChar(text.charAt(end));
            if (leftOk && rightOk) {
                return true;
            }
            from = at + 1;
        }
        return mentionsNormalized(text, ip);
    }

    private boolean mentionsNormalized(String text, String ip) {
        for (String token : text.split("[^0-9A-Fa-f:.%]+")) {
            if (sameIp(token, ip)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isIpChar(char c) {
        return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') || c == '.' || c == ':' || c == '%';
    }

    private boolean sameIp(String raw, String ip) {
        InetAddress parsed = SentinelIpUtil.parseAddress(raw);
        return parsed != null && ip.equals(parsed.getHostAddress());
    }

    private boolean isLocalHost(String ip, HostNetworkContext ctx) {
        if (ctx.localAddresses() == null) {
            return false;
        }
        for (String local : ctx.localAddresses()) {
            if (sameIp(local, ip)) {
                return true;
            }
        }
        return false;
    }

    private String reverseDns(String ip) {
        Future<String> future = reverseDnsPool.submit(() -> {
            InetAddress address = InetAddress.getByName(ip);
            String host = address.getCanonicalHostName();
            if (host == null || host.equalsIgnoreCase(ip) || host.equalsIgnoreCase(address.getHostAddress())) {
                return null;
            }
            return host;
        });
        try {
            return future.get(2, TimeUnit.SECONDS);
        } catch (Exception e) {
            future.cancel(true);
            return null;
        }
    }

    private static Map<String, Object> mappingMap(NetworkDeviceMapping mapping) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("deviceName", mapping.getDeviceName());
        row.put("macAddress", mapping.getMacAddress());
        row.put("deviceNumber", mapping.getDeviceNumber());
        row.put("deviceType", mapping.getDeviceType());
        row.put("deviceDescription", mapping.getDeviceDescription());
        return row;
    }

    private static <T> List<T> cap(List<T> list) {
        if (list.size() <= LIST_CAP) {
            return list;
        }
        return new ArrayList<>(list.subList(0, LIST_CAP));
    }

    @SuppressWarnings("unchecked")
    private static List<SentinelFlowDto> castFlows(Object value) {
        return value instanceof List<?> list ? (List<SentinelFlowDto>) list : List.of();
    }

    @SuppressWarnings("unchecked")
    private static List<SentinelLogonDto> castLogons(Object value) {
        return value instanceof List<?> list ? (List<SentinelLogonDto>) list : List.of();
    }

    @SuppressWarnings("unchecked")
    private static List<NetworkSentinelFinding> castFindings(Object value) {
        return value instanceof List<?> list ? (List<NetworkSentinelFinding>) list : List.of();
    }
}
