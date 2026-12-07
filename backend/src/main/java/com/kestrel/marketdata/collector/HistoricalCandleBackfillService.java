package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.aggregation.CandleTimeBuckets;
import com.kestrel.marketdata.application.RedisQuoteStore;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Idempotently backfills deterministic historical OHLCV candles across all 9 UTC timeframes
 * for every active symbol missing history, using fast JDBC batch upserts.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class HistoricalCandleBackfillService {

    private final SymbolRepository symbolRepository;
    private final CandleReadRepository candleReadRepository;
    private final CandleBatchWriter candleBatchWriter;
    private final RedisQuoteStore redisQuoteStore;
    private final KestrelProperties properties;

    public void backfillIfMissing() {
        int targetCount = Math.max(10, properties.getMarketdata().getSimulated().getBackfillCandleCount());
        List<SymbolEntity> symbols = symbolRepository.findByActiveTrueOrderByIdAsc();
        Instant now = Instant.now();

        int totalRowsInserted = 0;
        for (SymbolEntity symbol : symbols) {
            totalRowsInserted += backfillSymbolIfMissing(symbol, targetCount, now);
        }

        if (totalRowsInserted > 0) {
            log.info("Backfilled {} historical candles across {} active symbols", totalRowsInserted, symbols.size());
        } else {
            log.info("Historical candles already populated for all {} active symbols (idempotent skip)", symbols.size());
        }
    }

    /**
     * Idempotently backfills historical candles across all 9 timeframes and seeds an initial
     * Redis quote for a single symbol. Safe to call repeatedly on symbol creation or discovery.
     */
    public int backfillSymbolIfMissing(SymbolEntity symbol) {
        int targetCount = Math.max(10, properties.getMarketdata().getSimulated().getBackfillCandleCount());
        return backfillSymbolIfMissing(symbol, targetCount, Instant.now());
    }

    public static int recommendedDepthFor(Timeframe timeframe) {
        if (timeframe == null) {
            return 250;
        }
        return switch (timeframe) {
            case M1 -> 1500;
            case M5 -> 1000;
            case M15 -> 720;
            case M30 -> 500;
            case H1 -> 400;
            case H4 -> 300;
            case D1 -> 250;
            case W1 -> 156;
            case MO1 -> 60;
        };
    }

    int targetCountFor(Timeframe timeframe, int configuredBaseCount) {
        int calibrated = recommendedDepthFor(timeframe);
        if (configuredBaseCount <= 0 || configuredBaseCount == 250) {
            return calibrated;
        }
        double ratio = configuredBaseCount / 250.0;
        return Math.max(10, (int) Math.round(calibrated * ratio));
    }

    private int backfillSymbolIfMissing(SymbolEntity symbol, int configuredBaseCount, Instant now) {
        InstrumentSeedCatalog.SeedProfile profile = InstrumentSeedCatalog.find(symbol.getSymbol())
                .orElseGet(() -> InstrumentSeedCatalog.fallbackFor(
                        symbol.getSymbol(), symbol.getAssetClass(), symbol.getPriceScale()));

        int rowsInserted = 0;
        for (Timeframe timeframe : Timeframe.values()) {
            if (candleReadRepository.countByIdSymbolIdAndIdTimeframe(symbol.getId(), timeframe) > 0) {
                continue;
            }
            int tfCount = targetCountFor(timeframe, configuredBaseCount);
            List<CandleBatchWriter.CandleRow> rows = generateHistory(symbol, profile, timeframe, tfCount, now);
            candleBatchWriter.upsertBatch(rows);
            rowsInserted += rows.size();
        }

        // Only seed synthetic InstrumentSeedCatalog quotes into Redis when running in simulated mode;
        // in live/binance mode, never inject simulated seed prices as live quotes.
        String configuredProvider = properties.getMarketdata().getProvider();
        boolean isSimulatedMode = configuredProvider == null
                || configuredProvider.isBlank()
                || "simulated".equalsIgnoreCase(configuredProvider.trim());
        if (isSimulatedMode) {
            BigDecimal price = BigDecimal.valueOf(profile.price()).setScale(profile.decimals(), RoundingMode.HALF_UP);
            BigDecimal halfSpread = BigDecimal.valueOf(profile.spreadWidth() / 2.0)
                    .setScale(profile.decimals(), RoundingMode.HALF_UP);
            redisQuoteStore.seedQuoteIfAbsent(
                    symbol.getSymbol(),
                    price,
                    price.subtract(halfSpread).max(BigDecimal.valueOf(Math.pow(10, -profile.decimals()))),
                    price.add(halfSpread),
                    BigDecimal.valueOf(profile.volume24h()).setScale(2, RoundingMode.HALF_UP),
                    now
            );
        }
        return rowsInserted;
    }

    public List<CandleBatchWriter.CandleRow> generateHistory(
            SymbolEntity symbol,
            InstrumentSeedCatalog.SeedProfile profile,
            Timeframe timeframe,
            int count,
            Instant anchorNow) {

        Instant latestBucket = CandleTimeBuckets.bucketStart(timeframe, anchorNow);
        Instant[] bucketTimes = new Instant[count];
        bucketTimes[count - 1] = latestBucket;
        for (int i = count - 2; i >= 0; i--) {
            bucketTimes[i] = CandleTimeBuckets.previousBucketStart(timeframe, bucketTimes[i + 1]);
        }

        long symbolSeed = 0L;
        String symStr = symbol.getSymbol();
        for (int i = 0; i < symStr.length(); i++) {
            symbolSeed += (long) symStr.charAt(i) * (i + 17L);
        }
        long tfSeed = 0L;
        String tfCode = timeframe.getCode();
        for (int i = 0; i < tfCode.length(); i++) {
            tfSeed += tfCode.charAt(i);
        }
        SeededRandom rand = new SeededRandom(symbolSeed * 31L + tfSeed * 13L);

        double tfScale = Math.sqrt(timeframe.getDurationSeconds() / 3600.0);
        double baseVolPct = baseVolatilityFor(symbol.getAssetClass());
        double vol = baseVolPct * Math.max(0.35, Math.min(2.8, tfScale));

        double[] closes = new double[count];
        closes[count - 1] = profile.price();
        double netBias = profile.changePercent() >= 0.0 ? 0.08 : -0.08;

        for (int i = count - 2; i >= 0; i--) {
            double wave = Math.sin(i * 0.14) * vol * 0.45 + Math.cos(i * 0.05) * vol * 0.35;
            double shock = (rand.nextDouble() - 0.5) * 2.0 * vol + netBias * vol * 0.25;
            double prev = closes[i + 1] / (1.0 + shock + wave * 0.25);
            closes[i] = Math.max(prev, profile.price() * 0.35);
        }

        int scale = symbol.getPriceScale();
        List<CandleBatchWriter.CandleRow> rows = new ArrayList<>(count);
        BigDecimal prevClose = null;

        for (int i = 0; i < count; i++) {
            BigDecimal close = BigDecimal.valueOf(closes[i]).setScale(scale, RoundingMode.HALF_UP);
            BigDecimal open = (i == 0)
                    ? BigDecimal.valueOf(closes[i] * (1.0 + (rand.nextDouble() - 0.5) * vol * 0.6))
                    .setScale(scale, RoundingMode.HALF_UP)
                    : prevClose;

            double wickUp = Math.abs((rand.nextDouble() * 0.85 + 0.1) * vol * closes[i]);
            double wickDown = Math.abs((rand.nextDouble() * 0.85 + 0.1) * vol * closes[i]);

            BigDecimal maxOC = open.max(close);
            BigDecimal minOC = open.min(close);
            BigDecimal high = maxOC.add(BigDecimal.valueOf(wickUp)).setScale(scale, RoundingMode.HALF_UP);
            BigDecimal low = minOC.subtract(BigDecimal.valueOf(wickDown))
                    .max(BigDecimal.valueOf(Math.pow(10, -scale)))
                    .setScale(scale, RoundingMode.HALF_UP);
            if (high.compareTo(low) < 0) {
                high = low;
            }

            double baseVolume = Math.max(100.0, profile.volume24h() / 65.0);
            double rangeWeight = 1.0 + Math.abs(close.doubleValue() - open.doubleValue())
                    / Math.max(close.doubleValue() * vol, 1e-9);
            long volLong = Math.max(1L, Math.round(baseVolume * (0.45 + rand.nextDouble() * 1.1) * Math.min(rangeWeight, 2.4)));

            rows.add(new CandleBatchWriter.CandleRow(
                    symbol.getId(),
                    timeframe,
                    bucketTimes[i],
                    open,
                    high,
                    low,
                    close,
                    BigDecimal.valueOf(volLong)
            ));
            prevClose = close;
        }
        return rows;
    }

    private double baseVolatilityFor(AssetClass assetClass) {
        return switch (assetClass) {
            case CRYPTO -> 0.0085;
            case FOREX -> 0.0014;
            case COMMODITY -> 0.0042;
            case INDEX -> 0.0026;
            case STOCK -> 0.0052;
        };
    }

    private static final class SeededRandom {
        private long state;

        SeededRandom(long seed) {
            long s = seed % 2147483647L;
            if (s <= 0) {
                s += 2147483646L;
            }
            this.state = s;
        }

        double nextDouble() {
            state = (state * 16807L) % 2147483647L;
            return (state - 1.0) / 2147483646.0;
        }
    }
}
