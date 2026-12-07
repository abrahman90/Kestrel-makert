package com.kestrel.portfolio.application;

import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;

public record PortfolioSummaryView(
        AccountType accountType,
        BigDecimal cashUsd,
        BigDecimal marketValueUsd,
        BigDecimal totalEquityUsd,
        BigDecimal unrealizedPnlUsd,
        BigDecimal realizedPnlUsd,
        BigDecimal totalFeesUsd
) {
}
