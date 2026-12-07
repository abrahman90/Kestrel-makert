package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.drawing.application.FibLevelDto;
import com.kestrel.drawing.application.PositionDataDto;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;

import java.util.List;
import java.util.UUID;

public record CreateDrawingRequest(
        @NotBlank(message = "symbol is required")
        String symbol,

        @NotBlank(message = "tool is required")
        String tool,

        String name,
        String groupName,

        @NotEmpty(message = "points must not be empty")
        List<DrawingPointDto> points,

        String color,
        String fillColor,
        Double fillOpacity,
        String textColor,
        Double lineWidth,
        String lineStyle,
        Double opacity,
        String fontFamily,
        Integer fontSize,
        String textAlign,
        String backgroundColor,
        String borderColor,
        Boolean extendLeft,
        Boolean extendRight,
        Boolean visible,
        List<String> visibleIntervals,
        Boolean locked,
        String text,
        String imageUrl,
        Boolean showLabels,
        List<FibLevelDto> fibLevels,
        List<List<String>> tableRows,
        PositionDataDto positionData,
        UUID layoutId
) {
    public DrawingService.CreateDrawingCommand toCommand() {
        return toCommand(layoutId);
    }

    public DrawingService.CreateDrawingCommand toCommand(UUID fallbackLayoutId) {
        UUID effectiveLayoutId = layoutId != null ? layoutId : fallbackLayoutId;
        return new DrawingService.CreateDrawingCommand(
                symbol,
                tool,
                name,
                groupName,
                points,
                color,
                fillColor,
                fillOpacity,
                textColor,
                lineWidth,
                lineStyle,
                opacity,
                fontFamily,
                fontSize,
                textAlign,
                backgroundColor,
                borderColor,
                extendLeft,
                extendRight,
                visible,
                visibleIntervals,
                locked,
                text,
                imageUrl,
                showLabels,
                fibLevels,
                tableRows,
                positionData,
                effectiveLayoutId
        );
    }
}
