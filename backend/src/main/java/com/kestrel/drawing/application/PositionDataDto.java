package com.kestrel.drawing.application;

import com.fasterxml.jackson.annotation.JsonInclude;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record PositionDataDto(
        double entryPrice,
        double takeProfit,
        double stopLoss,
        Long startTime,
        Long endTime,
        Integer startIndex,
        Integer endIndex,
        double positionSize,
        String profitColor,
        String lossColor,
        String entryColor
) {
}
