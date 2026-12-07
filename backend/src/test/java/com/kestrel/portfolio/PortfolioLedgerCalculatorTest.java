package com.kestrel.portfolio;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.portfolio.application.PortfolioLedgerCalculator;
import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.PortfolioTransactionEntity;
import com.kestrel.portfolio.domain.TransactionSide;
import com.kestrel.portfolio.domain.TransactionStatus;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PortfolioLedgerCalculatorTest {

    private static final UUID USER_ID = UUID.randomUUID();
    private static final Long SYM_NVDA = 11L;

    @Test
    void computesWeightedAverageRealizedPnlCashDividendAndResetAtZero() {
        List<PortfolioTransactionEntity> txs = List.of(
                // 1. Deposit $50,000.00
                tx(null, TransactionSide.DEPOSIT, "50000.00", "1", "0.00"),
                // 2. Buy 10 @ 100.00, fee 1.00 -> qty=10, avg=100.00, cash=48,999.00
                tx(SYM_NVDA, TransactionSide.BUY, "10", "100.00", "1.00"),
                // 3. Buy 10 @ 200.00, fee 2.00 -> qty=20, avg=150.00 (fees excluded), cash=46,997.00
                tx(SYM_NVDA, TransactionSide.BUY, "10", "200.00", "2.00"),
                // 4. Sell 5 @ 180.00, fee 1.00 -> qty=15, avg stays 150.00, realized=(180-150)*5 - 1 = +149.00, cash=47,896.00
                tx(SYM_NVDA, TransactionSide.SELL, "5", "180.00", "1.00"),
                // 5. Dividend 15 @ 2.00, fee 0 -> qty=15, avg stays 150.00, cash=47,926.00
                tx(SYM_NVDA, TransactionSide.DIVIDEND, "15", "2.00", "0.00")
        );

        PortfolioLedgerCalculator.LedgerState mid = PortfolioLedgerCalculator.compute(txs);
        assertThat(mid.cashBalance()).isEqualByComparingTo("47926.00");
        assertThat(mid.totalDeposits()).isEqualByComparingTo("50000.00");
        assertThat(mid.totalFees()).isEqualByComparingTo("4.00");
        assertThat(mid.totalRealizedPnl()).isEqualByComparingTo("149.00");

        PortfolioLedgerCalculator.PositionState posMid = mid.positions().get(SYM_NVDA);
        assertThat(posMid.quantity()).isEqualByComparingTo("15");
        assertThat(posMid.avgEntryPrice()).isEqualByComparingTo("150.00");

        // 6. Full sell of remaining 15 @ 160.00, fee 2.40 -> qty=0, avg resets to 0, realized += (160-150)*15 - 2.40 = 147.60
        List<PortfolioTransactionEntity> closedTxs = new java.util.ArrayList<>(txs);
        closedTxs.add(tx(SYM_NVDA, TransactionSide.SELL, "15", "160.00", "2.40"));
        PortfolioLedgerCalculator.LedgerState closed = PortfolioLedgerCalculator.compute(closedTxs);
        assertThat(closed.positions().get(SYM_NVDA).quantity()).isEqualByComparingTo("0");
        assertThat(closed.positions().get(SYM_NVDA).avgEntryPrice()).isEqualByComparingTo("0");
        assertThat(closed.totalRealizedPnl()).isEqualByComparingTo("296.60");
        assertThat(closed.cashBalance()).isEqualByComparingTo("50323.60");

        // 7. Re-buy 4 @ 250.00, fee 1.00 -> fresh avgEntryPrice = 250.00 (old 150.00 completely cleared)
        closedTxs.add(tx(SYM_NVDA, TransactionSide.BUY, "4", "250.00", "1.00"));
        PortfolioLedgerCalculator.LedgerState reopened = PortfolioLedgerCalculator.compute(closedTxs);
        assertThat(reopened.positions().get(SYM_NVDA).quantity()).isEqualByComparingTo("4");
        assertThat(reopened.positions().get(SYM_NVDA).avgEntryPrice()).isEqualByComparingTo("250.00");
        assertThat(reopened.cashBalance()).isEqualByComparingTo("49322.60");
    }

    @Test
    void calculatesPercentageFeeWithMinimumAndValidatesAllocationSums() {
        BigDecimal feePct = new BigDecimal("0.001");
        BigDecimal minFee = new BigDecimal("1.00");

        // Small notional $200 -> 0.1% = $0.20, minimum $1.00 applies
        assertThat(PortfolioLedgerCalculator.calculateFee(new BigDecimal("200.00"), feePct, minFee))
                .isEqualByComparingTo("1.00");

        // Larger notional $50,000 -> 0.1% = $50.00 applies
        assertThat(PortfolioLedgerCalculator.calculateFee(new BigDecimal("50000.00"), feePct, minFee))
                .isEqualByComparingTo("50.00");

        // Allocation sum <= 100 passes
        PortfolioLedgerCalculator.validateAllocationSum(List.of(
                new BigDecimal("35.00"), new BigDecimal("25.00"), new BigDecimal("40.00")));

        // Allocation sum > 100 rejected
        assertThatThrownBy(() -> PortfolioLedgerCalculator.validateAllocationSum(List.of(
                new BigDecimal("60.00"), new BigDecimal("40.01"))))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("ALLOCATION_SUM_EXCEEDED");

        // Negative allocation rejected
        assertThatThrownBy(() -> PortfolioLedgerCalculator.validateAllocationSum(List.of(new BigDecimal("-1.00"))))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_ALLOCATION_TARGET");
    }

    private static PortfolioTransactionEntity tx(
            Long symbolId,
            TransactionSide side,
            String qty,
            String price,
            String fee) {
        return PortfolioTransactionEntity.builder()
                .id(UUID.randomUUID())
                .userId(USER_ID)
                .accountType(AccountType.SIMULATED)
                .symbolId(symbolId)
                .side(side)
                .quantity(new BigDecimal(qty))
                .price(new BigDecimal(price))
                .fee(new BigDecimal(fee))
                .status(TransactionStatus.EXECUTED)
                .timestamp(Instant.now())
                .build();
    }
}
