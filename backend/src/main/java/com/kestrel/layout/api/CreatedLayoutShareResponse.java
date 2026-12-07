package com.kestrel.layout.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.layout.application.CreatedLayoutShareView;

import java.time.Instant;
import java.util.UUID;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record CreatedLayoutShareResponse(
        UUID id,
        UUID layoutId,
        String token,
        String sharePath,
        boolean snapshot,
        Instant createdAt,
        Instant expiresAt
) {
    public static CreatedLayoutShareResponse from(CreatedLayoutShareView v) {
        return new CreatedLayoutShareResponse(
                v.id(),
                v.layoutId(),
                v.token(),
                v.sharePath(),
                v.snapshot(),
                v.createdAt(),
                v.expiresAt()
        );
    }

    @Override
    public String toString() {
        return "CreatedLayoutShareResponse[id=" + id + ", layoutId=" + layoutId + ", token=REDACTED]";
    }
}
