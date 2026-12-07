package com.kestrel.drawing.application;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/**
 * Matches frontend {@code DrawingTemplateConfig} in {@code src/types/market.ts}.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DrawingTemplateConfigDto(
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
        Boolean showLabels,
        List<FibLevelDto> fibLevels,
        List<String> visibleIntervals,
        PositionStyleDto positionStyle
) {
}
