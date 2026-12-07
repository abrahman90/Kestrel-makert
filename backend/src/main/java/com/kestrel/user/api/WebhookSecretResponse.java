package com.kestrel.user.api;

/**
 * Returned once when a user rotates their webhook HMAC-SHA256 signing secret.
 */
public record WebhookSecretResponse(String webhookSecret) {
    @Override
    public String toString() {
        return "WebhookSecretResponse[webhookSecret=REDACTED]";
    }
}
