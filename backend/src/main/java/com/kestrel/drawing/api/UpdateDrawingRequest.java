package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.drawing.application.FibLevelDto;
import com.kestrel.drawing.application.PositionDataDto;

import java.util.List;

public record UpdateDrawingRequest(
        String name,
        String groupName,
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
        Long version
) {
    public DrawingService.UpdateDrawingCommand toCommand(Long resolvedVersion) {
        return new DrawingService.UpdateDrawingCommand(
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
                resolvedVersion
        );
    }
}
