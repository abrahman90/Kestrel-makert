package com.kestrel.drawing.application;

import java.time.Instant;
import java.util.UUID;

/**
 * Application-layer view matching frontend {@code DrawingTemplate} in {@code src/types/market.ts}.
 */
public record DrawingTemplateView(
        UUID id,
        String name,
        String tool,
        String category,
        boolean isSystemDefault,
        boolean isDefaultForTool,
        Instant createdAt,
        Instant updatedAt,
        DrawingTemplateConfigDto config
) {
}
