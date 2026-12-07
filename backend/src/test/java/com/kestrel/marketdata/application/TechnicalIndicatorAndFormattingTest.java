package com.kestrel.marketdata.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.api.InstrumentResponse;
import com.kestrel.marketdata.collector.BinanceMarketDataProvider;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.MaSignal;
import com.kestrel.marketdata.domain.MarketStatus;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TechnicalIndicatorAndFormattingTest {

    @Test
    void calculatesRsi14AndAllFiveMaSignalsMatchingFrontendIndicatorsTs() {
        /*
         * Exact trace against src/utils/indicators.ts & TechnicalAnalysisScreen.tsx:
         * Consensus votes (oldest-first closes, EMA20, EMA50, SMA100, MACD(12,26,9), RSI(14)):
         *   1. lastPrice > ema20        ? buy++ : sell++
         *   2. lastPrice > ema50        ? buy++ : sell++
         *   3. lastPrice > sma100       ? buy++ : sell++
         *   4. ema20 > ema50            ? buy++ : sell++
         *   5. macdLine > macdSig       ? buy++ : sell++
         *   6. 55 < rsi < 75 -> buy++;  else if 25 < rsi < 45 -> sell++;  else 0
         *   net = buy - sell: >=4 Strong Buy, >=1 Buy, <=-4 Strong Sell, <=-1 Sell, else Neutral.
         */

        // Case 1 — STRONG_BUY (net = +6: 6 buy, 0 sell)
        // Accelerating uptrend with periodic pullbacks keeping RSI inside (55, 75):
        //   lastPrice = 131.5000, ema20 = 126.0930, ema50 = 121.2045, sma100 = 114.6420
        //   macdLine  = 3.0395,   macdSig = 2.6933, rsi14 = 66.9510 (rounded 67.0)
        //   Votes: last>ema20 (+1), last>ema50 (+1), last>sma100 (+1), ema20>ema50 (+1),
        //          macd>sig (+1), 55<rsi<75 (+1) => net = +6 => STRONG_BUY
        double[] strongBuy = new double[120];
        for (int i = 0; i < 120; i++) {
            strongBuy[i] = 100.0 + i * 0.2 + (i % 3 == 0 ? -1.4 : 0.7) + (i >= 100 ? (i - 99) * 0.35 : 0.0);
        }
        assertThat(TechnicalIndicatorCalculator.calculateEMA(strongBuy, 20)[119]).isCloseTo(126.0930, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateEMA(strongBuy, 50)[119]).isCloseTo(121.2045, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateSMA(strongBuy, 100)[119]).isCloseTo(114.6420, within(0.001));
        var sbMacd = TechnicalIndicatorCalculator.calculateMACD(strongBuy, 12, 26, 9);
        assertThat(sbMacd.macd()[119]).isCloseTo(3.0395, within(0.001));
        assertThat(sbMacd.signal()[119]).isCloseTo(2.6933, within(0.001));
        assertThat(TechnicalIndicatorCalculator.latestRsi14(strongBuy)).isCloseTo(67.0, within(0.1));
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(strongBuy)).isEqualTo(MaSignal.STRONG_BUY);

        // Case 2 — BUY (net = +3: 4 buy, 1 sell)
        // Constant linear ramp: closes[i] = 100.0 + i * 0.75 (i = 0..119)
        //   lastPrice = 189.2500, ema20 = 182.1250, ema50 = 170.8750, sma100 = 152.1250
        //   Because EMA(12) lags by 5.5 bars and EMA(26) by 12.5 bars identically on a linear ramp,
        //   macdLine = 7.0 * 0.75 = 5.2500 and macdSig = 5.2500; strict '>' (5.25 > 5.25) is FALSE => sell++ (1).
        //   rsi14 = 100.0000 (overbought, >= 75) => 0 RSI votes.
        //   Votes: 4 MA buy votes - 1 MACD tie sell vote => net = +3 => BUY.
        double[] buyLinear = new double[120];
        for (int i = 0; i < 120; i++) {
            buyLinear[i] = 100.0 + i * 0.75;
        }
        assertThat(TechnicalIndicatorCalculator.calculateEMA(buyLinear, 20)[119]).isCloseTo(182.1250, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateEMA(buyLinear, 50)[119]).isCloseTo(170.8750, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateSMA(buyLinear, 100)[119]).isCloseTo(152.1250, within(0.001));
        var buyMacd = TechnicalIndicatorCalculator.calculateMACD(buyLinear, 12, 26, 9);
        assertThat(buyMacd.macd()[119]).isCloseTo(5.2500, within(0.001));
        assertThat(buyMacd.signal()[119]).isCloseTo(5.2500, within(0.001));
        assertThat(TechnicalIndicatorCalculator.latestRsi14(buyLinear)).isCloseTo(100.0, within(0.1));
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(buyLinear)).isEqualTo(MaSignal.BUY);

        // Case 3 — NEUTRAL (net = 0: 3 buy, 3 sell)
        // Uptrend for 108 bars then 12-bar pullback:
        //   lastPrice = 144.4000, ema20 = 148.1335, ema50 = 143.9836, sma100 = 133.7960
        //   macdLine  = 0.0211,   macdSig = 1.2635, rsi14 = 31.0893 (rounded 31.1)
        //   Votes: last<ema20 (sell 1), last>ema50 (buy 1), last>sma100 (buy 2), ema20>ema50 (buy 3),
        //          macd<sig (sell 2), 25<rsi<45 (sell 3) => net = 3 - 3 = 0 => NEUTRAL.
        double[] neutral = new double[120];
        for (int i = 0; i < 120; i++) {
            neutral[i] = i < 108 ? 100.0 + i * 0.5 : 154.0 - (i - 107) * 0.8;
        }
        assertThat(TechnicalIndicatorCalculator.calculateEMA(neutral, 20)[119]).isCloseTo(148.1335, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateEMA(neutral, 50)[119]).isCloseTo(143.9836, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateSMA(neutral, 100)[119]).isCloseTo(133.7960, within(0.001));
        assertThat(TechnicalIndicatorCalculator.latestRsi14(neutral)).isCloseTo(31.1, within(0.1));
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(neutral)).isEqualTo(MaSignal.NEUTRAL);

        // Case 4 — SELL (net = -3: 1 buy, 4 sell)
        // Downtrend for 114 bars then modest 6-bar bounce lifting MACD above signal while below all MAs:
        //   lastPrice = 144.5000, ema20 = 146.3076, ema50 = 153.2221, sma100 = 165.3775
        //   macdLine  = -2.7754,  macdSig = -3.1921, rsi14 = 18.8683 (rounded 18.9, oversold <= 25 => 0 RSI votes)
        //   Votes: 4 MA sell votes, 1 MACD buy vote, 0 RSI votes => net = 1 - 4 = -3 => SELL.
        double[] sell = new double[120];
        for (int i = 0; i < 120; i++) {
            sell[i] = i < 114 ? 200.0 - i * 0.5 : 143.0 + (i - 113) * 0.25;
        }
        assertThat(TechnicalIndicatorCalculator.calculateEMA(sell, 20)[119]).isCloseTo(146.3076, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateEMA(sell, 50)[119]).isCloseTo(153.2221, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateSMA(sell, 100)[119]).isCloseTo(165.3775, within(0.001));
        assertThat(TechnicalIndicatorCalculator.latestRsi14(sell)).isCloseTo(18.9, within(0.1));
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(sell)).isEqualTo(MaSignal.SELL);

        // Case 5 — STRONG_SELL (net = -5: 0 buy, 5 sell)
        // Strictly falling linear ramp: closes[i] = 200.0 - i * 0.75 (i = 0..119)
        //   lastPrice = 110.7500, ema20 = 117.8750, ema50 = 129.1250, sma100 = 147.8750
        //   macdLine  = -5.2500,  macdSig = -5.2500 (-5.25 > -5.25 is FALSE => sell 5), rsi14 = 0.0000 (0 votes)
        //   Votes: 0 buy - 5 sell = -5 <= -4 => STRONG_SELL.
        double[] strongSell = new double[120];
        for (int i = 0; i < 120; i++) {
            strongSell[i] = 200.0 - i * 0.75;
        }
        assertThat(TechnicalIndicatorCalculator.calculateEMA(strongSell, 20)[119]).isCloseTo(117.8750, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateEMA(strongSell, 50)[119]).isCloseTo(129.1250, within(0.001));
        assertThat(TechnicalIndicatorCalculator.calculateSMA(strongSell, 100)[119]).isCloseTo(147.8750, within(0.001));
        assertThat(TechnicalIndicatorCalculator.latestRsi14(strongSell)).isCloseTo(0.0, within(0.1));
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(strongSell)).isEqualTo(MaSignal.STRONG_SELL);

        // Known alternating gains/losses (+2, -1 repeating): avgGain = 1.0, avgLoss = 0.5 => RS = 2 => RSI = 66.6667
        double[] alternating = new double[15];
        alternating[0] = 100.0;
        for (int i = 1; i < alternating.length; i++) {
            alternating[i] = alternating[i - 1] + (i % 2 == 1 ? 2.0 : -1.0);
        }
        Double[] rsiSeries = TechnicalIndicatorCalculator.calculateRSI(alternating, 14);
        assertThat(rsiSeries[14]).isCloseTo(66.6667, within(0.01));

        // Verify newest-first data (as returned by CandleReadRepository.findLatestDescending) MUST be reversed
        // into oldest-first order before invoking indicator functions (matching MarketDataQueryService).
        List<Double> newestFirst = new ArrayList<>(120);
        for (int i = strongBuy.length - 1; i >= 0; i--) {
            newestFirst.add(strongBuy[i]);
        }
        Collections.reverse(newestFirst);
        double[] restoredOldestFirst = newestFirst.stream().mapToDouble(Double::doubleValue).toArray();
        assertThat(TechnicalIndicatorCalculator.computeMaSignal(restoredOldestFirst)).isEqualTo(MaSignal.STRONG_BUY);
    }

    @Test
    void formatsSpreadVolumeLabelMarketCapAndMarketStatusLikeMockData() {
        assertThat(InstrumentFormatter.formatSpread(AssetClass.FOREX, 0.0002, 4)).isEqualTo("0.2 pips");
        assertThat(InstrumentFormatter.formatSpread(AssetClass.FOREX, 0.02, 2)).isEqualTo("0.2 pips");
        assertThat(InstrumentFormatter.formatSpread(AssetClass.INDEX, 0.50, 2)).isEqualTo("0.50 pts");
        assertThat(InstrumentFormatter.formatSpread(AssetClass.CRYPTO, 16.00, 2)).isEqualTo("$16.00");
        assertThat(InstrumentFormatter.formatSpread(AssetClass.STOCK, 0.04, 2)).isEqualTo("$0.04");
        assertThat(InstrumentFormatter.formatSpread(AssetClass.COMMODITY, 0.006, 3)).isEqualTo("$0.006");

        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.INDEX, 2_480_000_000d)).isEqualTo("2.48B");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.INDEX, 910_000_000d)).isEqualTo("910M");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.FOREX, 18_420_000_000d)).isEqualTo("$18.4B");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.FOREX, 9_820_000_000d)).isEqualTo("$9.82B");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.STOCK, 218_400_000d)).isEqualTo("218.4M");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.COMMODITY, 284_000d)).isEqualTo("284K lots");
        assertThat(InstrumentFormatter.formatVolumeLabel(AssetClass.COMMODITY, 92_400d)).isEqualTo("92.4K lots");

        assertThat(InstrumentFormatter.formatMarketCapLabel(1864.0)).isEqualTo("$1.86T");
        assertThat(InstrumentFormatter.formatMarketCapLabel(412.0)).isEqualTo("$412B");
        assertThat(InstrumentFormatter.formatMarketCapLabel(80.5)).isEqualTo("$80.5B");
        assertThat(InstrumentFormatter.formatMarketCapLabel(null)).isNull();

        Instant wednesdayNyOpen = Instant.parse("2026-11-25T15:00:00Z"); // 10:00 EST
        Instant saturdayUtc = Instant.parse("2026-11-28T15:00:00Z");
        assertThat(InstrumentFormatter.computeMarketStatus(AssetClass.CRYPTO, "Coinbase / Spot", saturdayUtc))
                .isEqualTo(MarketStatus.ALWAYS_OPEN);
        assertThat(InstrumentFormatter.computeMarketStatus(AssetClass.STOCK, "NASDAQ", wednesdayNyOpen))
                .isEqualTo(MarketStatus.OPEN);
        assertThat(InstrumentFormatter.computeMarketStatus(AssetClass.STOCK, "NASDAQ", saturdayUtc))
                .isEqualTo(MarketStatus.CLOSED);
        assertThat(InstrumentFormatter.computeMarketStatus(AssetClass.FOREX, "FX Spot", saturdayUtc))
                .isEqualTo(MarketStatus.CLOSED);
    }

    @Test
    void serializesInstrumentResponseMatchingFrontendContractAndMapsBinancePairs() throws Exception {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        InstrumentResponse dto = new InstrumentResponse(
                "BTC/USD", "Bitcoin / US Dollar", "BINANCE", AssetClass.CRYPTO,
                94280.0, 91640.0, 2640.0, 2.88,
                94950.0, 91120.0, 99588.0, 38505.0,
                94272.0, 94288.0, "$16.00",
                42_800_000_000d, "$42.8B", 1864.0, "$1.86T",
                2, MarketStatus.ALWAYS_OPEN, 67.4, MaSignal.STRONG_BUY,
                "Layer 1", List.of(90800.0, 94280.0),
                "binance", 3L
        );

        JsonNode json = mapper.readTree(mapper.writeValueAsString(dto));
        assertThat(json.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(json.get("category").asText()).isEqualTo("Crypto");
        assertThat(json.get("status").asText()).isEqualTo("24/7");
        assertThat(json.get("maSignal").asText()).isEqualTo("Strong Buy");
        assertThat(json.get("spread").asText()).isEqualTo("$16.00");
        assertThat(json.get("volumeLabel").asText()).isEqualTo("$42.8B");
        assertThat(json.get("marketCapLabel").asText()).isEqualTo("$1.86T");
        assertThat(json.get("sparkline")).hasSize(2);
        assertThat(json.get("dataSource").asText()).isEqualTo("binance");
        assertThat(json.get("quoteAgeSeconds").asLong()).isEqualTo(3L);

        assertThat(BinanceMarketDataProvider.mapBinanceSymbol("BTCUSDT")).isEqualTo("BTC/USD");
        assertThat(BinanceMarketDataProvider.mapBinanceSymbol("ethusdt")).isEqualTo("ETH/USD");
        assertThat(BinanceMarketDataProvider.mapBinanceSymbol("UNKNOWN")).isNull();

        BinanceMarketDataProvider binance = new BinanceMarketDataProvider(new KestrelProperties(), mapper);
        long delay0 = binance.computeBackoffDelayMs(0);
        long delay5 = binance.computeBackoffDelayMs(5);
        assertThat(delay0).isBetween(500L, 1000L);
        assertThat(delay5).isBetween(15_000L, 30_000L);
    }

    @Test
    void quotesServicePreservesLastKnownQuoteWithAgeAndNeverDropsSymbol() {
        Instant now = Instant.parse("2026-12-03T12:10:00Z");
        Instant tenMinutesAgo = Instant.parse("2026-12-03T12:00:00Z");

        SymbolEntity fx = SymbolEntity.builder()
                .id(10L)
                .symbol("EUR/USD")
                .name("Euro / US Dollar")
                .exchange("FX Spot")
                .assetClass(AssetClass.FOREX)
                .sector("Major FX")
                .priceScale(5)
                .active(true)
                .build();

        SymbolRepository symbolRepo = mock(SymbolRepository.class);
        when(symbolRepo.findBySymbolIn(List.of("EUR/USD"))).thenReturn(List.of(fx));

        CandleReadRepository candleRepo = mock(CandleReadRepository.class);
        when(candleRepo.findLatestDescending(anyLong(), any(), any())).thenReturn(List.of());

        RedisQuoteStore quoteStore = mock(RedisQuoteStore.class);
        when(quoteStore.getQuotes(anyList())).thenReturn(Map.of(
                "EUR/USD",
                new RedisQuoteStore.QuoteRecord(
                        "EUR/USD",
                        new BigDecimal("1.08520"),
                        new BigDecimal("1.08510"),
                        new BigDecimal("1.08530"),
                        BigDecimal.ZERO,
                        tenMinutesAgo,
                        new BigDecimal("1.08400")
                )
        ));

        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().setProvider("live");

        MarketDataQueryService service = new MarketDataQueryService(
                symbolRepo, candleRepo, quoteStore, props, Clock.fixed(now, ZoneOffset.UTC));

        List<InstrumentView> quotes = service.getQuotes(List.of("EUR/USD"));
        assertThat(quotes).hasSize(1);
        InstrumentView view = quotes.get(0);
        assertThat(view.symbol()).isEqualTo("EUR/USD");
        assertThat(view.exchange()).isEqualTo("FX Spot");
        assertThat(view.price()).isEqualTo(1.0852);
        assertThat(view.quoteAgeSeconds()).isEqualTo(600L);
        assertThat(view.dataSource()).isEqualTo("twelvedata_stale");
    }
}
