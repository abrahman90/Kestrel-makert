package com.kestrel.portfolio.application;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.portfolio.domain.PortfolioTransactionEntity;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Pure, exact {@link BigDecimal} ledger calculator deriving holdings, weighted average entry
 * price, cash balance, total deposits, fees, and realized P&amp;L strictly from chronological
 * portfolio transactions.
 *
 * <p><strong>Accounting rules:</strong>
 * <ul>
 *   <li><strong>Weighted average cost:</strong> fees are deducted from cash and <em>excluded</em>
 *       from {@code avgEntryPrice}, so {@code avgEntryPrice = sum(buyQty * buyPrice) / openQty}.</li>
 *   <li><strong>SELL:</strong> reduces open quantity and keeps {@code avgEntryPrice} unchanged;
 *       when quantity reaches {@code 0}, {@code avgEntryPrice} resets to {@code 0}.</li>
 *   <li><strong>Realized P&amp;L:</strong> {@code (sellPrice - avgEntryPrice) * sellQty - fee}.</li>
 *   <li><strong>DIVIDEND:</strong> adds {@code qty * price - fee} to cash; never alters quantity or avgEntryPrice.</li>
 *   <li><strong>DEPOSIT:</strong> adds {@code qty * price} to cash and cumulative deposit total.</li>
 * </ul>
 */
public final class PortfolioLedgerCalculator {

    private static final BigDecimal HUNDRED = new BigDecimal("100.00");

    private PortfolioLedgerCalculator() {
    }

    public record PositionState(
            BigDecimal quantity,
            BigDecimal avgEntryPrice,
            BigDecimal realizedPnl
    ) {
        public static final PositionState EMPTY = new PositionState(BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO);
    }

    public record LedgerState(
            BigDecimal cashBalance,
            BigDecimal totalDeposits,
            BigDecimal totalFees,
            BigDecimal totalRealizedPnl,
            Map<Long, PositionState> positions
    ) {
    }

    public static LedgerState compute(List<PortfolioTransactionEntity> chronologicalTransactions) {
        BigDecimal cash = BigDecimal.ZERO;
        BigDecimal totalDeposits = BigDecimal.ZERO;
        BigDecimal totalFees = BigDecimal.ZERO;
        BigDecimal totalRealizedPnl = BigDecimal.ZERO;
        Map<Long, PositionState> positions = new LinkedHashMap<>();

        if (chronologicalTransactions != null) {
            for (PortfolioTransactionEntity tx : chronologicalTransactions) {
                BigDecimal qty = safe(tx.getQuantity());
                BigDecimal price = safe(tx.getPrice());
                BigDecimal fee = safe(tx.getFee());
                BigDecimal notional = qty.multiply(price);

                switch (tx.getSide()) {
                    case DEPOSIT -> {
                        cash = cash.add(notional);
                        totalDeposits = totalDeposits.add(notional);
                    }
                    case DIVIDEND -> {
                        cash = cash.add(notional).subtract(fee);
                        totalFees = totalFees.add(fee);
                    }
                    case BUY -> {
                        cash = cash.subtract(notional).subtract(fee);
                        totalFees = totalFees.add(fee);
                        Long symbolId = tx.getSymbolId();
                        if (symbolId != null) {
                            PositionState prev = positions.getOrDefault(symbolId, PositionState.EMPTY);
                            BigDecimal newQty = prev.quantity().add(qty);
                            BigDecimal prevCost = prev.quantity().multiply(prev.avgEntryPrice());
                            BigDecimal newAvg = newQty.compareTo(BigDecimal.ZERO) > 0
                                    ? prevCost.add(notional).divide(newQty, 8, RoundingMode.HALF_UP)
                                    : BigDecimal.ZERO;
                            positions.put(symbolId, new PositionState(newQty, newAvg, prev.realizedPnl()));
                        }
                    }
                    case SELL -> {
                        cash = cash.add(notional).subtract(fee);
                        totalFees = totalFees.add(fee);
                        Long symbolId = tx.getSymbolId();
                        if (symbolId != null) {
                            PositionState prev = positions.getOrDefault(symbolId, PositionState.EMPTY);
                            BigDecimal realized = price.subtract(prev.avgEntryPrice())
                                    .multiply(qty)
                                    .subtract(fee);
                            totalRealizedPnl = totalRealizedPnl.add(realized);
                            BigDecimal newQty = prev.quantity().subtract(qty);
                            if (newQty.compareTo(BigDecimal.ZERO) <= 0) {
                                // Position closed -> reset quantity & avgEntryPrice to 0
                                positions.put(symbolId, new PositionState(
                                        BigDecimal.ZERO, BigDecimal.ZERO, prev.realizedPnl().add(realized)));
                            } else {
                                // Partial sell -> avgEntryPrice stays unchanged
                                positions.put(symbolId, new PositionState(
                                        newQty, prev.avgEntryPrice(), prev.realizedPnl().add(realized)));
                            }
                        }
                    }
                }
            }
        }

        return new LedgerState(
                cash.setScale(2, RoundingMode.HALF_UP),
                totalDeposits.setScale(2, RoundingMode.HALF_UP),
                totalFees.setScale(2, RoundingMode.HALF_UP),
                totalRealizedPnl.setScale(2, RoundingMode.HALF_UP),
                positions
        );
    }

    public static BigDecimal calculateFee(BigDecimal notionalUsd, BigDecimal feePercent, BigDecimal minFeeUsd) {
        BigDecimal safeNotional = safe(notionalUsd).max(BigDecimal.ZERO);
        BigDecimal pct = safe(feePercent).max(BigDecimal.ZERO);
        BigDecimal minFee = safe(minFeeUsd).max(BigDecimal.ZERO).setScale(2, RoundingMode.HALF_UP);
        BigDecimal pctFee = safeNotional.multiply(pct).setScale(2, RoundingMode.HALF_UP);
        return pctFee.max(minFee);
    }

    public static void validateAllocationSum(Collection<BigDecimal> percentages) {
        BigDecimal sum = BigDecimal.ZERO;
        if (percentages != null) {
            for (BigDecimal pct : percentages) {
                if (pct == null || pct.compareTo(BigDecimal.ZERO) < 0 || pct.compareTo(HUNDRED) > 0) {
                    throw KestrelException.badRequest(
                            "INVALID_ALLOCATION_TARGET",
                            "Each allocationTargetPct must be between 0 and 100");
                }
                sum = sum.add(pct);
            }
        }
        if (sum.compareTo(HUNDRED) > 0) {
            throw KestrelException.badRequest(
                    "ALLOCATION_SUM_EXCEEDED",
                    "Sum of allocationTargetPct (" + sum.toPlainString() + "%) must not exceed 100%");
        }
    }

    private static BigDecimal safe(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
