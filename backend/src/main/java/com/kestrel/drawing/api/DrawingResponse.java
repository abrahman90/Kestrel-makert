package com.kestrel.drawing.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingView;
import com.kestrel.drawing.application.FibLevelDto;
import com.kestrel.drawing.application.PositionDataDto;

import java.util.List;
import java.util.UUID;

/**
 * Matches frontend {@code ChartDrawing} in {@code src/types/market.ts}, plus {@code version}
 * for optimistic concurrency control on PATCH.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DrawingResponse(
        UUID id,
        String symbol,
        String tool,
        String category,
        String name,
        String groupName,
        List<DrawingPointDto> points,
        String color,
        String fillColor,
        Double fillOpacity,
        String textColor,
        double lineWidth,
        String lineStyle,
        double opacity,
        String fontFamily,
        Integer fontSize,
        String textAlign,
        String backgroundColor,
        String borderColor,
        Boolean extendLeft,
        Boolean extendRight,
        boolean visible,
        List<String> visibleIntervals,
        boolean locked,
        String text,
        Boolean showLabels,
        List<FibLevelDto> fibLevels,
        List<List<String>> tableRows,
        PositionDataDto positionData,
        Long version,
        UUID layoutId
) {
    public static DrawingResponse from(DrawingView v) {
        return new DrawingResponse(
                v.id(),
                v.symbol(),
                v.tool(),
                v.category(),
                v.name(),
                v.groupName(),
                v.points(),
                v.color(),
                v.fillColor(),
                v.fillOpacity(),
                v.textColor(),
                v.lineWidth(),
                v.lineStyle(),
                v.opacity(),
                v.fontFamily(),
                v.fontSize(),
                v.textAlign(),
                v.backgroundColor(),
                v.borderColor(),
                v.extendLeft(),
                v.extendRight(),
                v.visible(),
                v.visibleIntervals(),
                v.locked(),
                v.text(),
                v.showLabels(),
                v.fibLevels(),
                v.tableRows(),
                v.positionData(),
                v.version(),
                v.layoutId()
        );
    }
}
