package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.ActiveSymbolSubscriptionProvider;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class LiveMarketDataProviderTest {

    private SymbolEntity sym(long id, String code) {
        return SymbolEntity.builder()
                .id(id)
                .symbol(code)
                .name(code)
                .exchange("NASDAQ")
                .assetClass(AssetClass.STOCK)
                .sector("Tech")
                .priceScale(2)
                .active(true)
                .build();
    }

    @Test
    @SuppressWarnings("unchecked")
    void failedBatchIsRetriedFirstOnNextCycleBeforeAdvancingRotation() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("test-key");
        props.getMarketdata().getTwelveData().setBatchSize(2);

        SymbolRepository symbolRepository = mock(SymbolRepository.class);
        when(symbolRepository.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                sym(1L, "NVDA"),
                sym(2L, "AAPL"),
                sym(3L, "MSFT"),
                sym(4L, "TSLA")
        ));

        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(
                props, Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC));
        registry.markSupported("NVDA");
        registry.markSupported("AAPL");
        registry.markSupported("MSFT");
        registry.markSupported("TSLA");

        TwelveDataClient twelveDataClient = mock(TwelveDataClient.class);
        when(twelveDataClient.getSymbolRegistry()).thenReturn(registry);
        List<List<String>> requestedBatches = new ArrayList<>();

        when(twelveDataClient.fetchLatestQuotesWithOutcome(anyList())).thenAnswer(inv -> {
            List<String> batch = List.copyOf(inv.getArgument(0));
            requestedBatches.add(batch);
            if (requestedBatches.size() == 1) {
                return new TwelveDataClient.QuoteBatchOutcome(
                        Map.of(), batch.size(), 0, batch.size(), "HttpConnectTimeoutException", 0, true);
            }
            return new TwelveDataClient.QuoteBatchOutcome(
                    Map.of(
                            batch.get(0), new TwelveDataClient.QuoteSnapshot(new BigDecimal("100.00"), new BigDecimal("99.00"), BigDecimal.TEN),
                            batch.get(1), new TwelveDataClient.QuoteSnapshot(new BigDecimal("200.00"), new BigDecimal("198.00"), BigDecimal.TEN)
                    ),
                    batch.size(), batch.size(), 0, "OK", batch.size(), false
            );
        });

        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider provider = new LiveMarketDataProvider(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRepository,
                twelveDataClient,
                redisProvider
        );

        List<RawTickEvent> ticks = new ArrayList<>();
        provider.enableForPollTesting(ticks::add);

        // Cycle 1: [NVDA, AAPL] fails transiently -> queued for immediate retry
        provider.pollNextTwelveDataBatch();
        assertThat(ticks).isEmpty();

        // Cycle 2: retries [NVDA, AAPL] first instead of advancing to [MSFT, TSLA]
        provider.pollNextTwelveDataBatch();
        assertThat(ticks).extracting(RawTickEvent::symbol).containsExactly("NVDA", "AAPL");

        // Cycle 3: advances cleanly to [MSFT, TSLA]
        provider.pollNextTwelveDataBatch();
        assertThat(ticks).extracting(RawTickEvent::symbol).containsExactly("NVDA", "AAPL", "MSFT", "TSLA");

        assertThat(requestedBatches).containsExactly(
                List.of("NVDA", "AAPL"),
                List.of("NVDA", "AAPL"),
                List.of("MSFT", "TSLA")
        );
    }

    @Test
    @SuppressWarnings("unchecked")
    void probesNewSymbolsAloneOnceBeforeBatchingAndExcludesUnsupportedSymbols() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("test-key");
        props.getMarketdata().getTwelveData().setBatchSize(4);

        SymbolRepository symbolRepository = mock(SymbolRepository.class);
        when(symbolRepository.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(
                sym(1L, "NVDA"),
                sym(2L, "SPX"),
                sym(3L, "AAPL")
        ));

        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(
                props, Clock.fixed(Instant.parse("2026-12-03T10:00:00Z"), ZoneOffset.UTC));

        TwelveDataClient twelveDataClient = mock(TwelveDataClient.class);
        when(twelveDataClient.getSymbolRegistry()).thenReturn(registry);
        List<List<String>> requestedBatches = new ArrayList<>();

        when(twelveDataClient.fetchLatestQuotesWithOutcome(anyList())).thenAnswer(inv -> {
            List<String> batch = List.copyOf(inv.getArgument(0));
            requestedBatches.add(batch);
            if (batch.equals(List.of("SPX"))) {
                registry.markUnsupported("SPX", "API_404");
                return new TwelveDataClient.QuoteBatchOutcome(
                        Map.of(), 1, 0, 1, "API_404", 1, false);
            }
            Map<String, TwelveDataClient.QuoteSnapshot> quotes = new java.util.LinkedHashMap<>();
            for (String s : batch) {
                registry.markSupported(s);
                quotes.put(s, new TwelveDataClient.QuoteSnapshot(new BigDecimal("150.00"), new BigDecimal("149.00"), BigDecimal.ONE));
            }
            return new TwelveDataClient.QuoteBatchOutcome(quotes, batch.size(), batch.size(), 0, "OK", batch.size(), false);
        });

        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider provider = new LiveMarketDataProvider(
                props,
                new ObjectMapper().findAndRegisterModules(),
                symbolRepository,
                twelveDataClient,
                redisProvider
        );

        List<RawTickEvent> ticks = new ArrayList<>();
        provider.enableForPollTesting(ticks::add);

        // Cycles 1..3: each UNKNOWN symbol is probed alone once
        provider.pollNextTwelveDataBatch(); // probes NVDA alone -> SUPPORTED
        provider.pollNextTwelveDataBatch(); // probes SPX alone -> UNSUPPORTED
        provider.pollNextTwelveDataBatch(); // probes AAPL alone -> SUPPORTED

        // Cycle 4: batches ONLY SUPPORTED symbols [NVDA, AAPL], excluding SPX completely
        provider.pollNextTwelveDataBatch();

        assertThat(requestedBatches).containsExactly(
                List.of("NVDA"),
                List.of("SPX"),
                List.of("AAPL"),
                List.of("NVDA", "AAPL")
        );
        assertThat(registry.isUnsupported("SPX")).isTrue();
    }

    @Test
    @SuppressWarnings("unchecked")
    void prioritizesActivelyViewedGbpUsdPreservesProviderTimestampAndSuppressesDuplicateClosedQuotes() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getTwelveData().setApiKey("abcdef0123456789abcdef0123456789");
        props.getMarketdata().getTwelveData().setBatchSize(2);

        SymbolEntity spx = SymbolEntity.builder()
                .id(1L).symbol("SPX").name("S&P 500").exchange("CBOE")
                .assetClass(AssetClass.INDEX).sector("Index").priceScale(2).active(true).build();
        SymbolEntity eur = SymbolEntity.builder()
                .id(6L).symbol("EUR/USD").name("EUR/USD").exchange("OANDA")
                .assetClass(AssetClass.FOREX).sector("FX").priceScale(4).active(true).build();
        SymbolEntity gbp = SymbolEntity.builder()
                .id(7L).symbol("GBP/USD").name("GBP/USD").exchange("OANDA")
                .assetClass(AssetClass.FOREX).sector("FX").priceScale(4).active(true).build();

        SymbolRepository symbolRepository = mock(SymbolRepository.class);
        when(symbolRepository.findByActiveTrueOrderByIdAsc()).thenReturn(List.of(spx, eur, gbp));

        Clock clock = Clock.fixed(Instant.parse("2026-12-04T12:00:00Z"), ZoneOffset.UTC);
        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(props, clock);
        registry.markSupported("EUR/USD");

        TwelveDataClient twelveDataClient = mock(TwelveDataClient.class);
        when(twelveDataClient.getSymbolRegistry()).thenReturn(registry);
        when(twelveDataClient.getHealthRegistry()).thenReturn(new MarketDataProviderHealthRegistry(clock));

        // User has GBP/USD open on the chart (even though SPX is id=1 and UNKNOWN)
        ActiveSymbolSubscriptionProvider activeSubs = new ActiveSymbolSubscriptionProvider() {
            @Override
            public Set<String> getActiveCandleSymbols() {
                return Set.of("GBP/USD");
            }

            @Override
            public Set<String> getActiveTickSymbols() {
                return Set.of("GBP/USD", "EUR/USD");
            }
        };

        Instant providerTs1 = Instant.parse("2026-12-04T11:59:55Z");
        Instant providerTs2 = Instant.parse("2026-12-04T12:01:05Z");
        List<List<String>> requestedBatches = new ArrayList<>();
        when(twelveDataClient.fetchLatestQuotesWithOutcome(anyList())).thenAnswer(inv -> {
            List<String> batch = List.copyOf(inv.getArgument(0));
            requestedBatches.add(batch);
            int call = requestedBatches.size();
            Map<String, TwelveDataClient.QuoteSnapshot> quotes = new java.util.LinkedHashMap<>();
            for (String s : batch) {
                registry.markSupported(s);
                if ("GBP/USD".equals(s)) {
                    // Calls 1 & 2 return identical providerTs1 + 1.3030 (unchanged quote -> call 2 suppressed!)
                    // Call 3 returns fresh providerTs2 + 1.3038 -> emitted!
                    Instant ts = call <= 2 ? providerTs1 : providerTs2;
                    BigDecimal px = call <= 2 ? new BigDecimal("1.3030") : new BigDecimal("1.3038");
                    quotes.put(s, new TwelveDataClient.QuoteSnapshot(px, new BigDecimal("1.3010"), BigDecimal.ZERO, ts));
                } else {
                    quotes.put(s, new TwelveDataClient.QuoteSnapshot(
                            new BigDecimal("1.0850"), new BigDecimal("1.0840"), BigDecimal.ZERO,
                            call <= 2 ? providerTs1 : providerTs2));
                }
            }
            return new TwelveDataClient.QuoteBatchOutcome(quotes, batch.size(), quotes.size(), 0, "OK", batch.size(), false);
        });

        ObjectProvider<RedisQuoteStore> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(null);

        LiveMarketDataProvider provider = new LiveMarketDataProvider(
                props, new ObjectMapper().findAndRegisterModules(), symbolRepository, twelveDataClient, redisProvider, activeSubs);

        List<RawTickEvent> ticks = new ArrayList<>();
        provider.enableForPollTesting(ticks::add);

        // Cycle 1: probes actively viewed GBP/USD FIRST (ahead of SPX!)
        provider.pollNextTwelveDataBatch();
        // Cycle 2: priority_batch polls GBP/USD + EUR/USD; GBP/USD quote is unchanged (same providerTs1 & price) -> suppressed!
        provider.pollNextTwelveDataBatch();
        // Cycle 3: priority_batch polls GBP/USD + EUR/USD with new providerTs2 & 1.3038 -> emitted!
        provider.pollNextTwelveDataBatch();

        assertThat(requestedBatches).containsExactly(
                List.of("GBP/USD"),
                List.of("GBP/USD", "EUR/USD"),
                List.of("GBP/USD", "EUR/USD")
        );

        List<RawTickEvent> gbpTicks = ticks.stream().filter(t -> "GBP/USD".equals(t.symbol())).toList();
        assertThat(gbpTicks).hasSize(2);
        assertThat(gbpTicks.get(0).price()).isEqualByComparingTo("1.3030");
        assertThat(gbpTicks.get(0).timestamp()).isEqualTo(providerTs1);
        assertThat(gbpTicks.get(0).tickType()).isEqualTo(TickType.POLL);
        assertThat(gbpTicks.get(0).receivedAt()).isNotNull();
        assertThat(gbpTicks.get(1).price()).isEqualByComparingTo("1.3038");
        assertThat(gbpTicks.get(1).timestamp()).isEqualTo(providerTs2);
    }

    @Test
    void twelveDataClientParsesQuoteProviderTimestampFromJson() {
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        TwelveDataClient client = new TwelveDataClient(props, mapper, Clock.systemUTC());
        long epochSec = Instant.parse("2026-12-04T12:15:30Z").getEpochSecond();
        String json = "{\"symbol\":\"GBP/USD\",\"close\":\"1.3045\",\"previous_close\":\"1.3012\",\"volume\":\"0\",\"timestamp\":" + epochSec + "}";

        Map<String, TwelveDataClient.QuoteSnapshot> parsed = client.parseQuoteJson(json, Map.of("GBP/USD", "GBP/USD"));
        assertThat(parsed).containsKey("GBP/USD");
        assertThat(parsed.get("GBP/USD").price()).isEqualByComparingTo("1.3045");
        assertThat(parsed.get("GBP/USD").providerTimestamp()).isEqualTo(Instant.ofEpochSecond(epochSec));
    }
}
