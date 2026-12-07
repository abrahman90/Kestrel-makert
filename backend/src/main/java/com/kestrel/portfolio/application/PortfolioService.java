package com.kestrel.portfolio.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.marketdata.application.FreshQuote;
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
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.persistence.criteria.Predicate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
public class PortfolioService {

    private static final String CASH_SYMBOL = "USD";

    private final PortfolioTransactionRepository transactionRepository;
    private final PortfolioAllocationTargetRepository allocationTargetRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final MeterRegistry meterRegistry;
    private final Clock clock;

    @Autowired
    public PortfolioService(
            PortfolioTransactionRepository transactionRepository,
            PortfolioAllocationTargetRepository allocationTargetRepository,
            MarketDataQueryService marketDataQueryService,
            CurrentUser currentUser,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(transactionRepository, allocationTargetRepository, marketDataQueryService,
                currentUser, properties, meterRegistry, Clock.systemUTC());
    }

    public PortfolioService(
            PortfolioTransactionRepository transactionRepository,
            PortfolioAllocationTargetRepository allocationTargetRepository,
            MarketDataQueryService marketDataQueryService,
            CurrentUser currentUser,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            Clock clock) {
        this.transactionRepository = transactionRepository;
        this.allocationTargetRepository = allocationTargetRepository;
        this.marketDataQueryService = marketDataQueryService;
        this.currentUser = currentUser;
        this.properties = properties;
        this.meterRegistry = meterRegistry;
        this.clock = clock;
    }

    public record PlaceOrderCommand(
            String symbol,
            TransactionSide side,
            BigDecimal quantity,
            AccountType accountType
    ) {
    }

    public record DepositCommand(
            BigDecimal amount,
            AccountType accountType
    ) {
    }

    public record AllocationTargetItem(
            String symbol,
            BigDecimal allocationTargetPct
    ) {
    }

    @Transactional(readOnly = true)
    public PortfolioHoldingPageView listHoldings(String rawAccountType, int page, int size) {
        UUID userId = currentUser.id();
        List<AccountType> accountTypes = resolveAccountFilter(rawAccountType);

        List<PortfolioHoldingView> allHoldings = new ArrayList<>();
        for (AccountType accountType : accountTypes) {
            allHoldings.addAll(computeHoldingsForAccount(userId, accountType));
        }

        int safePage = Math.max(0, page);
        int maxSize = Math.max(1, properties.getPortfolio().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxSize);
        int total = allHoldings.size();
        int totalPages = total == 0 ? 0 : (int) Math.ceil((double) total / safeSize);
        int fromIdx = safePage * safeSize;
        List<PortfolioHoldingView> slice = fromIdx >= total
                ? List.of()
                : allHoldings.subList(fromIdx, Math.min(fromIdx + safeSize, total));

        return new PortfolioHoldingPageView(slice, safePage, safeSize, total, totalPages);
    }

    @Transactional(readOnly = true)
    public PortfolioTransactionPageView listTransactions(
            String rawAccountType,
            String rawSymbol,
            int page,
            int size) {
        UUID userId = currentUser.id();
        AccountType accountType = parseOptionalAccountType(rawAccountType);

        int safePage = Math.max(0, page);
        int maxSize = Math.max(1, properties.getPortfolio().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxSize);

        Long filterSymbolId = null;
        boolean filterCashOnly = false;
        if (rawSymbol != null && !rawSymbol.isBlank()) {
            String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
            if (CASH_SYMBOL.equals(normalized)) {
                filterCashOnly = true;
            } else {
                Map<String, SymbolRef> found = marketDataQueryService.findActiveSymbolsByCodes(List.of(normalized));
                SymbolRef ref = found.get(normalized);
                if (ref == null) {
                    return new PortfolioTransactionPageView(List.of(), safePage, safeSize, 0, 0);
                }
                filterSymbolId = ref.id();
            }
        }

        final AccountType finalAccount = accountType;
        final Long finalSymbolId = filterSymbolId;
        final boolean finalCashOnly = filterCashOnly;

        Specification<PortfolioTransactionEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.equal(root.get("userId"), userId));
            if (finalAccount != null) {
                predicates.add(cb.equal(root.get("accountType"), finalAccount));
            }
            if (finalCashOnly) {
                predicates.add(cb.isNull(root.get("symbolId")));
            } else if (finalSymbolId != null) {
                predicates.add(cb.equal(root.get("symbolId"), finalSymbolId));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        PageRequest pageable = PageRequest.of(
                safePage, safeSize, Sort.by(Sort.Direction.DESC, "timestamp").and(Sort.by(Sort.Direction.DESC, "id")));
        Page<PortfolioTransactionEntity> result = transactionRepository.findAll(spec, pageable);

        List<Long> symbolIds = result.getContent().stream()
                .map(PortfolioTransactionEntity::getSymbolId)
                .filter(id -> id != null)
                .distinct()
                .toList();
        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(symbolIds);

        List<PortfolioTransactionView> views = result.getContent().stream()
                .map(tx -> toTransactionView(tx, symbolRefs))
                .toList();

        return new PortfolioTransactionPageView(
                views,
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional(readOnly = true)
    public PortfolioCashView getCash(String rawAccountType) {
        UUID userId = currentUser.id();
        AccountType accountType = parseAccountTypeOrDefault(rawAccountType, AccountType.SIMULATED);
        List<PortfolioTransactionEntity> txs =
                transactionRepository.findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(userId, accountType);
        PortfolioLedgerCalculator.LedgerState ledger = PortfolioLedgerCalculator.compute(txs);
        return new PortfolioCashView(accountType, ledger.cashBalance());
    }

    @Transactional(readOnly = true)
    public PortfolioSummaryView getSummary(String rawAccountType) {
        UUID userId = currentUser.id();
        AccountType accountType = parseAccountTypeOrDefault(rawAccountType, AccountType.SIMULATED);
        List<PortfolioTransactionEntity> txs =
                transactionRepository.findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(userId, accountType);
        PortfolioLedgerCalculator.LedgerState ledger = PortfolioLedgerCalculator.compute(txs);

        List<Long> openSymbolIds = ledger.positions().entrySet().stream()
                .filter(e -> e.getValue().quantity().compareTo(BigDecimal.ZERO) > 0)
                .map(Map.Entry::getKey)
                .toList();
        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(openSymbolIds);

        BigDecimal marketValue = BigDecimal.ZERO;
        BigDecimal costBasis = BigDecimal.ZERO;
        for (Long symbolId : openSymbolIds) {
            PortfolioLedgerCalculator.PositionState pos = ledger.positions().get(symbolId);
            SymbolRef ref = symbolRefs.get(symbolId);
            if (ref == null) {
                continue;
            }
            BigDecimal currentPrice = marketDataQueryService.getCurrentPrice(ref.symbol());
            marketValue = marketValue.add(pos.quantity().multiply(currentPrice));
            costBasis = costBasis.add(pos.quantity().multiply(pos.avgEntryPrice()));
        }

        BigDecimal marketValueRounded = marketValue.setScale(2, RoundingMode.HALF_UP);
        BigDecimal unrealizedPnl = marketValue.subtract(costBasis).setScale(2, RoundingMode.HALF_UP);
        BigDecimal totalEquity = ledger.cashBalance().add(marketValueRounded).setScale(2, RoundingMode.HALF_UP);

        return new PortfolioSummaryView(
                accountType,
                ledger.cashBalance(),
                marketValueRounded,
                totalEquity,
                unrealizedPnl,
                ledger.totalRealizedPnl(),
                ledger.totalFees()
        );
    }

    @Transactional
    public PortfolioTransactionView placeOrder(PlaceOrderCommand cmd, String rawIdempotencyKey) {
        UUID userId = currentUser.id();
        AccountType accountType = cmd.accountType() == null ? AccountType.SIMULATED : cmd.accountType();
        if (accountType == AccountType.REAL) {
            recordOrderRejected("real_account_read_only");
            throw KestrelException.forbidden(
                    "REAL_ACCOUNT_READ_ONLY",
                    "Real portfolio accounts are read-only; paper orders are only allowed on Simulated accounts");
        }
        if (cmd.side() != TransactionSide.BUY && cmd.side() != TransactionSide.SELL) {
            recordOrderRejected("invalid_side");
            throw KestrelException.badRequest("INVALID_ORDER_SIDE", "Order side must be 'Buy' or 'Sell'");
        }
        BigDecimal maxQty = properties.getPortfolio().getMaxOrderQuantity();
        if (cmd.quantity() == null || cmd.quantity().compareTo(BigDecimal.ZERO) <= 0
                || cmd.quantity().compareTo(maxQty) > 0) {
            recordOrderRejected("invalid_quantity");
            throw KestrelException.badRequest(
                    "INVALID_QUANTITY",
                    "Order quantity must be greater than 0 and at most " + maxQty.toPlainString());
        }

        String idempotencyKey = sanitizeIdempotencyKey(rawIdempotencyKey);

        // Acquire per-user transaction-scoped lock BEFORE reading cash/holdings or idempotency state
        transactionRepository.acquireUserTransactionLock("portfolio:" + userId);

        if (idempotencyKey != null) {
            Optional<PortfolioTransactionEntity> existing =
                    transactionRepository.findByUserIdAndIdempotencyKey(userId, idempotencyKey);
            if (existing.isPresent()) {
                return toTransactionViewSingle(existing.get());
            }
        }

        enforceDailyTransactionLimit(userId);

        SymbolRef sym = marketDataQueryService.requireSymbol(cmd.symbol());
        if (!sym.active()) {
            recordOrderRejected("inactive_symbol");
            throw KestrelException.badRequest("INACTIVE_SYMBOL", "Symbol is inactive: " + sym.symbol());
        }

        Instant now = clock.instant();
        FreshQuote quote = requireFreshQuote(sym.symbol(), now);
        BigDecimal executionPrice = cmd.side() == TransactionSide.BUY ? quote.ask() : quote.bid();
        if (executionPrice == null || executionPrice.compareTo(BigDecimal.ZERO) <= 0) {
            recordOrderRejected("invalid_quote");
            throw KestrelException.badRequest("QUOTE_UNAVAILABLE", "No valid bid/ask quote available for " + sym.symbol());
        }

        BigDecimal notional = cmd.quantity().multiply(executionPrice);
        BigDecimal fee = PortfolioLedgerCalculator.calculateFee(
                notional,
                properties.getPortfolio().getFeePercent(),
                properties.getPortfolio().getMinFeeUsd()
        );

        List<PortfolioTransactionEntity> history =
                transactionRepository.findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(userId, AccountType.SIMULATED);
        PortfolioLedgerCalculator.LedgerState ledger = PortfolioLedgerCalculator.compute(history);

        if (cmd.side() == TransactionSide.BUY) {
            BigDecimal requiredCash = notional.add(fee).setScale(2, RoundingMode.HALF_UP);
            if (requiredCash.compareTo(ledger.cashBalance()) > 0) {
                recordOrderRejected("insufficient_cash");
                throw KestrelException.badRequest(
                        "INSUFFICIENT_CASH",
                        "Order total ($" + requiredCash.toPlainString()
                                + ") exceeds available Simulated cash ($" + ledger.cashBalance().toPlainString() + ")");
            }
        } else {
            PortfolioLedgerCalculator.PositionState pos =
                    ledger.positions().getOrDefault(sym.id(), PortfolioLedgerCalculator.PositionState.EMPTY);
            if (cmd.quantity().compareTo(pos.quantity()) > 0) {
                recordOrderRejected("insufficient_holdings");
                throw KestrelException.badRequest(
                        "INSUFFICIENT_HOLDINGS",
                        "Cannot sell " + cmd.quantity().stripTrailingZeros().toPlainString()
                                + " " + sym.symbol() + "; current Simulated holding is "
                                + pos.quantity().stripTrailingZeros().toPlainString());
            }
        }

        PortfolioTransactionEntity saved = transactionRepository.saveAndFlush(
                PortfolioTransactionEntity.builder()
                        .userId(userId)
                        .accountType(AccountType.SIMULATED)
                        .symbolId(sym.id())
                        .side(cmd.side())
                        .quantity(cmd.quantity())
                        .price(executionPrice)
                        .fee(fee)
                        .status(TransactionStatus.EXECUTED)
                        .idempotencyKey(idempotencyKey)
                        .timestamp(now)
                        .build());

        meterRegistry.counter("kestrel.portfolio.orders.placed", "side", cmd.side().name().toLowerCase(Locale.ROOT))
                .increment();
        log.info("AUDIT portfolio_order userId={} txId={} account={} side={} symbol={} qty={} price={} fee={}",
                userId, saved.getId(), saved.getAccountType(), saved.getSide(), sym.symbol(),
                saved.getQuantity().toPlainString(), saved.getPrice().toPlainString(), saved.getFee().toPlainString());

        return toTransactionView(saved, Map.of(sym.id(), sym));
    }

    @Transactional
    public PortfolioTransactionView deposit(DepositCommand cmd, String rawIdempotencyKey) {
        UUID userId = currentUser.id();
        AccountType accountType = cmd.accountType() == null ? AccountType.SIMULATED : cmd.accountType();
        if (accountType == AccountType.REAL) {
            throw KestrelException.forbidden(
                    "REAL_ACCOUNT_READ_ONLY",
                    "Real portfolio accounts are read-only; deposits are only allowed on Simulated accounts");
        }
        BigDecimal maxSingle = properties.getPortfolio().getMaxSingleDepositUsd();
        if (cmd.amount() == null || cmd.amount().compareTo(BigDecimal.ZERO) <= 0
                || cmd.amount().compareTo(maxSingle) > 0) {
            throw KestrelException.badRequest(
                    "INVALID_DEPOSIT_AMOUNT",
                    "Deposit amount must be greater than 0 and at most $" + maxSingle.toPlainString());
        }

        String idempotencyKey = sanitizeIdempotencyKey(rawIdempotencyKey);
        transactionRepository.acquireUserTransactionLock("portfolio:" + userId);

        if (idempotencyKey != null) {
            Optional<PortfolioTransactionEntity> existing =
                    transactionRepository.findByUserIdAndIdempotencyKey(userId, idempotencyKey);
            if (existing.isPresent()) {
                return toTransactionViewSingle(existing.get());
            }
        }

        enforceDailyTransactionLimit(userId);

        List<PortfolioTransactionEntity> history =
                transactionRepository.findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(userId, AccountType.SIMULATED);
        PortfolioLedgerCalculator.LedgerState ledger = PortfolioLedgerCalculator.compute(history);

        BigDecimal maxTotal = properties.getPortfolio().getMaxTotalDepositsUsd();
        if (ledger.totalDeposits().add(cmd.amount()).compareTo(maxTotal) > 0) {
            throw KestrelException.badRequest(
                    "MAX_TOTAL_DEPOSITS_EXCEEDED",
                    "Cumulative Simulated deposits cannot exceed $" + maxTotal.toPlainString());
        }

        BigDecimal normalizedAmount = cmd.amount().setScale(2, RoundingMode.HALF_UP);
        PortfolioTransactionEntity saved = transactionRepository.saveAndFlush(
                PortfolioTransactionEntity.builder()
                        .userId(userId)
                        .accountType(AccountType.SIMULATED)
                        .symbolId(null)
                        .side(TransactionSide.DEPOSIT)
                        .quantity(normalizedAmount)
                        .price(BigDecimal.ONE)
                        .fee(BigDecimal.ZERO)
                        .status(TransactionStatus.EXECUTED)
                        .idempotencyKey(idempotencyKey)
                        .timestamp(clock.instant())
                        .build());

        log.info("AUDIT portfolio_deposit userId={} txId={} account=SIMULATED amount={}",
                userId, saved.getId(), normalizedAmount.toPlainString());

        return toTransactionView(saved, Map.of());
    }

    @Transactional
    public List<AllocationTargetItem> replaceAllocationTargets(
            AccountType rawAccountType,
            List<AllocationTargetItem> items) {
        UUID userId = currentUser.id();
        AccountType accountType = rawAccountType == null ? AccountType.SIMULATED : rawAccountType;
        List<AllocationTargetItem> safeItems = items == null ? List.of() : items;

        PortfolioLedgerCalculator.validateAllocationSum(
                safeItems.stream().map(AllocationTargetItem::allocationTargetPct).toList());

        Set<String> seenSymbols = new LinkedHashSet<>();
        List<String> normalizedSymbols = new ArrayList<>(safeItems.size());
        for (AllocationTargetItem item : safeItems) {
            if (item == null || item.symbol() == null || item.symbol().isBlank()) {
                throw KestrelException.badRequest("INVALID_SYMBOL", "Allocation target symbol must not be blank");
            }
            String code = item.symbol().trim().toUpperCase(Locale.ROOT);
            if (!seenSymbols.add(code)) {
                throw KestrelException.badRequest("DUPLICATE_SYMBOL", "Duplicate symbol in allocation targets: " + code);
            }
            normalizedSymbols.add(code);
        }

        Map<String, SymbolRef> resolved = marketDataQueryService.findActiveSymbolsByCodes(normalizedSymbols);
        for (String code : normalizedSymbols) {
            if (!resolved.containsKey(code)) {
                throw KestrelException.badRequest("UNKNOWN_SYMBOL", "Unknown or inactive symbol: " + code);
            }
        }

        transactionRepository.acquireUserTransactionLock("portfolio:" + userId);
        allocationTargetRepository.deleteByIdUserIdAndIdAccountType(userId, accountType);
        allocationTargetRepository.flush();

        List<PortfolioAllocationTargetEntity> entities = new ArrayList<>(safeItems.size());
        List<AllocationTargetItem> response = new ArrayList<>(safeItems.size());
        for (int i = 0; i < safeItems.size(); i++) {
            String code = normalizedSymbols.get(i);
            SymbolRef ref = resolved.get(code);
            BigDecimal pct = safeItems.get(i).allocationTargetPct().setScale(2, RoundingMode.HALF_UP);
            entities.add(PortfolioAllocationTargetEntity.builder()
                    .id(new PortfolioAllocationTargetId(userId, accountType, ref.id()))
                    .allocationTargetPct(pct)
                    .build());
            response.add(new AllocationTargetItem(ref.symbol(), pct));
        }
        allocationTargetRepository.saveAll(entities);
        allocationTargetRepository.flush();
        return response;
    }

    private List<PortfolioHoldingView> computeHoldingsForAccount(UUID userId, AccountType accountType) {
        List<PortfolioTransactionEntity> txs =
                transactionRepository.findByUserIdAndAccountTypeOrderByTimestampAscIdAsc(userId, accountType);
        PortfolioLedgerCalculator.LedgerState ledger = PortfolioLedgerCalculator.compute(txs);

        Map<Long, BigDecimal> targetBySymbol = new HashMap<>();
        for (PortfolioAllocationTargetEntity target :
                allocationTargetRepository.findByIdUserIdAndIdAccountType(userId, accountType)) {
            targetBySymbol.put(target.getId().getSymbolId(), target.getAllocationTargetPct());
        }

        List<Long> openSymbolIds = ledger.positions().entrySet().stream()
                .filter(e -> e.getValue().quantity().compareTo(BigDecimal.ZERO) > 0)
                .map(Map.Entry::getKey)
                .toList();
        if (openSymbolIds.isEmpty()) {
            return List.of();
        }

        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(openSymbolIds);
        List<PortfolioHoldingView> holdings = new ArrayList<>(openSymbolIds.size());
        for (Long symbolId : openSymbolIds) {
            SymbolRef ref = symbolRefs.get(symbolId);
            if (ref == null) {
                continue;
            }
            PortfolioLedgerCalculator.PositionState pos = ledger.positions().get(symbolId);
            UUID stableId = UUID.nameUUIDFromBytes(
                    (userId + ":" + accountType.name() + ":" + symbolId).getBytes(StandardCharsets.UTF_8));
            holdings.add(new PortfolioHoldingView(
                    stableId,
                    ref.symbol(),
                    accountType,
                    pos.quantity().stripTrailingZeros(),
                    pos.avgEntryPrice().setScale(Math.max(2, ref.decimals()), RoundingMode.HALF_UP),
                    targetBySymbol.getOrDefault(symbolId, BigDecimal.ZERO)
            ));
        }
        return holdings;
    }

    private FreshQuote requireFreshQuote(String symbol, Instant now) {
        FreshQuote quote = marketDataQueryService.getLiveQuote(symbol).orElseThrow(() -> {
            recordOrderRejected("quote_unavailable");
            return KestrelException.badRequest(
                    "QUOTE_UNAVAILABLE", "No fresh live quote available for " + symbol + "; retry shortly");
        });
        long maxAgeSeconds = Math.max(1L, properties.getPortfolio().getMaxQuoteAgeSeconds());
        long ageSeconds = Duration.between(quote.timestamp(), now).getSeconds();
        if (ageSeconds > maxAgeSeconds) {
            recordOrderRejected("stale_quote");
            throw KestrelException.badRequest(
                    "STALE_QUOTE",
                    "Live quote for " + symbol + " is stale (" + ageSeconds + "s old; max " + maxAgeSeconds + "s)");
        }
        return quote;
    }

    private void enforceDailyTransactionLimit(UUID userId) {
        int maxPerDay = Math.max(1, properties.getPortfolio().getMaxTransactionsPerDay());
        Instant startOfUtcDay = LocalDate.now(clock.withZone(ZoneOffset.UTC))
                .atStartOfDay(ZoneOffset.UTC)
                .toInstant();
        long todayCount = transactionRepository.countByUserIdAndTimestampGreaterThanEqual(userId, startOfUtcDay);
        if (todayCount >= maxPerDay) {
            recordOrderRejected("daily_limit_exceeded");
            throw KestrelException.tooManyRequests(
                    "Maximum of " + maxPerDay + " portfolio transactions per day reached");
        }
    }

    private PortfolioTransactionView toTransactionViewSingle(PortfolioTransactionEntity tx) {
        Map<Long, SymbolRef> refs = tx.getSymbolId() == null
                ? Map.of()
                : marketDataQueryService.findSymbolsByIds(List.of(tx.getSymbolId()));
        return toTransactionView(tx, refs);
    }

    private PortfolioTransactionView toTransactionView(
            PortfolioTransactionEntity tx,
            Map<Long, SymbolRef> symbolRefs) {
        String symbolCode = tx.getSymbolId() == null
                ? CASH_SYMBOL
                : (symbolRefs.containsKey(tx.getSymbolId())
                        ? symbolRefs.get(tx.getSymbolId()).symbol()
                        : String.valueOf(tx.getSymbolId()));
        BigDecimal totalUsd = tx.getQuantity().multiply(tx.getPrice()).setScale(2, RoundingMode.HALF_UP);
        return new PortfolioTransactionView(
                tx.getId(),
                tx.getTimestamp(),
                tx.getAccountType(),
                symbolCode,
                tx.getSide(),
                tx.getQuantity().stripTrailingZeros(),
                tx.getPrice().stripTrailingZeros(),
                totalUsd,
                tx.getFee().setScale(2, RoundingMode.HALF_UP),
                tx.getStatus()
        );
    }

    private static List<AccountType> resolveAccountFilter(String rawAccountType) {
        AccountType parsed = parseOptionalAccountType(rawAccountType);
        return parsed == null ? List.of(AccountType.REAL, AccountType.SIMULATED) : List.of(parsed);
    }

    private static AccountType parseOptionalAccountType(String raw) {
        if (raw == null || raw.isBlank() || "All".equalsIgnoreCase(raw.trim())) {
            return null;
        }
        try {
            return AccountType.fromString(raw.trim());
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_ACCOUNT_TYPE", ex.getMessage());
        }
    }

    private static AccountType parseAccountTypeOrDefault(String raw, AccountType fallback) {
        AccountType parsed = parseOptionalAccountType(raw);
        return parsed == null ? fallback : parsed;
    }

    private static String sanitizeIdempotencyKey(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.replaceAll("[\\p{Cntrl}]", "").trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        if (trimmed.length() > 128) {
            throw KestrelException.badRequest(
                    "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key header exceeds maximum length of 128 characters");
        }
        return trimmed;
    }

    private void recordOrderRejected(String reason) {
        meterRegistry.counter("kestrel.portfolio.orders.rejected", "reason", reason).increment();
    }
}
