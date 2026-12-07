package com.kestrel.alert.engine;

import com.kestrel.alert.domain.AlertCondition;

import java.math.BigDecimal;

/**
 * Pure, deterministic alert condition evaluator.
 *
 * <ul>
 *   <li>{@code CROSSES_ABOVE} ("Crossing Up"): {@code previousPrice < target <= currentPrice}</li>
 *   <li>{@code CROSSES_BELOW} ("Crossing Down"): {@code previousPrice > target >= currentPrice}</li>
 *   <li>{@code CROSSING} ("Crossing"): either {@code CROSSES_ABOVE} or {@code CROSSES_BELOW}</li>
 *   <li>{@code GREATER_THAN} ("Greater Than"): {@code currentPrice > target}</li>
 *   <li>{@code LESS_THAN} ("Less Than"): {@code currentPrice < target}</li>
 * </ul>
 */
public final class AlertConditionEvaluator {

    private AlertConditionEvaluator() {
    }

    public static boolean matches(
            AlertCondition condition,
            BigDecimal previousPrice,
            BigDecimal currentPrice,
            BigDecimal targetPrice) {
        if (condition == null || currentPrice == null || targetPrice == null) {
            return false;
        }
        return switch (condition) {
            case CROSSES_ABOVE -> previousPrice != null
                    && previousPrice.compareTo(targetPrice) < 0
                    && currentPrice.compareTo(targetPrice) >= 0;
            case CROSSES_BELOW -> previousPrice != null
                    && previousPrice.compareTo(targetPrice) > 0
                    && currentPrice.compareTo(targetPrice) <= 0;
            case CROSSING -> matches(AlertCondition.CROSSES_ABOVE, previousPrice, currentPrice, targetPrice)
                    || matches(AlertCondition.CROSSES_BELOW, previousPrice, currentPrice, targetPrice);
            case GREATER_THAN -> currentPrice.compareTo(targetPrice) > 0;
            case LESS_THAN -> currentPrice.compareTo(targetPrice) < 0;
        };
    }
}
