package com.kestrel.admin.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateView;

import java.time.Instant;
import java.util.UUID;

public record AdminSystemTemplateResponse(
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
    public static AdminSystemTemplateResponse from(DrawingTemplateView v) {
        return new AdminSystemTemplateResponse(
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
