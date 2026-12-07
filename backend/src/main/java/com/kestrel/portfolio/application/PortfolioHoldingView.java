package com.kestrel.portfolio.application;

import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;
import java.util.UUID;

public record PortfolioHoldingView(
        UUID id,
        String symbol,
        AccountType accountType,
        BigDecimal quantity,
        BigDecimal avgEntryPrice,
        BigDecimal allocationTargetPct
) {
}
