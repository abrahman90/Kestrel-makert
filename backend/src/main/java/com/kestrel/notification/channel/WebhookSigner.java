package com.kestrel.notification.channel;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;

/**
 * Computes and verifies HMAC-SHA256 webhook signatures using a per-user secret.
 * Signed string format: {@code "<epochSeconds>.<rawJsonBody>"}.
 * Header value format: {@code "sha256=<64-lowercase-hex-chars>"}.
 */
public final class WebhookSigner {

    public static final String SIGNATURE_HEADER = "X-Kestrel-Signature";
    public static final String TIMESTAMP_HEADER = "X-Kestrel-Timestamp";
    private static final String HMAC_SHA256 = "HmacSHA256";
    private static final String PREFIX = "sha256=";

    private WebhookSigner() {
    }

    public static String sign(String secret, long timestampEpochSeconds, String rawBody) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalArgumentException("Webhook signing secret must not be blank");
        }
        String body = rawBody == null ? "" : rawBody;
        String signedInput = timestampEpochSeconds + "." + body;
        try {
            Mac mac = Mac.getInstance(HMAC_SHA256);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_SHA256));
            byte[] digest = mac.doFinal(signedInput.getBytes(StandardCharsets.UTF_8));
            return PREFIX + HexFormat.of().formatHex(digest);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to compute HMAC-SHA256 webhook signature", ex);
        }
    }

    public static boolean verify(
            String secret,
            long timestampEpochSeconds,
            String rawBody,
            String providedHeader) {
        if (secret == null || secret.isBlank() || providedHeader == null || !providedHeader.startsWith(PREFIX)) {
            return false;
        }
        String expected = sign(secret, timestampEpochSeconds, rawBody);
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                providedHeader.getBytes(StandardCharsets.UTF_8));
    }
}
