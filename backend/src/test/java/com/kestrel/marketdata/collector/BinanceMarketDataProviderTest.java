package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.events.TickType;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.net.http.WebSocket;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class BinanceMarketDataProviderTest {

    @Test
    void subscribesToBothAggTradeAndBookTickerStreamsForAllSupportedCryptoPairs() {
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        BinanceMarketDataProvider provider = new BinanceMarketDataProvider(props, mapper);

        String query = provider.buildStreamQuery();
        assertThat(query).contains("btcusdt@aggTrade", "btcusdt@bookTicker");
        assertThat(query).contains("ethusdt@aggTrade", "ethusdt@bookTicker");
        assertThat(query).contains("solusdt@aggTrade", "solusdt@bookTicker");
        assertThat(query).contains("xrpusdt@aggTrade", "xrpusdt@bookTicker");
        assertThat(query).contains("avaxusdt@aggTrade", "avaxusdt@bookTicker");
        // Never includes Forex instruments
        assertThat(query.toLowerCase()).doesNotContain("gbpusd", "eurusd");
    }

    @Test
    void reassemblesMessageSplitAcrossThreeFragmentsAndCallsRequestOne() {
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        BinanceMarketDataProvider provider = new BinanceMarketDataProvider(props, mapper);

        List<RawTickEvent> received = new ArrayList<>();
        WebSocket.Listener listener = provider.createListener(received::add);
        WebSocket mockWs = mock(WebSocket.class);

        listener.onOpen(mockWs);

        String fullPayload = "{\"stream\":\"btcusdt@bookTicker\",\"data\":{\"u\":400900217,\"s\":\"BTCUSDT\",\"b\":\"95100.20\",\"B\":\"1.25\",\"a\":\"95100.80\",\"A\":\"0.80\"}}";
        int cut1 = fullPayload.length() / 3;
        int cut2 = (fullPayload.length() * 2) / 3;

        String frag1 = fullPayload.substring(0, cut1);
        String frag2 = fullPayload.substring(cut1, cut2);
        String frag3 = fullPayload.substring(cut2);

        // Fragment 1 (last=false): must buffer without parsing
        listener.onText(mockWs, frag1, false);
        assertThat(received).isEmpty();

        // Fragment 2 (last=false): still buffering
        listener.onText(mockWs, frag2, false);
        assertThat(received).isEmpty();

        // Fragment 3 (last=true): complete message parsed into QUOTE RawTickEvent (not traded volume)
        listener.onText(mockWs, frag3, true);
        assertThat(received).hasSize(1);

        RawTickEvent tick = received.get(0);
        assertThat(tick.symbol()).isEqualTo("BTC/USD");
        assertThat(tick.bid()).isEqualByComparingTo(new BigDecimal("95100.20"));
        assertThat(tick.ask()).isEqualByComparingTo(new BigDecimal("95100.80"));
        assertThat(tick.price()).isEqualByComparingTo(new BigDecimal("95100.50"));
        assertThat(tick.volume()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(tick.tickType()).isEqualTo(TickType.QUOTE);
        assertThat(tick.affectsCandles()).isFalse();
        assertThat(tick.provider()).isEqualTo("binance");

        // 1 request(1) on onOpen + 1 request(1) for each of the 3 text fragments = 4 total
        verify(mockWs, times(4)).request(1);
    }

    @Test
    void parsesAggTradeAsExecutedTradeWithRealVolumeExchangeTimestampAndCachedBidAsk() {
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        BinanceMarketDataProvider provider = new BinanceMarketDataProvider(props, mapper);

        List<RawTickEvent> received = new ArrayList<>();
        WebSocket.Listener listener = provider.createListener(received::add);
        WebSocket mockWs = mock(WebSocket.class);
        listener.onOpen(mockWs);

        // First receive @bookTicker so latest best bid/ask are cached
        String bookTicker = "{\"stream\":\"btcusdt@bookTicker\",\"data\":{\"s\":\"BTCUSDT\",\"b\":\"95100.20\",\"B\":\"4.50\",\"a\":\"95100.80\",\"A\":\"3.10\"}}";
        listener.onText(mockWs, bookTicker, true);

        // Next receive executed @aggTrade with trade price, actual traded quantity, and exchange trade time T
        long tradeTimeMs = Instant.parse("2026-12-04T12:34:56.789Z").toEpochMilli();
        String aggTrade = "{\"stream\":\"btcusdt@aggTrade\",\"data\":{\"e\":\"aggTrade\",\"E\":" + tradeTimeMs
                + ",\"s\":\"BTCUSDT\",\"a\":123456,\"p\":\"95101.45\",\"q\":\"0.375\",\"T\":" + tradeTimeMs + "}}";
        listener.onText(mockWs, aggTrade, true);

        assertThat(received).hasSize(2);

        RawTickEvent quoteEvt = received.get(0);
        assertThat(quoteEvt.tickType()).isEqualTo(TickType.QUOTE);
        assertThat(quoteEvt.affectsCandles()).isFalse();
        assertThat(quoteEvt.volume()).isEqualByComparingTo(BigDecimal.ZERO);

        RawTickEvent tradeEvt = received.get(1);
        assertThat(tradeEvt.symbol()).isEqualTo("BTC/USD");
        assertThat(tradeEvt.tickType()).isEqualTo(TickType.TRADE);
        assertThat(tradeEvt.affectsCandles()).isTrue();
        assertThat(tradeEvt.price()).isEqualByComparingTo(new BigDecimal("95101.45"));
        assertThat(tradeEvt.volume()).isEqualByComparingTo(new BigDecimal("0.375"));
        assertThat(tradeEvt.bid()).isEqualByComparingTo(new BigDecimal("95100.20"));
        assertThat(tradeEvt.ask()).isEqualByComparingTo(new BigDecimal("95100.80"));
        assertThat(tradeEvt.timestamp()).isEqualTo(Instant.ofEpochMilli(tradeTimeMs));
        assertThat(tradeEvt.receivedAt()).isNotNull();
    }

    @Test
    void clearsPartialBufferOnErrorSoNextCompleteMessageParsesCleanly() {
        KestrelProperties props = new KestrelProperties();
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        BinanceMarketDataProvider provider = new BinanceMarketDataProvider(props, mapper);

        List<RawTickEvent> received = new ArrayList<>();
        WebSocket.Listener listener = provider.createListener(received::add);
        WebSocket mockWs = mock(WebSocket.class);

        listener.onOpen(mockWs);
        // Simulate connection drop mid-frame
        listener.onText(mockWs, "{\"stream\":\"ethusdt@bookTicker\",\"data\":{\"s\":\"ETH", false);
        listener.onError(mockWs, new RuntimeException("connection reset"));

        // New complete frame on a fresh listener or after reset must parse cleanly
        String valid = "{\"stream\":\"ethusdt@bookTicker\",\"data\":{\"s\":\"ETHUSDT\",\"b\":\"3200.00\",\"B\":\"2.0\",\"a\":\"3202.00\"}}";
        listener.onText(mockWs, valid, true);

        assertThat(received).hasSize(1);
        assertThat(received.get(0).symbol()).isEqualTo("ETH/USD");
        assertThat(received.get(0).price()).isEqualByComparingTo(new BigDecimal("3201.00"));
        assertThat(received.get(0).tickType()).isEqualTo(TickType.QUOTE);
    }
}
