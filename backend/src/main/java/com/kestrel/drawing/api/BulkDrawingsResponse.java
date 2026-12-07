package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingService;

import java.util.List;
import java.util.UUID;

public record BulkDrawingsResponse(
        List<DrawingResponse> created,
        List<DrawingResponse> updated,
        List<UUID> deletedIds
) {
    public static BulkDrawingsResponse from(DrawingService.BulkDrawingsResult result) {
        return new BulkDrawingsResponse(
                result.created().stream().map(DrawingResponse::from).toList(),
                result.updated().stream().map(DrawingResponse::from).toList(),
                result.deletedIds()
        );
    }
}
