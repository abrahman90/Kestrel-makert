package com.kestrel.drawing.application;

import com.fasterxml.jackson.annotation.JsonInclude;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record PositionStyleDto(
        String profitColor,
        String lossColor,
        String entryColor,
        Double positionSize
) {
}
