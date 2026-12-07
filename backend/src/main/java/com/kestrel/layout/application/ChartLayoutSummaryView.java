package com.kestrel.layout.application;

import java.time.Instant;
import java.util.UUID;

public record ChartLayoutSummaryView(
        UUID id,
        String name,
        Instant updatedAt,
        int pairCount,
        boolean isLastOpened,
        long version,
        boolean autoSave
) {
}
