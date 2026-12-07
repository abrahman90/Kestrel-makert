package com.kestrel.drawing.domain;

import java.util.List;

/**
 * Validates that every persisted drawing point contains epoch-second {@code time} (&gt; 0)
 * and a non-null {@code price}, with {@code index} treated as optional.
 */
public final class DrawingPointValidator {

    private DrawingPointValidator() {
    }

    public static void validatePoints(List<DrawingPoint> points) {
        if (points == null || points.isEmpty()) {
            throw new IllegalArgumentException("Drawing must contain at least one point");
        }
        for (int i = 0; i < points.size(); i++) {
            DrawingPoint pt = points.get(i);
            if (pt == null) {
                throw new IllegalArgumentException("Drawing point at index " + i + " must not be null");
            }
            if (pt.time() == null || pt.time() <= 0L) {
                throw new IllegalArgumentException(
                        "Drawing point at index " + i + " must have a positive epoch-second time");
            }
            if (pt.price() == null) {
                throw new IllegalArgumentException(
                        "Drawing point at index " + i + " must have a non-null price");
            }
        }
    }
}
