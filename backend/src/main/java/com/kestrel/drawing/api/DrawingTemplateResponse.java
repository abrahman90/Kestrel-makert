package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateView;

import java.time.Instant;
import java.util.UUID;

/**
 * Matches frontend {@code DrawingTemplate} in {@code src/types/market.ts}.
 */
public record DrawingTemplateResponse(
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
    public static DrawingTemplateResponse from(DrawingTemplateView v) {
        return new DrawingTemplateResponse(
                v.id(),
                v.name(),
                v.tool(),
                v.category(),
                v.isSystemDefault(),
                v.isDefaultForTool(),
                v.createdAt(),
                v.updatedAt(),
                v.config()
        );
    }
}
