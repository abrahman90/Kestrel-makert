package com.kestrel.alert.api;

import jakarta.validation.constraints.NotNull;

import java.time.Instant;

public record ReactivateAlertRequest(
        @NotNull(message = "A valid future expiresAt is required to reactivate an alert")
        Instant expiresAt
) {
}
