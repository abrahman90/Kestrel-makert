package com.kestrel.chart;

import com.kestrel.chart.api.ChartController;
import com.kestrel.chart.application.ChartQueryService;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.security.AuthenticatedUser;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.user.api.UserProfileResponse;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.domain.Pageable;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Verifies server-side FREE plan 5,000-bar history depth enforcement against raw hand-built
 * URLs ({@code limit}, {@code before}, {@code from}, {@code to}) and confirms the first-load
 * latest-500 path incurs zero extra cutoff DB queries.
 */
class PlanHistoryLimitRawUrlTest {

    private static final Instant BASE_TIME = Instant.parse("2026-01-01T00:00:00Z");
    private static final int TOTAL_STORED_BARS = 6000;
    private static final int FREE_LIMIT = 5000;

    private SymbolRepository symbolRepository;
    private CandleReadRepository candleReadRepository;
    private CurrentUser currentUser;
    private UserAccountService userAccountService;
    private MockMvc mockMvc;
    private List<CandleEntity> storedBarsAsc;
    private Instant cutoffBarOpenTime; // 5000th newest bar = index 1000 in 0..5999

    @BeforeEach
    void setUp() {
        symbolRepository = mock(SymbolRepository.class);
        candleReadRepository = mock(CandleReadRepository.class);
        RedisQuoteStore redisQuoteStore = mock(RedisQuoteStore.class);
        currentUser = mock(CurrentUser.class);
        userAccountService = mock(UserAccountService.class);

        SymbolEntity btc = SymbolEntity.builder()
                .id(1L)
                .symbol("BTC/USD")
                .name("Bitcoin / US Dollar")
                .exchange("BINANCE")
                .assetClass(AssetClass.CRYPTO)
                .sector("Crypto")
                .priceScale(2)
                .active(true)
                .build();
        when(symbolRepository.findBySymbol("BTC/USD")).thenReturn(Optional.of(btc));
        when(redisQuoteStore.getQuote("BTC/USD")).thenReturn(Optional.empty());

        storedBarsAsc = new ArrayList<>(TOTAL_STORED_BARS);
        for (int i = 0; i < TOTAL_STORED_BARS; i++) {
            Instant openTime = BASE_TIME.plusSeconds(i * 60L);
            BigDecimal price = BigDecimal.valueOf(50_000.0 + i * 0.5);
            storedBarsAsc.add(CandleEntity.builder()
                    .id(new CandleId(1L, Timeframe.M1, openTime))
                    .open(price)
                    .high(price.add(BigDecimal.ONE))
                    .low(price.subtract(BigDecimal.ONE))
                    .close(price)
                    .volume(BigDecimal.TEN)
                    .build());
        }
        // Index 0 = oldest, index 5999 = newest; 5000th newest is index 1000
        cutoffBarOpenTime = storedBarsAsc.get(TOTAL_STORED_BARS - FREE_LIMIT).getId().getOpenTime();

        // Simulate indexed descending queries against storedBarsAsc
        when(candleReadRepository.findLatestDescending(eq(1L), eq(Timeframe.M1), any(Pageable.class)))
                .thenAnswer(inv -> {
                    Pageable p = inv.getArgument(2);
                    return storedBarsAsc.stream()
                            .sorted(Comparator.comparing((CandleEntity c) -> c.getId().getOpenTime()).reversed())
                            .limit(p.getPageSize())
                            .toList();
                });

        when(candleReadRepository.findOpenTimesDescending(eq(1L), eq(Timeframe.M1), any(Pageable.class)))
                .thenAnswer(inv -> {
                    Pageable p = inv.getArgument(2);
                    int offset = (int) p.getOffset();
                    int idx = TOTAL_STORED_BARS - 1 - offset;
                    if (idx < 0 || idx >= TOTAL_STORED_BARS) {
                        return List.of();
                    }
                    return List.of(storedBarsAsc.get(idx).getId().getOpenTime());
                });

        when(candleReadRepository.findRangeBeforeDescending(
                eq(1L), eq(Timeframe.M1), any(Instant.class), any(Instant.class), any(Pageable.class)))
                .thenAnswer(inv -> {
                    Instant from = inv.getArgument(2);
                    Instant before = inv.getArgument(3);
                    Pageable p = inv.getArgument(4);
                    return storedBarsAsc.stream()
                            .filter(c -> !c.getId().getOpenTime().isBefore(from) && c.getId().getOpenTime().isBefore(before))
                            .sorted(Comparator.comparing((CandleEntity c) -> c.getId().getOpenTime()).reversed())
                            .limit(p.getPageSize())
                            .toList();
                });

        when(candleReadRepository.findRangeDescendingBounded(
                eq(1L), eq(Timeframe.M1), any(Instant.class), any(Instant.class), any(Pageable.class)))
                .thenAnswer(inv -> {
                    Instant from = inv.getArgument(2);
                    Instant to = inv.getArgument(3);
                    Pageable p = inv.getArgument(4);
                    return storedBarsAsc.stream()
                            .filter(c -> !c.getId().getOpenTime().isBefore(from) && !c.getId().getOpenTime().isAfter(to))
                            .sorted(Comparator.comparing((CandleEntity c) -> c.getId().getOpenTime()).reversed())
                            .limit(p.getPageSize())
                            .toList();
                });

        when(candleReadRepository.findRangeAscending(
                eq(1L), eq(Timeframe.M1), any(), any(), any(Pageable.class)))
                .thenAnswer(inv -> {
                    Instant from = inv.getArgument(2);
                    Instant to = inv.getArgument(3);
                    Pageable p = inv.getArgument(4);
                    return storedBarsAsc.stream()
                            .filter(c -> (from == null || !c.getId().getOpenTime().isBefore(from))
                                    && (to == null || !c.getId().getOpenTime().isAfter(to)))
                            .limit(p.getPageSize())
                            .toList();
                });

        KestrelProperties properties = new KestrelProperties();
        properties.getPlans().getFree().setMaxHistoryBars(FREE_LIMIT);
        properties.getPlans().getPro().setMaxHistoryBars(20_000);

        UUID freeUserId = UUID.randomUUID();
        when(currentUser.optional()).thenReturn(Optional.of(
                new AuthenticatedUser(freeUserId, "free@kestrel.test", "USER")));
        when(userAccountService.resolveMaxHistoryBars(freeUserId)).thenReturn(FREE_LIMIT);

        MarketDataQueryService mdQuery = new MarketDataQueryService(
                symbolRepository,
                candleReadRepository,
                redisQuoteStore,
                properties,
                null,
                null,
                null,
                null,
                Clock.fixed(BASE_TIME.plusSeconds(TOTAL_STORED_BARS * 60L), ZoneOffset.UTC));
        ChartQueryService chartQuery = new ChartQueryService(mdQuery);

        ChartController controller = new ChartController(
                chartQuery,
                providerOf(new SimpleMeterRegistry()),
                providerOf(currentUser),
                providerOf(userAccountService),
                providerOf(properties));

        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void firstLoadLatest500DoesNotRunExtraCutoffQueryAndStaysUnchanged() throws Exception {
        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&limit=500&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(header().doesNotExist("X-Kestrel-History-Limit"))
                .andExpect(jsonPath("$", hasSize(500)));

        // Hot path: zero cutoff lookup for standard latest-500 load
        verify(candleReadRepository, never()).findOpenTimesDescending(any(), any(), any());
    }

    @Test
    void handBuiltBeforeCursorBeyond5000thBarReturnsEmptyPageAndLimitHeaders() throws Exception {
        long olderThanCutoff = cutoffBarOpenTime.getEpochSecond();

        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&before=" + olderThanCutoff + "&limit=500&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit", "reached"))
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void handBuiltBeforeCursorStraddling5000thBarClampsAtCutoffAndMarksLimitReached() throws Exception {
        // 120 bars newer than cutoff -> requesting 500 should return only 120 bars down to cutoff
        long straddleBefore = cutoffBarOpenTime.plusSeconds(120 * 60L).getEpochSecond();

        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&before=" + straddleBefore + "&limit=500&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit", "reached"))
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(jsonPath("$", hasSize(120)))
                .andExpect(jsonPath("$[0][0]").value(cutoffBarOpenTime.getEpochSecond()));
    }

    @Test
    void handBuiltOversizedLimitIsClampedToMaxHistoryBars() throws Exception {
        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&limit=9999&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit", "reached"))
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(jsonPath("$", hasSize(5000)));
    }

    @Test
    void handBuiltFromToOlderThanCutoffNeverLeaksBarsBeyondPlanDepth() throws Exception {
        long veryOldFrom = BASE_TIME.getEpochSecond();
        long veryOldTo = cutoffBarOpenTime.minusSeconds(60).getEpochSecond();

        // Entire range older than cutoff -> empty page
        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&from=" + veryOldFrom + "&to=" + veryOldTo + "&limit=500&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit", "reached"))
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(jsonPath("$", hasSize(0)));

        // Range starting at epoch 0 up to latest -> from is clamped to cutoff
        long latestTo = storedBarsAsc.get(TOTAL_STORED_BARS - 1).getId().getOpenTime().getEpochSecond();
        mockMvc.perform(get("/api/v1/candles?symbol=BTC/USD&timeframe=1m&from=0&to=" + latestTo + "&limit=500&format=compact"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Kestrel-History-Limit", "reached"))
                .andExpect(header().string("X-Kestrel-History-Limit-Bars", "5000"))
                .andExpect(jsonPath("$", hasSize(500)))
                .andExpect(jsonPath("$[0][0]").value(storedBarsAsc.get(TOTAL_STORED_BARS - 500).getId().getOpenTime().getEpochSecond()));
    }

    @Test
    void userProfileResponseExposesPlanTierAndMaxHistoryBars() {
        UserAccountSnapshot snap = new UserAccountSnapshot(
                UUID.randomUUID(), "trader@kestrel.test", "Alex", "Analyst", "USER",
                true, Instant.now(), null, 0L, "ACTIVE", true, "FREE", 5000);
        UserProfileResponse profile = UserProfileResponse.from(snap);
        assertThat(profile.planTier()).isEqualTo("FREE");
        assertThat(profile.maxHistoryBars()).isEqualTo(5000);
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> providerOf(T instance) {
        ObjectProvider<T> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(instance);
        when(provider.getIfAvailable(any())).thenReturn(instance);
        return provider;
    }
}
