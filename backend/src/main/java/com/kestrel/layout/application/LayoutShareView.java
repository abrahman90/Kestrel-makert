package com.kestrel.layout.application;

import java.time.Instant;
import java.util.UUID;

public record LayoutShareView(
        UUID id,
        UUID layoutId,
        boolean snapshot,
        Instant createdAt,
        Instant expiresAt,
        Instant revokedAt,
        boolean active
) {
}
