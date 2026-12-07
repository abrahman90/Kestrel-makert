package com.kestrel.news;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.application.NewsSyncPersistenceHelper;
import com.kestrel.news.application.NewsSyncService;
import com.kestrel.news.provider.FinnhubCircuitBreaker;
import com.kestrel.news.provider.FinnhubNewsClient;
import com.kestrel.news.provider.FinnhubRequestBudgetManager;
import com.kestrel.watchlist.application.WatchlistService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Scenario 12: Finnhub news synchronization resilience under intermittent timeouts,
 * bounded concurrency, backoff with jitter, duplicate prevention, and per-symbol refresh cooldown.
 */
class FinnhubNewsReliabilityTest {

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant start) {
            this.current = start;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @SuppressWarnings("unchecked")
    private HttpResponse<String> mockResponse(int status, String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn(body);
        return response;
    }

    @Test
    void finnhubClientRetriesIntermittentConnectAndReadTimeoutsWithExponentialBackoffAndJitter() {
        KestrelProperties props = new KestrelProperties();
        props.getNews().getFinnhub().setApiKey("valid_finnhub_key_123456");
        props.getNews().getFinnhub().setMaxRetries(3);
        props.getNews().getFinnhub().setRetryBackoffMs(100L);
        props.getNews().getFinnhub().setMaxConcurrentRequests(2);

        AtomicInteger attempts = new AtomicInteger(0);
        List<Long> sleeps = new ArrayList<>();

        FinnhubNewsClient client = new FinnhubNewsClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                req -> {
                    int n = attempts.incrementAndGet();
                    if (n == 1) {
                        throw new HttpConnectTimeoutException("connect timed out");
                    }
                    if (n == 2) {
                        throw new HttpTimeoutException("read timed out");
                    }
                    return mockResponse(200, """
                            [
                              {
                                "id": 9001,
                                "category": "company news",
                                "datetime": 1796370000,
                                "headline": "NVDA unveils next-gen datacenter platform",
                                "summary": "Demand accelerates across cloud customers.",
                                "source": "Reuters",
                                "url": "https://www.reuters.com/tech/nvda-platform",
                                "related": "NVDA"
                              }
                            ]
                            """);
                },
                sleeps::add
        );

        FinnhubNewsClient.FetchBatchResult result = client.fetchCompanyNews(
                "NVDA", LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 4));

        assertThat(attempts.get()).isEqualTo(3);
        assertThat(sleeps).hasSize(2);
        assertThat(sleeps.get(0)).isBetween(100L, 150L);
        assertThat(sleeps.get(1)).isBetween(200L, 300L);
        assertThat(result.items()).hasSize(1);
        assertThat(result.items().get(0).id()).isEqualTo(9001L);
    }

    @Test
    void newsSyncSkipsRecentlySyncedCompanySymbolsAndDeduplicatesWithinCycle() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-04T10:00:00Z"));
        KestrelProperties props = new KestrelProperties();
        props.getNews().setProvider("finnhub");
        props.getNews().getFinnhub().setApiKey("valid_finnhub_key_123456");
        props.getNews().getFinnhub().setCategories(List.of("general"));
        props.getNews().getFinnhub().setCompanyNewsEnabled(true);
        props.getNews().getFinnhub().setCompanyNewsBatchPerCycle(2);
        props.getNews().getFinnhub().setCompanyNewsMinRefreshSeconds(600L);
        props.getNews().getFinnhub().setMaxRetries(2);
        props.getNews().getFinnhub().setRetryBackoffMs(50L);

        long recentEpoch = clock.instant().minusSeconds(120).getEpochSecond();
        AtomicInteger companyCalls = new AtomicInteger(0);

        String duplicateStoryJson = """
                [
                  {
                    "id": 77701,
                    "category": "general",
                    "datetime": %d,
                    "headline": "NVDA expands AI infrastructure partnership",
                    "summary": "Cloud providers scale GPU deployments.",
                    "source": "Reuters",
                    "url": "https://www.reuters.com/markets/nvda-ai",
                    "related": "NVDA"
                  }
                ]
                """.formatted(recentEpoch);

        FinnhubNewsClient client = new FinnhubNewsClient(
                props,
                new ObjectMapper().findAndRegisterModules(),
                req -> {
                    if (req.uri().getPath().endsWith("/company-news")) {
                        int n = companyCalls.incrementAndGet();
                        if (n == 1) {
                            throw new HttpConnectTimeoutException("transient timeout");
                        }
                        return mockResponse(200, duplicateStoryJson);
                    }
                    return mockResponse(200, duplicateStoryJson);
                },
                ms -> {}
        );

        SimpleMeterRegistry meters = new SimpleMeterRegistry();
        FinnhubRequestBudgetManager budget = new FinnhubRequestBudgetManager(props, meters, clock);
        FinnhubCircuitBreaker cb = new FinnhubCircuitBreaker(props, meters, clock);

        NewsSyncPersistenceHelper persistence = mock(NewsSyncPersistenceHelper.class);
        when(persistence.loadLastMinId(anyString())).thenReturn(0L);
        when(persistence.upsertFinnhubArticle(any(), any(), anyInt()))
                .thenReturn(NewsSyncPersistenceHelper.UpsertOutcome.INSERTED);
        when(persistence.countArticlesByCategory()).thenReturn(java.util.Map.of());

        MarketDataQueryService mdService = mock(MarketDataQueryService.class);
        when(mdService.listAllActiveSymbolRefs()).thenReturn(List.of(
                new SymbolRef(1L, "NVDA", "NVIDIA", "NASDAQ", AssetClass.STOCK, "Tech", 2, true)
        ));
        WatchlistService wlService = mock(WatchlistService.class);
        when(wlService.findAllWatchlistedSymbolIds()).thenReturn(Set.of(1L));

        NewsSyncService syncService = new NewsSyncService(
                props, new MockEnvironment(), client, budget, cb, persistence, mdService, wlService, meters, clock);

        // Cycle 1: market news + NVDA company news (recovers after 1st timeout) -> duplicate id 77701 skipped in-cycle!
        NewsSyncService.SyncSummary first = syncService.syncOnce();
        assertThat(first.outcome()).isEqualTo("success");
        assertThat(first.inserted()).isEqualTo(1);
        assertThat(first.skippedByReason()).containsEntry("duplicate_in_cycle", 1);
        assertThat(companyCalls.get()).isEqualTo(2); // 1 timeout + 1 retry success

        // Cycle 2 within 10m refresh cooldown: NVDA company-news is skipped to avoid unnecessary repeated calls
        clock.advanceSeconds(120);
        syncService.syncOnce();
        assertThat(companyCalls.get()).isEqualTo(2);

        // Cycle 3 after 10m cooldown elapses: NVDA company-news runs again
        clock.advanceSeconds(500);
        syncService.syncOnce();
        assertThat(companyCalls.get()).isEqualTo(3);
    }
}
