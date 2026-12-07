package com.kestrel.news.application;

import com.kestrel.common.config.ApiKeyValidator;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.logging.CorrelationIdFilter;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsProviderState;
import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubNewsClient;
import com.kestrel.news.provider.FinnhubNewsMapper;
import com.kestrel.news.provider.FinnhubRawNewsItem;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.kestrel.watchlist.application.WatchlistService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Background news ingestion & retention orchestrator for Finnhub.
 * <p>
 * User requests NEVER call Finnhub directly; this service fetches incrementally on a schedule
 * within the configured {@link FinnhubRequestBudgetManager} and {@link FinnhubCircuitBreaker}
 * and upserts sanitized records into PostgreSQL.
 */
@Slf4j
@Service
public class NewsSyncService {

    private static final List<String> TRACKED_CATEGORIES = List.of(
            "Macro", "Forex", "Crypto", "Stocks", "Indices", "Commodities");

    public record EligibilityResult(
            boolean syncAllowed,
            NewsProviderState state,
            String reason
    ) {
    }

    public record SyncSummary(
            String outcome,
            int fetched,
            int inserted,
            int updated,
            int skipped,
            Map<String, Integer> skippedByReason
    ) {
        public SyncSummary(String outcome, int fetched, int inserted, int updated, int skipped) {
            this(outcome, fetched, inserted, updated, skipped, Map.of());
        }
    }

    private final KestrelProperties properties;
    private final Environment environment;
    private final FinnhubNewsClient finnhubClient;
    private final FinnhubRequestBudgetManager budgetManager;
    private final FinnhubCircuitBreaker circuitBreaker;
    private final NewsSyncPersistenceHelper persistenceHelper;
    private final MarketDataQueryService marketDataQueryService;
    private final WatchlistService watchlistService;
    private final MeterRegistry meterRegistry;
    private final Clock clock;

    private final Timer syncDurationTimer;
    private final Counter itemsFetchedCounter;
    private final Counter itemsInsertedCounter;
    private final Counter itemsUpdatedCounter;
    private final Counter retentionDeletedCounter;

    private final AtomicReference<NewsProviderState> providerState = new AtomicReference<>(NewsProviderState.SEED);
    private final AtomicReference<Instant> lastSyncAt = new AtomicReference<>(null);
    private final AtomicReference<String> lastErrorCategory = new AtomicReference<>("NONE");
    private final AtomicInteger lastSyncInserted = new AtomicInteger(0);
    private final AtomicInteger lastSyncUpdated = new AtomicInteger(0);
    private final AtomicReference<Map<String, Integer>> lastSyncSkippedByReason = new AtomicReference<>(Map.of());
    private final AtomicBoolean syncInProgress = new AtomicBoolean(false);
    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);
    private final AtomicInteger companyRotationCursor = new AtomicInteger(0);
    private final Map<String, AtomicLong> categoryArticleCounts = new ConcurrentHashMap<>();
    private final Map<String, Instant> companyNewsLastSyncedAt = new ConcurrentHashMap<>();
    private final AtomicReference<Instant> authBlockedUntil = new AtomicReference<>(null);

    @Autowired
    public NewsSyncService(
            KestrelProperties properties,
            Environment environment,
            FinnhubNewsClient finnhubClient,
            FinnhubRequestBudgetManager budgetManager,
            FinnhubCircuitBreaker circuitBreaker,
            NewsSyncPersistenceHelper persistenceHelper,
            MarketDataQueryService marketDataQueryService,
            WatchlistService watchlistService,
            MeterRegistry meterRegistry) {
        this(
                properties, environment, finnhubClient, budgetManager, circuitBreaker,
                persistenceHelper, marketDataQueryService, watchlistService, meterRegistry, Clock.systemUTC()
        );
    }

    public NewsSyncService(
            KestrelProperties properties,
            Environment environment,
            FinnhubNewsClient finnhubClient,
            FinnhubRequestBudgetManager budgetManager,
            FinnhubCircuitBreaker circuitBreaker,
            NewsSyncPersistenceHelper persistenceHelper,
            MarketDataQueryService marketDataQueryService,
            WatchlistService watchlistService,
            MeterRegistry meterRegistry,
            Clock clock) {
        this.properties = properties;
        this.environment = environment;
        this.finnhubClient = finnhubClient;
        this.budgetManager = budgetManager;
        this.circuitBreaker = circuitBreaker;
        this.persistenceHelper = persistenceHelper;
        this.marketDataQueryService = marketDataQueryService;
        this.watchlistService = watchlistService;
        this.meterRegistry = meterRegistry;
        this.clock = clock != null ? clock : Clock.systemUTC();

        this.syncDurationTimer = Timer.builder("kestrel.news.sync.duration")
                .description("Duration of a Finnhub news sync cycle")
                .register(meterRegistry);
        this.itemsFetchedCounter = Counter.builder("kestrel.news.sync.items.fetched")
                .description("Total news items fetched from Finnhub")
                .register(meterRegistry);
        this.itemsInsertedCounter = Counter.builder("kestrel.news.sync.items.inserted")
                .description("Total Finnhub news items inserted into PostgreSQL")
                .register(meterRegistry);
        this.itemsUpdatedCounter = Counter.builder("kestrel.news.sync.items.updated")
                .description("Total existing Finnhub news items updated in PostgreSQL")
                .register(meterRegistry);
        this.retentionDeletedCounter = Counter.builder("kestrel.news.retention.deleted")
                .description("Total expired provider news articles deleted by the retention job")
                .register(meterRegistry);

        // 0=DISABLED, 1=SEED, 2=ACTIVE, 3=DEGRADED (allows Prometheus rules to stay silent when <= 1)
        Gauge.builder("kestrel.news.provider.state", this, NewsSyncService::stateMetricCode)
                .description("News provider state (0=DISABLED, 1=SEED, 2=ACTIVE, 3=DEGRADED)")
                .register(meterRegistry);
        Gauge.builder("kestrel.news.sync.last_success.age_seconds", this, NewsSyncService::secondsSinceLastSuccess)
                .description("Seconds elapsed since the last successful Finnhub news sync (0 when DISABLED/SEED)")
                .register(meterRegistry);

        for (String cat : TRACKED_CATEGORIES) {
            AtomicLong gaugeBacking = new AtomicLong(0L);
            categoryArticleCounts.put(cat, gaugeBacking);
            Gauge.builder("kestrel.news.articles.count", gaugeBacking, AtomicLong::get)
                    .tag("category", cat)
                    .description("Stored news article count by category")
                    .register(meterRegistry);
        }
    }

    @PostConstruct
    void initializeState() {
        evaluateEligibilityAndLog();
        refreshCategoryCountGauges();
    }

    @PreDestroy
    public void gracefulShutdown() {
        shuttingDown.set(true);
        if (syncInProgress.get()) {
            log.info("Graceful shutdown: waiting for active news sync item to finish cleanly");
            long deadlineMs = System.currentTimeMillis() + 5_000L;
            while (syncInProgress.get() && System.currentTimeMillis() < deadlineMs) {
                try {
                    Thread.sleep(50L);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
    }

    public boolean isShuttingDown() {
        return shuttingDown.get();
    }

    /**
     * Centralized eligibility check for Finnhub/seed news rules across {@code dev} and {@code prod}.
     * Never fails startup — degrades cleanly to {@code DISABLED} when credentials are absent/placeholder,
     * when {@code redistribution-allowed=false} in {@code prod}, or when seed mode is requested in {@code prod}.
     */
    public static EligibilityResult evaluateProviderEligibility(
            KestrelProperties.News newsProps,
            boolean isProdProfile) {
        String configured = newsProps.getProvider();
        String provider = (configured == null || configured.isBlank())
                ? "database"
                : configured.trim().toLowerCase(Locale.ROOT);

        if ("database".equals(provider)) {
            if (isProdProfile) {
                return new EligibilityResult(
                        false,
                        NewsProviderState.DISABLED,
                        "Seed news is disabled in prod profile");
            }
            return new EligibilityResult(false, NewsProviderState.SEED, "Database/seed news mode active");
        }

        if (!NewsArticleEntity.PROVIDER_FINNHUB.equals(provider)) {
            return new EligibilityResult(
                    false,
                    NewsProviderState.DISABLED,
                    "News provider '" + provider + "' is disabled");
        }

        String apiKey = newsProps.getFinnhub().getApiKey();
        ApiKeyValidator.ValidationResult keyValidation = ApiKeyValidator.validateApiKey("FINNHUB_API_KEY", apiKey);
        if (!keyValidation.valid()) {
            return new EligibilityResult(
                    false,
                    NewsProviderState.DISABLED,
                    keyValidation.diagnostic());
        }

        if (isProdProfile && !newsProps.isRedistributionAllowed()) {
            return new EligibilityResult(
                    false,
                    NewsProviderState.DISABLED,
                    "kestrel.news.redistribution-allowed is false in prod profile");
        }

        return new EligibilityResult(true, NewsProviderState.ACTIVE, "Eligible");
    }

    @Scheduled(fixedDelayString = "${kestrel.news.finnhub.sync-interval-ms:300000}", initialDelayString = "15000")
    public void scheduledSync() {
        if (shuttingDown.get() || !isFinnhubConfigured() || !properties.getNews().getFinnhub().isSyncEnabled()) {
            return;
        }
        long maxJitter = Math.max(0L, properties.getNews().getFinnhub().getSyncJitterMaxMs());
        if (maxJitter > 0) {
            try {
                Thread.sleep(ThreadLocalRandom.current().nextLong(0L, maxJitter));
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return;
            }
        }
        if (shuttingDown.get()) {
            return;
        }
        syncOnce();
    }

    /**
     * Admin manual sync trigger: enforces provider eligibility (409), single-flight lock (409),
     * and request budget availability (429), then executes through the same budget manager and
     * circuit breaker as the scheduled job.
     */
    public SyncSummary triggerManualSync() {
        EligibilityResult eligibility = evaluateEligibilityAndLogResult();
        if (!eligibility.syncAllowed()) {
            throw new KestrelException(
                    HttpStatus.CONFLICT,
                    "NEWS_PROVIDER_DISABLED",
                    "Cannot trigger news sync: " + eligibility.reason());
        }
        if (syncInProgress.get()) {
            throw new KestrelException(
                    HttpStatus.CONFLICT,
                    "NEWS_SYNC_ALREADY_RUNNING",
                    "A Finnhub news sync cycle is already running");
        }
        if (budgetManager.remainingThisMinute() <= 0 || budgetManager.remainingToday() <= 0) {
            lastErrorCategory.set("BUDGET_EXHAUSTED");
            recordRunOutcome("budget_exhausted");
            throw new KestrelException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "FINNHUB_BUDGET_EXHAUSTED",
                    "Finnhub request budget is empty; retry after the minute or UTC daily window resets");
        }
        SyncSummary summary = syncOnce();
        if ("already_running".equals(summary.outcome())) {
            throw new KestrelException(
                    HttpStatus.CONFLICT,
                    "NEWS_SYNC_ALREADY_RUNNING",
                    "A Finnhub news sync cycle is already running");
        }
        if ("budget_exhausted".equals(summary.outcome()) && summary.fetched() == 0) {
            throw new KestrelException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "FINNHUB_BUDGET_EXHAUSTED",
                    "Finnhub request budget is empty; retry after the minute or UTC daily window resets");
        }
        return summary;
    }

    /**
     * Executes a single incremental sync cycle against Finnhub (market categories + bounded
     * rotating company news symbols). Safe to invoke directly from tests or operational triggers.
     */
    public SyncSummary syncOnce() {
        if (shuttingDown.get()) {
            return new SyncSummary("shutting_down", 0, 0, 0, 0);
        }
        if (!evaluateEligibilityAndLog()) {
            recordRunOutcome("disabled");
            return new SyncSummary("disabled", 0, 0, 0, 0);
        }

        if (!syncInProgress.compareAndSet(false, true)) {
            return new SyncSummary("already_running", 0, 0, 0, 0);
        }

        String previousMdc = MDC.get(CorrelationIdFilter.MDC_KEY);
        boolean setJobMdc = (previousMdc == null || previousMdc.isBlank());
        if (setJobMdc) {
            MDC.put(CorrelationIdFilter.MDC_KEY, "job-news-sync-" + UUID.randomUUID().toString().substring(0, 8));
        }

        Timer.Sample sample = Timer.start(meterRegistry);
        int fetched = 0;
        int inserted = 0;
        int updated = 0;
        int skipped = 0;
        int succeededRequests = 0;
        int failedRequests = 0;
        int skippedRecentSymbols = 0;
        Set<Long> seenProviderIdsThisCycle = new HashSet<>();
        Map<String, Integer> skippedByReason = new LinkedHashMap<>();
        boolean hadError = false;
        boolean hadSuccess = false;
        boolean budgetExhausted = false;

        try {
            Instant now = clock.instant();
            Instant blockedUntil = authBlockedUntil.get();
            if (blockedUntil != null && now.isBefore(blockedUntil)) {
                providerState.set(NewsProviderState.DEGRADED);
                lastErrorCategory.set("AUTHENTICATION_FAILED");
                recordRunOutcome("auth_paused");
                log.warn("Skipping Finnhub news sync cycle: provider=finnhub status=AUTHENTICATION_FAILED nextRetryAt={}",
                        blockedUntil);
                return new SyncSummary("auth_paused", 0, 0, 0, 0);
            }

            if (!circuitBreaker.allowRequest()) {
                providerState.set(NewsProviderState.DEGRADED);
                lastErrorCategory.set("CIRCUIT_OPEN");
                recordRunOutcome("circuit_open");
                log.warn("Skipping Finnhub news sync cycle because circuit breaker is OPEN");
                return new SyncSummary("circuit_open", 0, 0, 0, 0);
            }

            // Active symbols only: deactivated symbols are automatically excluded from matching & company sync
            List<SymbolRef> activeSymbols = marketDataQueryService.listAllActiveSymbolRefs();
            Map<String, SymbolRef> activeByCode = new LinkedHashMap<>();
            for (SymbolRef ref : activeSymbols) {
                activeByCode.put(ref.symbol().toUpperCase(Locale.ROOT), ref);
            }

            // 1. Market news per configured category using incremental minId
            List<String> categories = properties.getNews().getFinnhub().getCategories();
            if (categories != null) {
                for (String rawCategory : categories) {
                    if (shuttingDown.get()) {
                        break;
                    }
                    if (rawCategory == null || rawCategory.isBlank()) {
                        continue;
                    }
                    String category = rawCategory.trim().toLowerCase(Locale.ROOT);
                    if (!circuitBreaker.allowRequest()) {
                        hadError = true;
                        lastErrorCategory.set("CIRCUIT_OPEN");
                        break;
                    }
                    if (!budgetManager.tryAcquire()) {
                        budgetExhausted = true;
                        lastErrorCategory.set("BUDGET_EXHAUSTED");
                        log.info("Finnhub request budget exhausted during market news sync; skipping remaining cycle");
                        break;
                    }

                    String syncKey = "finnhub:market:" + category;
                    long lastMinId = persistenceHelper.loadLastMinId(syncKey);

                    try {
                        FinnhubNewsClient.FetchBatchResult batch = finnhubClient.fetchMarketNews(category, lastMinId);
                        circuitBreaker.recordSuccess();
                        authBlockedUntil.set(null);
                        hadSuccess = true;
                        succeededRequests++;

                        int batchMalformed = batch.malformedCount();
                        if (batchMalformed > 0) {
                            skipped += batchMalformed;
                            skippedByReason.merge("malformed", batchMalformed, Integer::sum);
                            recordSkipped("malformed", batchMalformed);
                        }

                        long maxSeenId = lastMinId;
                        for (FinnhubRawNewsItem item : batch.items()) {
                            if (shuttingDown.get()) {
                                break;
                            }
                            fetched++;
                            itemsFetchedCounter.increment();
                            if (item.id() > maxSeenId) {
                                maxSeenId = item.id();
                            }
                            if (!seenProviderIdsThisCycle.add(item.id())) {
                                skipped++;
                                skippedByReason.merge("duplicate_in_cycle", 1, Integer::sum);
                                recordSkipped("duplicate_in_cycle", 1);
                                continue;
                            }
                            ProcessItemResult itemRes = processOneItem(item, category, null, activeByCode, now);
                            inserted += itemRes.inserted();
                            updated += itemRes.updated();
                            skipped += itemRes.skipped();
                            if (itemRes.skipReason() != null) {
                                skippedByReason.merge(itemRes.skipReason(), 1, Integer::sum);
                            }
                        }

                        persistenceHelper.saveMinId(syncKey, NewsArticleEntity.PROVIDER_FINNHUB, maxSeenId, now);
                    } catch (FinnhubNewsClient.FinnhubClientException ex) {
                        hadError = true;
                        failedRequests++;
                        lastErrorCategory.set(ex.getErrorCategory());
                        if (ex.isAuthError()) {
                            long authCooldownSec = Math.max(30L, properties.getNews().getFinnhub().getAuthFailureCooldownSeconds());
                            authBlockedUntil.set(now.plusSeconds(authCooldownSec));
                        }
                        if (!ex.isRateLimited()) {
                            circuitBreaker.recordFailure();
                        }
                        log.warn("Finnhub market news fetch failed: provider=finnhub category={} httpStatus={} errorCategory={}",
                                category, ex.getStatusCode(), ex.getErrorCategory());
                        if (ex.isRateLimited() || ex.isAuthError()) {
                            break;
                        }
                    }
                }
            }

            // 2. Bounded, rotating company news for active STOCK + watchlisted symbols (skip recently synced symbols)
            if (!shuttingDown.get() && !budgetExhausted && authBlockedUntil.get() == null
                    && circuitBreaker.allowRequest()
                    && properties.getNews().getFinnhub().isCompanyNewsEnabled()) {
                List<String> candidateSymbols = selectCompanyNewsSymbols(activeSymbols);
                long minRefreshSec = Math.max(0L, properties.getNews().getFinnhub().getCompanyNewsMinRefreshSeconds());
                List<String> dueSymbols = new ArrayList<>(candidateSymbols.size());
                for (String sym : candidateSymbols) {
                    Instant lastSymSync = companyNewsLastSyncedAt.get(sym);
                    if (minRefreshSec > 0 && lastSymSync != null
                            && Duration.between(lastSymSync, now).getSeconds() < minRefreshSec) {
                        skippedRecentSymbols++;
                        continue;
                    }
                    dueSymbols.add(sym);
                }

                List<String> batchSymbols = nextRotatingBatch(
                        dueSymbols, properties.getNews().getFinnhub().getCompanyNewsBatchPerCycle());

                int lookbackDays = Math.max(1, properties.getNews().getFinnhub().getCompanyNewsLookbackDays());
                LocalDate toDate = LocalDate.ofInstant(now, ZoneOffset.UTC);
                LocalDate fromDate = toDate.minusDays(lookbackDays);

                for (String symbol : batchSymbols) {
                    if (shuttingDown.get()) {
                        break;
                    }
                    if (!circuitBreaker.allowRequest()) {
                        hadError = true;
                        lastErrorCategory.set("CIRCUIT_OPEN");
                        break;
                    }
                    if (!budgetManager.tryAcquire()) {
                        budgetExhausted = true;
                        lastErrorCategory.set("BUDGET_EXHAUSTED");
                        log.info("Finnhub request budget exhausted during company news sync; skipping remaining cycle");
                        break;
                    }

                    try {
                        FinnhubNewsClient.FetchBatchResult batch = finnhubClient.fetchCompanyNews(symbol, fromDate, toDate);
                        circuitBreaker.recordSuccess();
                        authBlockedUntil.set(null);
                        companyNewsLastSyncedAt.put(symbol, now);
                        hadSuccess = true;
                        succeededRequests++;

                        if (batch.malformedCount() > 0) {
                            skipped += batch.malformedCount();
                            skippedByReason.merge("malformed", batch.malformedCount(), Integer::sum);
                            recordSkipped("malformed", batch.malformedCount());
                        }
                        for (FinnhubRawNewsItem item : batch.items()) {
                            if (shuttingDown.get()) {
                                break;
                            }
                            fetched++;
                            itemsFetchedCounter.increment();
                            if (!seenProviderIdsThisCycle.add(item.id())) {
                                skipped++;
                                skippedByReason.merge("duplicate_in_cycle", 1, Integer::sum);
                                recordSkipped("duplicate_in_cycle", 1);
                                continue;
                            }
                            ProcessItemResult itemRes = processOneItem(item, null, symbol, activeByCode, now);
                            inserted += itemRes.inserted();
                            updated += itemRes.updated();
                            skipped += itemRes.skipped();
                            if (itemRes.skipReason() != null) {
                                skippedByReason.merge(itemRes.skipReason(), 1, Integer::sum);
                            }
                        }
                    } catch (FinnhubNewsClient.FinnhubClientException ex) {
                        hadError = true;
                        failedRequests++;
                        lastErrorCategory.set(ex.getErrorCategory());
                        if (ex.isAuthError()) {
                            long authCooldownSec = Math.max(30L, properties.getNews().getFinnhub().getAuthFailureCooldownSeconds());
                            authBlockedUntil.set(now.plusSeconds(authCooldownSec));
                        }
                        if (!ex.isRateLimited()) {
                            circuitBreaker.recordFailure();
                        }
                        log.warn("Finnhub company news fetch failed: provider=finnhub symbol={} httpStatus={} errorCategory={}",
                                symbol, ex.getStatusCode(), ex.getErrorCategory());
                        if (ex.isRateLimited() || ex.isAuthError()) {
                            break;
                        }
                    }
                }
            }

            String outcome;
            if (shuttingDown.get()) {
                outcome = "aborted_shutdown";
            } else if (hadError && !hadSuccess) {
                providerState.set(NewsProviderState.DEGRADED);
                outcome = "failed";
            } else if (budgetExhausted && !hadSuccess) {
                outcome = "budget_exhausted";
            } else if (hadError || circuitBreaker.currentState() == FinnhubCircuitBreaker.State.OPEN) {
                providerState.set(NewsProviderState.DEGRADED);
                lastSyncAt.set(now);
                outcome = "partial";
            } else {
                providerState.set(NewsProviderState.ACTIVE);
                lastSyncAt.set(now);
                if (!budgetExhausted) {
                    lastErrorCategory.set("NONE");
                }
                outcome = budgetExhausted ? "budget_exhausted" : "success";
            }

            lastSyncInserted.set(inserted);
            lastSyncUpdated.set(updated);
            lastSyncSkippedByReason.set(Collections.unmodifiableMap(new LinkedHashMap<>(skippedByReason)));

            recordRunOutcome(outcome);
            refreshCategoryCountGauges();
            log.info("Finnhub news sync finished: provider=finnhub outcome={} requestsSucceeded={} requestsFailed={} skippedRecentSymbols={} fetched={} inserted={} updated={} skipped={} budgetMinRem={} errorCategory={}",
                    outcome, succeededRequests, failedRequests, skippedRecentSymbols,
                    fetched, inserted, updated, skipped, budgetManager.remainingThisMinute(), lastErrorCategory.get());
            return new SyncSummary(outcome, fetched, inserted, updated, skipped, lastSyncSkippedByReason.get());
        } finally {
            sample.stop(syncDurationTimer);
            syncInProgress.set(false);
            if (setJobMdc) {
                MDC.remove(CorrelationIdFilter.MDC_KEY);
            }
        }
    }

    @Scheduled(fixedDelayString = "${kestrel.news.retention-cleanup-interval-ms:21600000}")
    public int pruneExpiredProviderNews() {
        if (shuttingDown.get()) {
            return 0;
        }
        String previousMdc = MDC.get(CorrelationIdFilter.MDC_KEY);
        boolean setJobMdc = (previousMdc == null || previousMdc.isBlank());
        if (setJobMdc) {
            MDC.put(CorrelationIdFilter.MDC_KEY, "job-news-retention-" + UUID.randomUUID().toString().substring(0, 8));
        }
        try {
            int retentionDays = Math.max(1, properties.getNews().getRetentionDays());
            int deleted = persistenceHelper.pruneExpiredProviderNews(retentionDays, clock.instant());
            if (deleted > 0) {
                retentionDeletedCounter.increment(deleted);
                log.info("Pruned {} provider news articles older than {} days (seed articles preserved)",
                        deleted, retentionDays);
                refreshCategoryCountGauges();
            }
            return deleted;
        } finally {
            if (setJobMdc) {
                MDC.remove(CorrelationIdFilter.MDC_KEY);
            }
        }
    }

    public NewsStatusView getOperationalStatus() {
        evaluateEligibilityAndLogQuiet();
        String configuredProvider = normalizedProviderName();
        long itemCount = persistenceHelper.countTotalArticles();
        return new NewsStatusView(
                configuredProvider,
                providerState.get().name(),
                lastSyncAt.get(),
                itemCount,
                properties.getNews().getAttribution(),
                properties.getNews().getDisclaimer()
        );
    }

    public AdminNewsStatusView getAdminOperationalStatus() {
        evaluateEligibilityAndLogQuiet();
        String configuredProvider = normalizedProviderName();
        Map<String, Long> byCategory = persistenceHelper.countArticlesByCategory();
        long itemCount = byCategory.values().stream().mapToLong(Long::longValue).sum();
        return new AdminNewsStatusView(
                configuredProvider,
                providerState.get().name(),
                lastSyncAt.get(),
                itemCount,
                properties.getNews().getAttribution(),
                properties.getNews().getDisclaimer(),
                budgetManager.remainingThisMinute(),
                budgetManager.remainingToday(),
                circuitBreaker.currentState().name(),
                lastErrorCategory.get(),
                lastSyncInserted.get(),
                lastSyncUpdated.get(),
                lastSyncSkippedByReason.get(),
                byCategory
        );
    }

    public List<String> selectCompanyNewsSymbols(List<SymbolRef> activeSymbols) {
        int cap = Math.max(1, properties.getNews().getFinnhub().getCompanyNewsSymbolCap());
        Set<Long> watchlistedIds = watchlistService.findAllWatchlistedSymbolIds();
        Set<String> selected = new LinkedHashSet<>();

        for (SymbolRef ref : activeSymbols) {
            if (selected.size() >= cap) {
                break;
            }
            if (ref.category() == AssetClass.STOCK && watchlistedIds.contains(ref.id())) {
                selected.add(ref.symbol());
            }
        }
        for (SymbolRef ref : activeSymbols) {
            if (selected.size() >= cap) {
                break;
            }
            if (ref.category() == AssetClass.STOCK) {
                selected.add(ref.symbol());
            }
        }
        for (SymbolRef ref : activeSymbols) {
            if (selected.size() >= cap) {
                break;
            }
            if (watchlistedIds.contains(ref.id()) && !ref.symbol().contains("/")) {
                selected.add(ref.symbol());
            }
        }
        return List.copyOf(selected);
    }

    private List<String> nextRotatingBatch(List<String> candidates, int batchSize) {
        if (candidates.isEmpty()) {
            return List.of();
        }
        int safeBatch = Math.min(candidates.size(), Math.max(1, batchSize));
        int start = Math.floorMod(companyRotationCursor.getAndAdd(safeBatch), candidates.size());
        List<String> slice = new ArrayList<>(safeBatch);
        for (int i = 0; i < safeBatch; i++) {
            slice.add(candidates.get((start + i) % candidates.size()));
        }
        return slice;
    }

    private record ProcessItemResult(int inserted, int updated, int skipped, String skipReason) {
    }

    private ProcessItemResult processOneItem(
            FinnhubRawNewsItem item,
            String requestedCategory,
            String companySymbolOverride,
            Map<String, SymbolRef> activeByCode,
            Instant now) {
        try {
            FinnhubNewsMapper.MappingResult mapped = FinnhubNewsMapper.map(
                    item, requestedCategory, companySymbolOverride, activeByCode, properties.getNews(), now);
            if (!mapped.isAccepted()) {
                recordSkipped(mapped.skipReason(), 1);
                return new ProcessItemResult(0, 0, 1, mapped.skipReason());
            }

            NewsSyncPersistenceHelper.UpsertOutcome outcome = persistenceHelper.upsertFinnhubArticle(
                    mapped.article(), now, properties.getNews().getDedupWindowMinutes());
            return switch (outcome) {
                case INSERTED -> {
                    itemsInsertedCounter.increment();
                    yield new ProcessItemResult(1, 0, 0, null);
                }
                case UPDATED -> {
                    itemsUpdatedCounter.increment();
                    yield new ProcessItemResult(0, 1, 0, null);
                }
                case DUPLICATE_ID -> {
                    recordSkipped("duplicate_id", 1);
                    yield new ProcessItemResult(0, 0, 1, "duplicate_id");
                }
                case DUPLICATE_HEADLINE -> {
                    recordSkipped("duplicate_headline", 1);
                    yield new ProcessItemResult(0, 0, 1, "duplicate_headline");
                }
            };
        } catch (Exception ex) {
            recordSkipped("error", 1);
            log.warn("Skipped Finnhub item id={} due to processing error: {}", item.id(), ex.getClass().getSimpleName());
            return new ProcessItemResult(0, 0, 1, "error");
        }
    }

    private boolean evaluateEligibilityAndLog() {
        return evaluateEligibilityAndLogResult().syncAllowed();
    }

    private EligibilityResult evaluateEligibilityAndLogResult() {
        boolean isProd = environment.acceptsProfiles(Profiles.of("prod"));
        EligibilityResult result = evaluateProviderEligibility(properties.getNews(), isProd);
        if (!result.syncAllowed()) {
            providerState.set(result.state());
            if (isFinnhubConfigured()) {
                log.warn("Finnhub news sync disabled: {}. Serving existing database articles only.", result.reason());
            }
        }
        return result;
    }

    private void evaluateEligibilityAndLogQuiet() {
        boolean isProd = environment.acceptsProfiles(Profiles.of("prod"));
        EligibilityResult result = evaluateProviderEligibility(properties.getNews(), isProd);
        if (!result.syncAllowed()) {
            providerState.set(result.state());
        } else if (providerState.get() == NewsProviderState.SEED || providerState.get() == NewsProviderState.DISABLED) {
            providerState.set(NewsProviderState.ACTIVE);
        }
    }

    private double stateMetricCode() {
        return switch (providerState.get()) {
            case DISABLED -> 0.0;
            case SEED -> 1.0;
            case ACTIVE -> 2.0;
            case DEGRADED -> 3.0;
        };
    }

    private double secondsSinceLastSuccess() {
        NewsProviderState state = providerState.get();
        if (state == NewsProviderState.DISABLED || state == NewsProviderState.SEED) {
            return 0.0;
        }
        Instant last = lastSyncAt.get();
        if (last == null) {
            return 0.0;
        }
        return Math.max(0.0, Duration.between(last, clock.instant()).toSeconds());
    }

    private boolean isFinnhubConfigured() {
        return NewsArticleEntity.PROVIDER_FINNHUB.equals(normalizedProviderName());
    }

    private String normalizedProviderName() {
        String configured = properties.getNews().getProvider();
        return (configured == null || configured.isBlank()) ? "database" : configured.trim().toLowerCase(Locale.ROOT);
    }

    private void recordRunOutcome(String outcome) {
        meterRegistry.counter("kestrel.news.sync.runs", "outcome", outcome).increment();
    }

    private void recordSkipped(String reason, int count) {
        String safeReason = (reason == null || reason.isBlank()) ? "unknown" : reason;
        meterRegistry.counter("kestrel.news.sync.items.skipped", "reason", safeReason).increment(count);
    }

    private void refreshCategoryCountGauges() {
        try {
            Map<String, Long> fresh = persistenceHelper.countArticlesByCategory();
            for (String cat : TRACKED_CATEGORIES) {
                categoryArticleCounts.get(cat).set(fresh.getOrDefault(cat, 0L));
            }
        } catch (Exception ex) {
            log.debug("Could not refresh news category count gauges: {}", ex.getClass().getSimpleName());
        }
    }
}
