package com.kestrel.portfolio.api;

import com.kestrel.portfolio.application.PortfolioService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/portfolio")
@RequiredArgsConstructor
@Tag(name = "Portfolio", description = "Paper-trading portfolio ledger (Simulated writes only; Real read-only)")
public class PortfolioController {

    private final PortfolioService portfolioService;

    @GetMapping("/holdings")
    @Operation(summary = "Compute current holdings and weighted average entry prices from transaction history")
    public PortfolioHoldingPageResponse listHoldings(
            @RequestParam(value = "accountType", required = false) String accountType,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return PortfolioHoldingPageResponse.from(portfolioService.listHoldings(accountType, page, size));
    }

    @GetMapping("/transactions")
    @Operation(summary = "List authenticated user's portfolio transactions (newest first, paginated)")
    public PortfolioTransactionPageResponse listTransactions(
            @RequestParam(value = "accountType", required = false) String accountType,
            @RequestParam(value = "symbol", required = false) String symbol,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return PortfolioTransactionPageResponse.from(
                portfolioService.listTransactions(accountType, symbol, page, size));
    }

    @PostMapping("/orders")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Execute a Simulated paper-trading Buy or Sell order using fresh server-side bid/ask")
    public PortfolioTransactionResponse placeOrder(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody PlaceOrderRequest request) {
        return PortfolioTransactionResponse.from(portfolioService.placeOrder(request.toCommand(), idempotencyKey));
    }

    @PostMapping("/deposits")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Deposit virtual USD cash into the Simulated paper-trading account")
    public PortfolioTransactionResponse deposit(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody DepositRequest request) {
        return PortfolioTransactionResponse.from(portfolioService.deposit(request.toCommand(), idempotencyKey));
    }

    @GetMapping("/cash")
    @Operation(summary = "Get available cash balance computed from ledger transactions")
    public PortfolioCashResponse getCash(
            @RequestParam(value = "accountType", required = false) String accountType) {
        return PortfolioCashResponse.from(portfolioService.getCash(accountType));
    }

    @GetMapping("/summary")
    @Operation(summary = "Get computed portfolio valuation summary (cash, market value, unrealized & realized P&L)")
    public PortfolioSummaryResponse getSummary(
            @RequestParam(value = "accountType", required = false) String accountType) {
        return PortfolioSummaryResponse.from(portfolioService.getSummary(accountType));
    }

    @PutMapping("/allocation-targets")
    @Operation(summary = "Replace allocationTargetPct entries for an account type (sum must not exceed 100%)")
    public List<AllocationTargetResponse> replaceAllocationTargets(
            @Valid @RequestBody AllocationTargetsRequest request) {
        return portfolioService.replaceAllocationTargets(request.accountType(), request.toItems()).stream()
                .map(AllocationTargetResponse::from)
                .toList();
    }
}
