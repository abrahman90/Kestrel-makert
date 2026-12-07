package com.kestrel.portfolio.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.PortfolioAllocationTargetEntity;
import com.kestrel.portfolio.domain.PortfolioAllocationTargetId;
import com.kestrel.portfolio.domain.PortfolioAllocationTargetRepository;
import com.kestrel.portfolio.domain.PortfolioTransactionEntity;
import com.kestrel.portfolio.domain.PortfolioTransactionRepository;
import com.kestrel.portfolio.domain.TransactionSide;
import com.kestrel.portfolio.domain.TransactionStatus;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAuthSnapshot;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Repeatable dev-only portfolio seeder (never loaded in production).
 * Seeds transactions and allocation targets for the demo user so computed holdings match
 * {@code INITIAL_HOLDINGS} in {@code src/data/mockMarketData.ts} exactly.
 */
@Slf4j
@Component
@Profile("dev")
@Order(3)
@RequiredArgsConstructor
public class DevPortfolioSeeder implements ApplicationRunner {

    private final KestrelProperties properties;
    private final UserAccountService userAccountService;
    private final MarketDataQueryService marketDataQueryService;
    private final PortfolioTransactionRepository transactionRepository;
    private final PortfolioAllocationTargetRepository allocationTargetRepository;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (!properties.getDevSeed().isEnabled()) {
            return;
        }
        String email = properties.getDevSeed().getDemoUserEmail();
        if (email == null || email.isBlank()) {
            return;
        }

        Optional<UserAuthSnapshot> maybeDemo = userAccountService.findAuthByEmail(email);
        if (maybeDemo.isEmpty()) {
            return;
        }
        UUID userId = maybeDemo.get().id();
        if (transactionRepository.countByUserId(userId) > 0) {
            return;
        }

        Map<String, SymbolRef> symbols = marketDataQueryService.findActiveSymbolsByCodes(List.of(
                "NVDA", "AAPL", "MSFT", "XAU/USD", "BTC/USD", "ETH/USD", "SPX", "SOL/USD", "AMZN"
        ));

        List<PortfolioTransactionEntity> txs = new ArrayList<>();
        List<PortfolioAllocationTargetEntity> targets = new ArrayList<>();

        // --- REAL ACCOUNT HOLDINGS (computed from transactions -> exact match with mockMarketData.ts) ---
        // NVDA: 240 @ 118.40 (target 30%)
        addTx(txs, userId, AccountType.REAL, symbols, "NVDA", TransactionSide.BUY, "200", "114.80", "4.50", TransactionStatus.SETTLED, "2026-10-10T14:00:00Z");
        addTx(txs, userId, AccountType.REAL, symbols, "NVDA", TransactionSide.BUY, "40", "136.40", "2.15", TransactionStatus.SETTLED, "2026-11-24T15:42:00Z");
        addTarget(targets, userId, AccountType.REAL, symbols, "NVDA", "30.00");

        // AAPL: 145 @ 204.20 + dividend (target 25%)
        addTx(txs, userId, AccountType.REAL, symbols, "AAPL", TransactionSide.BUY, "145", "204.20", "3.00", TransactionStatus.SETTLED, "2026-10-12T15:00:00Z");
        addTx(txs, userId, AccountType.REAL, symbols, "AAPL", TransactionSide.DIVIDEND, "145", "0.25", "0.00", TransactionStatus.SETTLED, "2026-11-15T09:45:00Z");
        addTarget(targets, userId, AccountType.REAL, symbols, "AAPL", "25.00");

        // MSFT: buy 77 @ 398.50, sell 15 @ 422.80 -> remaining 62 @ 398.50 (target 20%)
        addTx(txs, userId, AccountType.REAL, symbols, "MSFT", TransactionSide.BUY, "77", "398.50", "3.20", TransactionStatus.SETTLED, "2026-10-15T13:00:00Z");
        addTx(txs, userId, AccountType.REAL, symbols, "MSFT", TransactionSide.SELL, "15", "422.80", "2.40", TransactionStatus.SETTLED, "2026-11-12T13:22:00Z");
        addTarget(targets, userId, AccountType.REAL, symbols, "MSFT", "20.00");

        // XAU/USD: 10 @ 2410.00 (6 @ 2291.33333333 + 4 @ 2588.00 -> weighted avg 2410.00; target 15%)
        addTx(txs, userId, AccountType.REAL, symbols, "XAU/USD", TransactionSide.BUY, "6", "2291.33333333", "3.50", TransactionStatus.SETTLED, "2026-10-18T12:00:00Z");
        addTx(txs, userId, AccountType.REAL, symbols, "XAU/USD", TransactionSide.BUY, "4", "2588.00", "4.50", TransactionStatus.SETTLED, "2026-11-20T14:05:00Z");
        addTarget(targets, userId, AccountType.REAL, symbols, "XAU/USD", "15.00");

        // BTC/USD: 0.35 @ 74200.00 (target 10%)
        addTx(txs, userId, AccountType.REAL, symbols, "BTC/USD", TransactionSide.BUY, "0.35", "74200.00", "9.50", TransactionStatus.SETTLED, "2026-10-20T16:00:00Z");
        addTarget(targets, userId, AccountType.REAL, symbols, "BTC/USD", "10.00");

        // --- SIMULATED ACCOUNT HOLDINGS (funded by initial $300,000 USD deposit) ---
        txs.add(PortfolioTransactionEntity.builder()
                .userId(userId)
                .accountType(AccountType.SIMULATED)
                .symbolId(null)
                .side(TransactionSide.DEPOSIT)
                .quantity(new BigDecimal("300000.00"))
                .price(BigDecimal.ONE)
                .fee(BigDecimal.ZERO)
                .status(TransactionStatus.EXECUTED)
                .timestamp(Instant.parse("2026-10-01T09:00:00Z"))
                .build());

        // BTC/USD: 0.80 @ 78631.25 + 0.45 @ 89100.00 = 1.25 @ 82400.00 (target 35%)
        addTx(txs, userId, AccountType.SIMULATED, symbols, "BTC/USD", TransactionSide.BUY, "0.80", "78631.25", "18.00", TransactionStatus.EXECUTED, "2026-10-05T10:00:00Z");
        addTx(txs, userId, AccountType.SIMULATED, symbols, "BTC/USD", TransactionSide.BUY, "0.45", "89100.00", "12.00", TransactionStatus.EXECUTED, "2026-11-18T11:30:00Z");
        addTarget(targets, userId, AccountType.SIMULATED, symbols, "BTC/USD", "35.00");

        // ETH/USD: 14 @ 2940.00 (target 20%)
        addTx(txs, userId, AccountType.SIMULATED, symbols, "ETH/USD", TransactionSide.BUY, "14", "2940.00", "10.00", TransactionStatus.EXECUTED, "2026-10-08T11:00:00Z");
        addTarget(targets, userId, AccountType.SIMULATED, symbols, "ETH/USD", "20.00");

        // SPX: 12 @ 5720.00 (target 25%)
        addTx(txs, userId, AccountType.SIMULATED, symbols, "SPX", TransactionSide.BUY, "12", "5720.00", "12.00", TransactionStatus.EXECUTED, "2026-10-12T14:00:00Z");
        addTarget(targets, userId, AccountType.SIMULATED, symbols, "SPX", "25.00");

        // SOL/USD: 100 @ 176.50 + 80 @ 221.50 = 180 @ 196.50 (target 12%)
        addTx(txs, userId, AccountType.SIMULATED, symbols, "SOL/USD", TransactionSide.BUY, "100", "176.50", "8.00", TransactionStatus.EXECUTED, "2026-10-14T15:00:00Z");
        addTx(txs, userId, AccountType.SIMULATED, symbols, "SOL/USD", TransactionSide.BUY, "80", "221.50", "8.86", TransactionStatus.EXECUTED, "2026-11-22T10:18:00Z");
        addTarget(targets, userId, AccountType.SIMULATED, symbols, "SOL/USD", "12.00");

        // AMZN: 120 @ 189.00 (target 8%)
        addTx(txs, userId, AccountType.SIMULATED, symbols, "AMZN", TransactionSide.BUY, "120", "189.00", "5.00", TransactionStatus.EXECUTED, "2026-10-18T16:00:00Z");
        addTarget(targets, userId, AccountType.SIMULATED, symbols, "AMZN", "8.00");

        transactionRepository.saveAll(txs);
        allocationTargetRepository.saveAll(targets);
        log.info("Seeded {} dev portfolio transactions and {} allocation targets for demo user {}",
                txs.size(), targets.size(), email);
    }

    private static void addTx(
            List<PortfolioTransactionEntity> list,
            UUID userId,
            AccountType accountType,
            Map<String, SymbolRef> symbols,
            String code,
            TransactionSide side,
            String qty,
            String price,
            String fee,
            TransactionStatus status,
            String isoTimestamp) {
        SymbolRef ref = symbols.get(code);
        if (ref == null) {
            return;
        }
        list.add(PortfolioTransactionEntity.builder()
                .userId(userId)
                .accountType(accountType)
                .symbolId(ref.id())
                .side(side)
                .quantity(new BigDecimal(qty))
                .price(new BigDecimal(price))
                .fee(new BigDecimal(fee))
                .status(status)
                .timestamp(Instant.parse(isoTimestamp))
                .build());
    }

    private static void addTarget(
            List<PortfolioAllocationTargetEntity> list,
            UUID userId,
            AccountType accountType,
            Map<String, SymbolRef> symbols,
            String code,
            String pct) {
        SymbolRef ref = symbols.get(code);
        if (ref == null) {
            return;
        }
        list.add(PortfolioAllocationTargetEntity.builder()
                .id(new PortfolioAllocationTargetId(userId, accountType, ref.id()))
                .allocationTargetPct(new BigDecimal(pct))
                .build());
    }
}
