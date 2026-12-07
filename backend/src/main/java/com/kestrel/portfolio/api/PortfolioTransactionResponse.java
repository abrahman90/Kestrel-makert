package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioTransactionView;
import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.TransactionSide;
import com.kestrel.portfolio.domain.TransactionStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * Matches frontend {@code PortfolioTransaction} in {@code src/types/market.ts} field-for-field.
 */
public record PortfolioTransactionResponse(
        UUID id,
        Instant timestamp,
        AccountType accountType,
        String symbol,
        TransactionSide side,
        BigDecimal quantity,
        BigDecimal price,
        BigDecimal totalUsd,
        BigDecimal feeUsd,
        TransactionStatus status
) {
    public static PortfolioTransactionResponse from(PortfolioTransactionView v) {
        return new PortfolioTransactionResponse(
                v.id(),
                v.timestamp(),
                v.accountType(),
                v.symbol(),
                v.side(),
                v.quantity(),
                v.price(),
                v.totalUsd(),
                v.feeUsd(),
                v.status()
        );
    }
}
