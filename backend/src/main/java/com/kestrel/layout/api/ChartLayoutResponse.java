package com.kestrel.layout.api;

import com.kestrel.layout.application.ChartLayoutView;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record ChartLayoutResponse(
        UUID id,
        String name,
        Map<String, Object> data,
        long version,
        boolean autoSave,
        Instant createdAt,
        Instant updatedAt
) {
    public static ChartLayoutResponse from(ChartLayoutView v) {
        return new ChartLayoutResponse(
                v.id(),
                v.name(),
                v.data(),
                v.version(),
                v.autoSave(),
                v.createdAt(),
                v.updatedAt()
        );
    }
}
