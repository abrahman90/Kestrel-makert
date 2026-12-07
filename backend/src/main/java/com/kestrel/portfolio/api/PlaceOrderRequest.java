package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioService;
import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.TransactionSide;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.math.BigDecimal;

/**
 * Paper-trading order request. Any client-supplied {@code price} is intentionally ignored;
 * execution price is always sourced server-side from the fresh Redis quote (ask for Buy, bid for Sell).
 */
public record PlaceOrderRequest(
        @NotBlank(message = "symbol is required")
        String symbol,

        @NotNull(message = "side is required")
        TransactionSide side,

        @NotNull(message = "quantity is required")
        @Positive(message = "quantity must be greater than 0")
        BigDecimal quantity,

        AccountType accountType,

        BigDecimal price
) {
    public PortfolioService.PlaceOrderCommand toCommand() {
        return new PortfolioService.PlaceOrderCommand(symbol, side, quantity, accountType);
    }
}
