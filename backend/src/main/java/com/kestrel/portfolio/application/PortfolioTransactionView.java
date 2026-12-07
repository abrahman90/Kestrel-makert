package com.kestrel.portfolio.application;

import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.TransactionSide;
import com.kestrel.portfolio.domain.TransactionStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record PortfolioTransactionView(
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
}
