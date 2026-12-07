package com.kestrel.drawing.domain;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class DrawingPointValidatorTest {

    @Test
    void acceptsPointsWithEpochTimePriceAndOptionalIndex() {
        List<DrawingPoint> points = List.of(
                new DrawingPoint(1764064800L, new BigDecimal("141.95")),
                new DrawingPoint(1764068400L, new BigDecimal("145.20"), 175)
        );

        assertThatCode(() -> DrawingPointValidator.validatePoints(points))
                .doesNotThrowAnyException();
    }

    @Test
    void rejectsPointWithoutTime() {
        List<DrawingPoint> points = List.of(
                new DrawingPoint(null, new BigDecimal("141.95"), 120)
        );

        assertThatThrownBy(() -> DrawingPointValidator.validatePoints(points))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("time");
    }

    @Test
    void rejectsPointWithNonPositiveTime() {
        List<DrawingPoint> points = List.of(
                new DrawingPoint(0L, new BigDecimal("141.95"), null)
        );

        assertThatThrownBy(() -> DrawingPointValidator.validatePoints(points))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("time");
    }

    @Test
    void rejectsPointWithoutPrice() {
        List<DrawingPoint> points = List.of(
                new DrawingPoint(1764064800L, null, 10)
        );

        assertThatThrownBy(() -> DrawingPointValidator.validatePoints(points))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("price");
    }

    @Test
    void rejectsEmptyPointList() {
        assertThatThrownBy(() -> DrawingPointValidator.validatePoints(List.of()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("at least one point");
    }
}
