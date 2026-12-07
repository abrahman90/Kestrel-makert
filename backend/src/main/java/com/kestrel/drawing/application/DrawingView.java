package com.kestrel.drawing.application;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;
import java.util.UUID;

/**
 * Application-layer flat view matching frontend {@code ChartDrawing} in {@code src/types/market.ts},
 * plus {@code version} for optimistic concurrency control on PATCH.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DrawingView(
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
    public DrawingView(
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
            Long version) {
        this(id, symbol, tool, category, name, groupName, points, color, fillColor, fillOpacity, textColor,
                lineWidth, lineStyle, opacity, fontFamily, fontSize, textAlign, backgroundColor, borderColor,
                extendLeft, extendRight, visible, visibleIntervals, locked, text, showLabels, fibLevels,
                tableRows, positionData, version, null);
    }
}
