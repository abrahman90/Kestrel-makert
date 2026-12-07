package com.kestrel.marketdata.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.redis.RedisResilienceGuard;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.collector.TwelveDataSymbolRegistry;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MarketDataQueryServiceResilienceTest {

    @Test
    @SuppressWarnings("unchecked")
    void quoteFallsBackToLatestDbCandleWithDbStaleAndAgeWhenRedisIsDown() {
        Instant now = Instant.parse("2026-12-03T12:10:00Z");
        Instant candleTime = Instant.parse("2026-12-03T12:00:00Z"); // 600s old
        Clock fixedClock = Clock.fixed(now, ZoneOffset.UTC);

        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");

        // Redis throws connection refused
        StringRedisTemplate brokenRedis = mock(StringRedisTemplate.class);
        HashOperations<String, Object, Object> hashOps = mock(HashOperations.class);
        when(brokenRedis.opsForHash()).thenReturn(hashOps);
        when(hashOps.entries(anyString())).thenThrow(new RedisConnectionFailureException("Connection refused"));

        ObjectProvider<StringRedisTemplate> redisProvider = mock(ObjectProvider.class);
        when(redisProvider.getIfAvailable()).thenReturn(brokenRedis);

        RedisResilienceGuard guard = new RedisResilienceGuard(props, fixedClock);
        RedisQuoteStore quoteStore = new RedisQuoteStore(redisProvider, new ObjectMapper().findAndRegisterModules(), guard);

        SymbolEntity eurUsd = SymbolEntity.builder()
                .id(42L)
                .symbol("EUR/USD")
                .name("Euro / US Dollar")
                .exchange("FX Spot")
                .assetClass(AssetClass.FOREX)
                .sector("Major FX")
                .priceScale(5)
                .active(true)
                .build();

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findBySymbolIn(List.of("EUR/USD"))).thenReturn(List.of(eurUsd));

        CandleEntity storedH1 = CandleEntity.builder()
                .id(new CandleId(42L, Timeframe.H1, candleTime))
                .open(new BigDecimal("1.08100"))
                .high(new BigDecimal("1.08450"))
                .low(new BigDecimal("1.08020"))
                .close(new BigDecimal("1.08375"))
                .volume(new BigDecimal("5000"))
                .build();

        CandleReadRepository candleRepo = mock(CandleReadRepository.class);
        when(candleRepo.findLatestDescending(eq(42L), eq(Timeframe.H1), any())).thenReturn(List.of(storedH1));
        when(candleRepo.findLatestDescending(eq(42L), eq(Timeframe.D1), any())).thenReturn(List.of());

        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(props, fixedClock);
        MarketDataQueryService service = new MarketDataQueryService(
                symbolRepo, candleRepo, quoteStore, props, registry, null, guard, fixedClock);

        List<InstrumentView> quotes = service.getQuotes(List.of("EUR/USD"));
        assertThat(quotes).hasSize(1);
        InstrumentView view = quotes.get(0);
        assertThat(view.symbol()).isEqualTo("EUR/USD");
        assertThat(view.price()).isEqualTo(1.08375);
        assertThat(view.dataSource()).isEqualTo("db_stale");
        assertThat(view.quoteAgeSeconds()).isEqualTo(600L);
    }

    @Test
    void unsupportedSymbolExposesUnavailableDataSourceWithoutFabricatedPriceAndAppearsInMarketStatus() {
        Instant now = Instant.parse("2026-12-03T12:00:00Z");
        Clock fixedClock = Clock.fixed(now, ZoneOffset.UTC);

        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");

        TwelveDataSymbolRegistry registry = new TwelveDataSymbolRegistry(props, fixedClock);
        registry.markUnsupported("SPX", "API_404");

        SymbolEntity spx = SymbolEntity.builder()
                .id(99L)
                .symbol("SPX")
                .name("S&P 500")
                .exchange("INDEX")
                .assetClass(AssetClass.INDEX)
                .sector("US Indices")
                .priceScale(2)
                .active(true)
                .build();

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findBySymbolIn(List.of("SPX"))).thenReturn(List.of(spx));

        CandleReadRepository candleRepo = mock(CandleReadRepository.class);
        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        when(quoteStore.getQuotes(any())).thenReturn(java.util.Map.of());

        RedisResilienceGuard guard = new RedisResilienceGuard(props, fixedClock);
        MarketDataQueryService service = new MarketDataQueryService(
                symbolRepo, candleRepo, quoteStore, props, registry, null, guard, fixedClock);

        List<InstrumentView> quotes = service.getQuotes(List.of("SPX"));
        assertThat(quotes).hasSize(1);
        InstrumentView view = quotes.get(0);
        assertThat(view.symbol()).isEqualTo("SPX");
        assertThat(view.dataSource()).isEqualTo("unavailable");
        assertThat(view.price()).isEqualTo(0.0);
        assertThat(view.quoteAgeSeconds()).isNull();

        MarketDataStatusView status = service.getMarketStatus();
        assertThat(status.unsupportedSymbols()).extracting(MarketDataStatusView.UnsupportedSymbolView::symbol)
                .containsExactly("SPX");
    }
}
