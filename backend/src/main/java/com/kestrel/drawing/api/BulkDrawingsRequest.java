package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

import java.util.List;
import java.util.UUID;

public record BulkDrawingsRequest(
        @Valid List<CreateDrawingRequest> create,
        @Valid List<BulkUpdateDrawingItem> update,
        List<UUID> deleteIds,
        UUID layoutId
) {
    public record BulkUpdateDrawingItem(
            @NotNull(message = "id is required for bulk update")
            UUID id,

            @NotNull(message = "patch is required for bulk update")
            @Valid
            UpdateDrawingRequest patch
    ) {
    }

    public DrawingService.BulkDrawingsCommand toCommand() {
        List<DrawingService.CreateDrawingCommand> createCmds = create == null
                ? List.of()
                : create.stream().map(c -> c.toCommand(layoutId)).toList();

        List<DrawingService.BulkUpdateItem> updateCmds = update == null
                ? List.of()
                : update.stream()
                .map(u -> new DrawingService.BulkUpdateItem(u.id(), u.patch().toCommand(u.patch().version())))
                .toList();

        return new DrawingService.BulkDrawingsCommand(
                createCmds,
                updateCmds,
                deleteIds == null ? List.of() : deleteIds,
                layoutId
        );
    }
}
