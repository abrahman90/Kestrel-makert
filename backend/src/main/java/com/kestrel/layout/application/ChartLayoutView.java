package com.kestrel.layout.application;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record ChartLayoutView(
        UUID id,
        String name,
        Map<String, Object> data,
        long version,
        boolean autoSave,
        Instant createdAt,
        Instant updatedAt
) {
}
