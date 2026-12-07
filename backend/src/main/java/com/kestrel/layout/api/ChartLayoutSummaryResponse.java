package com.kestrel.layout.api;

import com.kestrel.layout.application.ChartLayoutSummaryView;

import java.time.Instant;
import java.util.UUID;

public record ChartLayoutSummaryResponse(
        UUID id,
        String name,
        Instant updatedAt,
        int pairCount,
        boolean isLastOpened,
        long version,
        boolean autoSave
) {
    public static ChartLayoutSummaryResponse from(ChartLayoutSummaryView v) {
        return new ChartLayoutSummaryResponse(
                v.id(),
                v.name(),
                v.updatedAt(),
                v.pairCount(),
                v.isLastOpened(),
                v.version(),
                v.autoSave()
        );
    }
}
