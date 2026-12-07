package com.kestrel.notification.application;

import com.kestrel.common.events.AlertTriggeredEvent;
import com.kestrel.notification.domain.NotificationOutboxEvent;

import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.UUID;

/**
 * Formats alert trigger notifications safely, escapes any user-controlled or symbol text
 * for HTML contexts, builds chart links strictly from {@code APP_PUBLIC_URL}, formats
 * timestamps in the user's configured timezone, and derives deterministic idempotency keys.
 */
public final class NotificationMessageFormatter {

    private static final DateTimeFormatter USER_TIME_FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss z", Locale.US);

    private NotificationMessageFormatter() {
    }

    public static String buildIdempotencyKey(UUID alertId, long triggerSequence) {
        if (alertId == null) {
            throw new IllegalArgumentException("alertId is required for idempotency key");
        }
        return alertId + ":" + triggerSequence;
    }

    public static String resolveIdempotencyKey(AlertTriggeredEvent event) {
        if (event.triggerEventId() != null && !event.triggerEventId().isBlank()) {
            return event.triggerEventId();
        }
        return buildIdempotencyKey(event.alertId(), event.triggerSequence());
    }

    public static String formatPlainMessage(AlertTriggeredEvent event) {
        StringBuilder sb = new StringBuilder();
        sb.append(event.symbol())
                .append(" ")
                .append(event.condition())
                .append(" ")
                .append(formatPrice(event.targetPrice()))
                .append(" (triggered at ")
                .append(formatPrice(event.triggeredPrice()))
                .append(" on ")
                .append(event.triggeredAt())
                .append(")");
        if (event.note() != null && !event.note().isBlank()) {
            sb.append(" — ").append(event.note());
        }
        return sb.toString();
    }

    /**
     * Resolves a safe user {@link ZoneId} from settings strings such as
     * {@code "America/New_York (EST)"} or {@code "Europe/Istanbul"}, falling back to UTC.
     */
    public static ZoneId resolveUserZone(String rawTimezone) {
        if (rawTimezone == null || rawTimezone.isBlank()) {
            return ZoneOffset.UTC;
        }
        String trimmed = rawTimezone.trim();
        int parenIdx = trimmed.indexOf('(');
        String candidate = parenIdx > 0 ? trimmed.substring(0, parenIdx).trim() : trimmed;
        try {
            return ZoneId.of(candidate);
        } catch (Exception ex) {
            return ZoneOffset.UTC;
        }
    }

    public static String formatTimestampInUserTimezone(Instant instant, String rawTimezone) {
        Instant safeInstant = instant != null ? instant : Instant.now();
        ZoneId zone = resolveUserZone(rawTimezone);
        return USER_TIME_FORMAT.format(safeInstant.atZone(zone));
    }

    /**
     * Builds a chart deep link strictly from configured {@code APP_PUBLIC_URL} (never from
     * request headers). Returns {@code null} if {@code appPublicUrl} is not a valid http(s) URL.
     */
    public static String buildChartUrl(String appPublicUrl, String symbol) {
        if (appPublicUrl == null || appPublicUrl.isBlank()) {
            return null;
        }
        try {
            URI parsed = URI.create(appPublicUrl.trim());
            String scheme = parsed.getScheme();
            if (scheme == null
                    || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))
                    || parsed.getHost() == null) {
                return null;
            }
            String base = appPublicUrl.trim().replaceAll("/+$", "");
            if (symbol == null || symbol.isBlank()) {
                return base + "/?screen=charts";
            }
            return base + "/?screen=charts&symbol=" + URLEncoder.encode(symbol.trim(), StandardCharsets.UTF_8);
        } catch (Exception ex) {
            return null;
        }
    }

    public static String formatAlertEmailPlain(NotificationOutboxEvent event, String chartUrl) {
        String timeStr = formatTimestampInUserTimezone(event.triggeredAt(), event.userTimezone());
        StringBuilder sb = new StringBuilder();
        sb.append("Kestrel Price Alert Triggered\n\n");
        sb.append("Symbol: ").append(safeText(event.symbol())).append('\n');
        sb.append("Condition: ").append(safeText(event.condition()))
                .append(' ').append(formatPrice(event.targetPrice())).append('\n');
        sb.append("Trigger Price: ").append(formatPrice(event.triggeredPrice())).append('\n');
        sb.append("Time: ").append(timeStr).append('\n');
        if (event.note() != null && !event.note().isBlank()) {
            sb.append("Note: ").append(event.note().trim()).append('\n');
        }
        if (chartUrl != null) {
            sb.append("\nOpen Chart: ").append(chartUrl).append('\n');
        }
        return sb.toString();
    }

    /**
     * Escapes ALL user-controlled and symbol/condition/note text before embedding into HTML.
     */
    public static String formatAlertEmailHtml(NotificationOutboxEvent event, String chartUrl) {
        String sym = escapeHtml(safeText(event.symbol()));
        String cond = escapeHtml(safeText(event.condition()));
        String target = escapeHtml(formatPrice(event.targetPrice()));
        String trigger = escapeHtml(formatPrice(event.triggeredPrice()));
        String timeStr = escapeHtml(formatTimestampInUserTimezone(event.triggeredAt(), event.userTimezone()));
        String noteHtml = (event.note() != null && !event.note().isBlank())
                ? "<tr><td style=\"padding:6px 0;color:#64748B;\">Note</td><td style=\"padding:6px 0;font-weight:500;\">"
                  + escapeHtml(event.note().trim()) + "</td></tr>"
                : "";
        String linkHtml = (chartUrl != null)
                ? "<p style=\"margin:20px 0 0;\"><a href=\"" + escapeHtml(chartUrl)
                  + "\" style=\"display:inline-block;padding:10px 18px;background:#2962FF;color:#FFFFFF;"
                  + "text-decoration:none;border-radius:4px;font-weight:600;font-size:13px;\">Open "
                  + sym + " Chart</a></p>"
                : "";

        return """
                <!DOCTYPE html>
                <html><body style="font-family:system-ui,-apple-system,sans-serif;background:#0B0E14;color:#F1F5F9;padding:24px;">
                <div style="max-width:520px;margin:0 auto;background:#131722;border:1px solid #2B313F;border-radius:8px;padding:20px;">
                  <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#60A5FA;font-weight:600;">Kestrel Price Alert</div>
                  <h2 style="margin:6px 0 14px;font-size:18px;color:#F8FAFC;">%s %s %s</h2>
                  <table style="width:100%%;border-collapse:collapse;font-size:13px;color:#E2E8F0;">
                    <tr><td style="padding:6px 0;color:#94A3B8;width:130px;">Symbol</td><td style="padding:6px 0;font-family:monospace;font-weight:600;">%s</td></tr>
                    <tr><td style="padding:6px 0;color:#94A3B8;">Condition</td><td style="padding:6px 0;">%s %s</td></tr>
                    <tr><td style="padding:6px 0;color:#94A3B8;">Trigger Price</td><td style="padding:6px 0;font-family:monospace;font-weight:600;">%s</td></tr>
                    <tr><td style="padding:6px 0;color:#94A3B8;">Time</td><td style="padding:6px 0;font-family:monospace;">%s</td></tr>
                    %s
                  </table>
                  %s
                </div>
                </body></html>
                """.formatted(sym, cond, target, sym, cond, target, trigger, timeStr, noteHtml, linkHtml);
    }

    public static String formatTestEmailHtml(String timeStr, String chartUrl) {
        String safeTime = escapeHtml(timeStr);
        String linkHtml = (chartUrl != null)
                ? "<p style=\"margin:16px 0 0;\"><a href=\"" + escapeHtml(chartUrl)
                  + "\" style=\"display:inline-block;padding:8px 16px;background:#2962FF;color:#FFFFFF;"
                  + "text-decoration:none;border-radius:4px;font-weight:600;font-size:13px;\">Open Kestrel Charts</a></p>"
                : "";
        return """
                <!DOCTYPE html>
                <html><body style="font-family:system-ui,-apple-system,sans-serif;background:#0B0E14;color:#F1F5F9;padding:24px;">
                <div style="max-width:520px;margin:0 auto;background:#131722;border:1px solid #2B313F;border-radius:8px;padding:20px;">
                  <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#22C55E;font-weight:600;">Kestrel Notifications</div>
                  <h2 style="margin:6px 0 12px;font-size:18px;color:#F8FAFC;">Test Alert Email</h2>
                  <p style="font-size:13px;color:#CBD5E1;line-height:1.5;">Your Kestrel alert email delivery is configured and working.</p>
                  <p style="font-size:12px;color:#94A3B8;font-family:monospace;">Sent at: %s</p>
                  %s
                </div>
                </body></html>
                """.formatted(safeTime, linkHtml);
    }

    public static String formatEscapedHtmlSummary(AlertTriggeredEvent event) {
        return escapeHtml(formatPlainMessage(event));
    }

    public static String escapeHtml(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        StringBuilder escaped = new StringBuilder(input.length() + 16);
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            switch (c) {
                case '&' -> escaped.append("&amp;");
                case '<' -> escaped.append("&lt;");
                case '>' -> escaped.append("&gt;");
                case '"' -> escaped.append("&quot;");
                case '\'' -> escaped.append("&#x27;");
                default -> escaped.append(c);
            }
        }
        return escaped.toString();
    }

    private static String formatPrice(BigDecimal price) {
        return price != null ? price.stripTrailingZeros().toPlainString() : "N/A";
    }

    private static String safeText(String value) {
        return value != null ? value.trim() : "";
    }
}
