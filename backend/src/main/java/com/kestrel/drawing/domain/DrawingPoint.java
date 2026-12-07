package com.kestrel.drawing.domain;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.math.BigDecimal;

/**
 * Persistent anchor coordinate for a chart drawing.
 * Persistence relies on epoch-second {@code time} and {@code price}; optional {@code index}
 * is accepted for transient rendering compatibility and never used as the source of truth.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record DrawingPoint(
        @NotNull(message = "Drawing point time (epoch seconds) is required")
        @Positive(message = "Drawing point time must be a positive epoch-second timestamp")
        Long time,

        @NotNull(message = "Drawing point price is required")
        BigDecimal price,

        Integer index
) {
    public DrawingPoint(Long time, BigDecimal price) {
        this(time, price, null);
    }
}
