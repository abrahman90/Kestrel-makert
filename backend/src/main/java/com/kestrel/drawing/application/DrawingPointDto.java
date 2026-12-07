package com.kestrel.drawing.application;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.math.BigDecimal;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record DrawingPointDto(
        Long time,
        BigDecimal price,
        Integer index
) {
    public DrawingPointDto(Long time, BigDecimal price) {
        this(time, price, null);
    }
}
