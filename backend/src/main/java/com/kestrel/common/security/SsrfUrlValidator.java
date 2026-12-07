package com.kestrel.common.security;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;

/**
 * Validates user-supplied webhook URLs against SSRF:
 * <ul>
 *   <li>Requires {@code https://} scheme (unless explicitly relaxed in tests via config).</li>
 *   <li>Enforces max URL length and port allow-list (default {@code [443]}).</li>
 *   <li>Resolves the host and rejects all IPv4 and IPv6 loopback, private, link-local,
 *       carrier-grade NAT, cloud metadata (169.254.169.254 / fd00:ec2::254), ULA (fc00::/7),
 *       multicast, and unspecified addresses.</li>
 * </ul>
 * Never includes the raw URL in exception details logged downstream.
 */
@Component
public class SsrfUrlValidator {

    @FunctionalInterface
    public interface HostResolver {
        InetAddress[] resolveAll(String host) throws UnknownHostException;
    }

    private final KestrelProperties properties;
    private final HostResolver hostResolver;

    @Autowired
    public SsrfUrlValidator(KestrelProperties properties) {
        this(properties, InetAddress::getAllByName);
    }

    public SsrfUrlValidator(KestrelProperties properties, HostResolver hostResolver) {
        this.properties = properties;
        this.hostResolver = hostResolver;
    }

    /**
     * Parses, validates syntax/scheme/port, resolves DNS, and checks every resolved IP address.
     * Call both when saving the webhook URL and again right before dispatching (to defend against DNS rebinding).
     */
    public URI validateWebhookUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Webhook URL must not be blank");
        }
        String trimmed = rawUrl.trim();
        int maxLen = Math.max(64, properties.getNotifications().getWebhook().getMaxUrlLength());
        if (trimmed.length() > maxLen) {
            throw KestrelException.badRequest(
                    "INVALID_WEBHOOK_URL", "Webhook URL exceeds maximum length of " + maxLen);
        }
        if (trimmed.chars().anyMatch(ch -> ch < 0x20 || ch == 0x7F)) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Webhook URL contains illegal control characters");
        }

        URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Malformed webhook URL");
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean allowHttp = properties.getNotifications().getWebhook().isAllowInsecureHttp();
        if (!"https".equals(scheme) && !(allowHttp && "http".equals(scheme))) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Webhook URL must use https");
        }
        if (uri.getUserInfo() != null) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Webhook URL must not embed credentials");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_URL", "Webhook URL must include a valid host");
        }

        int port = uri.getPort();
        int effectivePort = port > 0 ? port : ("https".equals(scheme) ? 443 : 80);
        List<Integer> allowedPorts = properties.getNotifications().getWebhook().getAllowedPorts();
        if (allowedPorts != null && !allowedPorts.isEmpty() && !allowedPorts.contains(effectivePort)) {
            throw KestrelException.badRequest(
                    "INVALID_WEBHOOK_PORT", "Webhook port " + effectivePort + " is not allowed");
        }

        if (!properties.getNotifications().getWebhook().isAllowPrivateAddresses()) {
            validateResolvedAddresses(host);
        }

        return uri;
    }

    public void validateResolvedAddresses(String host) {
        String cleanHost = host.startsWith("[") && host.endsWith("]")
                ? host.substring(1, host.length() - 1)
                : host;

        if ("localhost".equalsIgnoreCase(cleanHost) || cleanHost.toLowerCase(Locale.ROOT).endsWith(".local")
                || cleanHost.toLowerCase(Locale.ROOT).endsWith(".internal")) {
            throw KestrelException.badRequest(
                    "SSRF_BLOCKED", "Webhook host resolves to a disallowed private or local address");
        }

        InetAddress[] addresses;
        try {
            addresses = hostResolver.resolveAll(cleanHost);
        } catch (UnknownHostException ex) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_HOST", "Webhook host could not be resolved");
        }

        if (addresses == null || addresses.length == 0) {
            throw KestrelException.badRequest("INVALID_WEBHOOK_HOST", "Webhook host resolved to no addresses");
        }

        for (InetAddress address : addresses) {
            if (isBlockedAddress(address)) {
                throw KestrelException.badRequest(
                        "SSRF_BLOCKED", "Webhook host resolves to a disallowed private, loopback, or metadata address");
            }
        }
    }

    public static boolean isBlockedAddress(InetAddress address) {
        if (address == null) {
            return true;
        }
        if (address.isAnyLocalAddress()
                || address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isMulticastAddress()) {
            return true;
        }

        byte[] bytes = address.getAddress();
        if (address instanceof Inet4Address && bytes.length == 4) {
            return isBlockedIpv4Bytes(bytes[0], bytes[1], bytes[2], bytes[3]);
        }
        if (address instanceof Inet6Address && bytes.length == 16) {
            return isBlockedIpv6Bytes(bytes);
        }
        return true;
    }

    private static boolean isBlockedIpv4Bytes(byte b0, byte b1, byte b2, byte b3) {
        int o0 = Byte.toUnsignedInt(b0);
        int o1 = Byte.toUnsignedInt(b1);
        int o2 = Byte.toUnsignedInt(b2);

        // 0.0.0.0/8 (this network)
        if (o0 == 0) return true;
        // 10.0.0.0/8 (RFC 1918)
        if (o0 == 10) return true;
        // 100.64.0.0/10 (Carrier-Grade NAT RFC 6598)
        if (o0 == 100 && (o1 & 0xC0) == 64) return true;
        // 127.0.0.0/8 (loopback)
        if (o0 == 127) return true;
        // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
        if (o0 == 169 && o1 == 254) return true;
        // 172.16.0.0/12 (RFC 1918)
        if (o0 == 172 && (o1 & 0xF0) == 16) return true;
        // 192.0.0.0/24, 192.0.2.0/24 (TEST-NET-1), 192.168.0.0/16 (RFC 1918)
        if (o0 == 192 && o1 == 168) return true;
        if (o0 == 192 && o1 == 0 && (o2 == 0 || o2 == 2)) return true;
        // 198.18.0.0/15 (benchmarking), 198.51.100.0/24 (TEST-NET-2)
        if (o0 == 198 && (o1 == 18 || o1 == 19)) return true;
        if (o0 == 198 && o1 == 51 && o2 == 100) return true;
        // 203.0.113.0/24 (TEST-NET-3)
        if (o0 == 203 && o1 == 0 && o2 == 113) return true;
        // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast)
        return o0 >= 224;
    }

    private static boolean isBlockedIpv6Bytes(byte[] bytes) {
        int first = Byte.toUnsignedInt(bytes[0]);
        int second = Byte.toUnsignedInt(bytes[1]);

        // Unique local addresses fc00::/7 (covers fc00::/8 and fd00::/8, including AWS IMDSv2 fd00:ec2::254)
        if ((first & 0xFE) == 0xFC) {
            return true;
        }
        // Link-local fe80::/10
        if (first == 0xFE && (second & 0xC0) == 0x80) {
            return true;
        }
        // Site-local fec0::/10 (deprecated)
        if (first == 0xFE && (second & 0xC0) == 0xC0) {
            return true;
        }
        // IPv4-mapped IPv6 ::ffff:0:0/96
        boolean ipv4Mapped = true;
        for (int i = 0; i < 10; i++) {
            if (bytes[i] != 0) {
                ipv4Mapped = false;
                break;
            }
        }
        if (ipv4Mapped && bytes[10] == (byte) 0xFF && bytes[11] == (byte) 0xFF) {
            return isBlockedIpv4Bytes(bytes[12], bytes[13], bytes[14], bytes[15]);
        }
        // NAT64 well-known prefix 64:ff9b::/96
        if (first == 0x00 && second == 0x64
                && bytes[2] == (byte) 0xFF && bytes[3] == (byte) 0x9B
                && bytes[4] == 0 && bytes[5] == 0 && bytes[6] == 0 && bytes[7] == 0
                && bytes[8] == 0 && bytes[9] == 0 && bytes[10] == 0 && bytes[11] == 0) {
            return isBlockedIpv4Bytes(bytes[12], bytes[13], bytes[14], bytes[15]);
        }
        // Documentation prefix 2001:db8::/32
        if (first == 0x20 && second == 0x01 && bytes[2] == 0x0D && bytes[3] == (byte) 0xB8) {
            return true;
        }
        return false;
    }
}
