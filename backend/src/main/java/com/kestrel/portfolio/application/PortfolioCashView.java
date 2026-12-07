package com.kestrel.portfolio.application;

import com.kestrel.portfolio.domain.AccountType;

import java.math.BigDecimal;

public record PortfolioCashView(
        AccountType accountType,
        BigDecimal cashUsd
) {
}
