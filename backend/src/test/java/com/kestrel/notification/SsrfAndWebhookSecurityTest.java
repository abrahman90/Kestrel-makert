package com.kestrel.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.SsrfUrlValidator;
import com.kestrel.notification.application.NotificationMessageFormatter;
import com.kestrel.notification.channel.WebhookDispatcher;
import com.kestrel.notification.channel.WebhookSigner;
import com.kestrel.notification.domain.NotificationDeliveryStatus;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SsrfAndWebhookSecurityTest {

    @Test
    void blocksAllPrivateLoopbackLinkLocalMetadataIpv6AndReboundHostnames() {
        KestrelProperties props = new KestrelProperties();
        SsrfUrlValidator validator = new SsrfUrlValidator(props, host -> switch (host) {
            case "127.0.0.1" -> new InetAddress[]{InetAddress.getByName("127.0.0.1")};
            case "10.0.0.5" -> new InetAddress[]{InetAddress.getByName("10.0.0.5")};
            case "192.168.1.25" -> new InetAddress[]{InetAddress.getByName("192.168.1.25")};
            case "172.16.4.1" -> new InetAddress[]{InetAddress.getByName("172.16.4.1")};
            case "169.254.169.254" -> new InetAddress[]{InetAddress.getByName("169.254.169.254")};
            case "::1" -> new InetAddress[]{InetAddress.getByName("::1")};
            case "fc00::1" -> new InetAddress[]{InetAddress.getByName("fc00::1")};
            case "fd00:ec2::254" -> new InetAddress[]{InetAddress.getByName("fd00:ec2::254")};
            case "rebind.evil.test" -> new InetAddress[]{InetAddress.getByName("10.20.30.40")};
            case "mixed.evil.test" -> new InetAddress[]{
                    InetAddress.getByName("93.184.216.34"),
                    InetAddress.getByName("192.168.0.1")
            };
            case "hooks.public.test" -> new InetAddress[]{InetAddress.getByName("93.184.216.34")};
            default -> throw new java.net.UnknownHostException(host);
        });

        List<String> blockedUrls = List.of(
                "https://127.0.0.1/hook",
                "https://10.0.0.5/hook",
                "https://192.168.1.25/hook",
                "https://172.16.4.1/hook",
                "https://169.254.169.254/latest/meta-data/",
                "https://[::1]/hook",
                "https://[fc00::1]/hook",
                "https://[fd00:ec2::254]/latest/meta-data/",
                "https://rebind.evil.test/hook",
                "https://mixed.evil.test/hook",
                "https://localhost/hook"
        );

        for (String url : blockedUrls) {
            assertThatThrownBy(() -> validator.validateWebhookUrl(url))
                    .as("Expected SSRF block for %s", url)
                    .isInstanceOf(KestrelException.class)
                    .extracting(ex -> ((KestrelException) ex).getCode())
                    .isEqualTo("SSRF_BLOCKED");
        }

        // Non-HTTPS rejected
        assertThatThrownBy(() -> validator.validateWebhookUrl("http://hooks.public.test/hook"))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_WEBHOOK_URL");

        // Disallowed port rejected
        assertThatThrownBy(() -> validator.validateWebhookUrl("https://hooks.public.test:8443/hook"))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_WEBHOOK_PORT");

        // Public HTTPS on port 443 allowed
        URI ok = validator.validateWebhookUrl("https://hooks.public.test/kestrel-alerts");
        assertThat(ok.getHost()).isEqualTo("hooks.public.test");
    }

    @Test
    void webhookDispatcherRefusesToFollowRedirects() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int port = server.getAddress().getPort();
        server.createContext("/redirect", exchange -> {
            exchange.getResponseHeaders().add("Location", "http://169.254.169.254/latest/meta-data/");
            exchange.sendResponseHeaders(302, -1);
            exchange.close();
        });
        server.start();

        KestrelProperties props = new KestrelProperties();
        props.getNotifications().getWebhook().setAllowInsecureHttp(true);
        props.getNotifications().getWebhook().setAllowPrivateAddresses(true);
        props.getNotifications().getWebhook().setAllowedPorts(List.of(port));
        props.getNotifications().getWebhook().setMaxRetries(1);

        WebhookDispatcher dispatcher = new WebhookDispatcher(
                new SsrfUrlValidator(props),
                props,
                new ObjectMapper().findAndRegisterModules(),
                new SimpleMeterRegistry()
        );

        try {
            AlertTriggeredEvent event = new AlertTriggeredEvent(
                    UUID.randomUUID() + ":1",
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    "BTC/USD",
                    "Crossing Up",
                    new BigDecimal("95000.00"),
                    new BigDecimal("95100.00"),
                    "Breakout",
                    List.of("WEBHOOK"),
                    Instant.now(),
                    1L
            );

            WebhookDispatcher.DispatchResult result = dispatcher.deliverNow(
                    "http://127.0.0.1:" + port + "/redirect",
                    "super-secret-signing-key",
                    event,
                    "BTC/USD Crossing Up 95000"
            );

            assertThat(result.status()).isEqualTo(NotificationDeliveryStatus.FAILED);
            assertThat(result.failureReason()).contains("redirect");
        } finally {
            dispatcher.shutdown();
            server.stop(0);
        }
    }

    @Test
    void hmacSigningAndVerificationAndIdempotencyKeyAndHtmlEscaping() {
        String secret = "0123456789abcdef0123456789abcdef";
        long ts = 1764064800L;
        String body = "{\"event\":\"alert.triggered\",\"symbol\":\"BTC/USD\"}";

        String sig = WebhookSigner.sign(secret, ts, body);
        assertThat(sig).startsWith("sha256=");
        assertThat(sig).hasSize(7 + 64);

        assertThat(WebhookSigner.verify(secret, ts, body, sig)).isTrue();
        assertThat(WebhookSigner.verify("wrong-secret", ts, body, sig)).isFalse();
        assertThat(WebhookSigner.verify(secret, ts + 1, body, sig)).isFalse();
        assertThat(WebhookSigner.verify(secret, ts, body + " ", sig)).isFalse();

        UUID alertId = UUID.fromString("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
        assertThat(NotificationMessageFormatter.buildIdempotencyKey(alertId, 3L))
                .isEqualTo("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:3");

        String escaped = NotificationMessageFormatter.escapeHtml("<script>alert(\"xss\" & '1')</script>");
        assertThat(escaped).isEqualTo("&lt;script&gt;alert(&quot;xss&quot; &amp; &#x27;1&#x27;)&lt;/script&gt;");
    }
}
