package com.kestrel.layout.api;

import java.time.Instant;

public record CreateLayoutShareRequest(
        Instant expiresAt,
        Boolean snapshot
) {
}
