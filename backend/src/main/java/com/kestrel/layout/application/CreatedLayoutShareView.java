package com.kestrel.layout.application;

import java.time.Instant;
import java.util.UUID;

public record CreatedLayoutShareView(
        UUID id,
        UUID layoutId,
        String token,
        String sharePath,
        boolean snapshot,
        Instant createdAt,
        Instant expiresAt
) {
    @Override
    public String toString() {
        return "CreatedLayoutShareView[id=" + id + ", layoutId=" + layoutId + ", token=REDACTED]";
    }
}
