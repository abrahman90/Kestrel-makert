package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioHoldingView;
import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * Matches frontend {@code PortfolioHolding} in {@code src/types/market.ts} field-for-field.
 */
public record PortfolioHoldingResponse(
        UUID id,
        String symbol,
        AccountType accountType,
        BigDecimal quantity,
        BigDecimal avgEntryPrice,
        BigDecimal allocationTargetPct
) {
    public static PortfolioHoldingResponse from(PortfolioHoldingView v) {
        return new PortfolioHoldingResponse(
                v.id(),
                v.symbol(),
                v.accountType(),
                v.quantity(),
                v.avgEntryPrice(),
                v.allocationTargetPct()
        );
    }
}
