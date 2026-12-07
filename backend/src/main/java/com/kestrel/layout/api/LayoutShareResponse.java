package com.kestrel.layout.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.layout.application.LayoutShareView;

import java.time.Instant;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record LayoutShareResponse(
        UUID id,
        UUID layoutId,
        boolean snapshot,
        Instant createdAt,
        Instant expiresAt,
        Instant revokedAt,
        boolean active
) {
    public static LayoutShareResponse from(LayoutShareView v) {
        return new LayoutShareResponse(
                v.id(),
                v.layoutId(),
                v.snapshot(),
                v.createdAt(),
                v.expiresAt(),
                v.revokedAt(),
                v.active()
        );
    }
}
