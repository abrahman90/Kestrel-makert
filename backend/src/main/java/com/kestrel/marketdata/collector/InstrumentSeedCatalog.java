package com.kestrel.marketdata.collector;

import com.kestrel.common.util.AssetClass;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * Reference price, spread, volume, and market-cap baselines matching {@code src/data/mockMarketData.ts}.
 * Used by {@link SimulatedMarketDataProvider} and {@link HistoricalCandleBackfillService}.
 */
public final class InstrumentSeedCatalog {

    public record SeedProfile(
            String symbol,
            AssetClass assetClass,
            double price,
            double prevClose,
            double spreadWidth,
            double volume24h,
            Double marketCapBillions,
            int decimals
    ) {
        public double changePercent() {
            return prevClose == 0.0 ? 0.0 : ((price - prevClose) / prevClose) * 100.0;
        }
    }

    private static final Map<String, SeedProfile> PROFILES = new LinkedHashMap<>();

    static {
        // Indices
        add("SPX", AssetClass.INDEX, 5984.65, 5948.20, 0.50, 2_480_000_000d, null, 2);
        add("NDX", AssetClass.INDEX, 20892.40, 20695.10, 1.20, 1_840_000_000d, null, 2);
        add("DJI", AssetClass.INDEX, 44128.15, 44210.80, 2.50, 910_000_000d, null, 2);
        add("DAX", AssetClass.INDEX, 19412.80, 19338.40, 2.00, 645_000_000d, null, 2);
        add("FTSE", AssetClass.INDEX, 8246.30, 8279.10, 1.40, 512_000_000d, null, 2);

        // Forex
        add("EUR/USD", AssetClass.FOREX, 1.0542, 1.0514, 0.0002, 18_420_000_000d, null, 4);
        add("GBP/USD", AssetClass.FOREX, 1.2618, 1.2649, 0.0002, 9_820_000_000d, null, 4);
        add("USD/JPY", AssetClass.FOREX, 153.84, 154.62, 0.02, 14_150_000_000d, null, 2);
        add("AUD/USD", AssetClass.FOREX, 0.6514, 0.6488, 0.0002, 5_140_000_000d, null, 4);
        add("USD/CHF", AssetClass.FOREX, 0.8846, 0.8861, 0.0002, 4_230_000_000d, null, 4);
        add("GBP/JPY", AssetClass.FOREX, 194.250, 193.810, 0.030, 8_640_000_000d, null, 3);
        add("EUR/CAD", AssetClass.FOREX, 1.4820, 1.4835, 0.0003, 3_420_000_000d, null, 4);
        add("NZD/USD", AssetClass.FOREX, 0.5890, 0.5875, 0.0002, 2_890_000_000d, null, 4);
        add("USD/ZAR", AssetClass.FOREX, 18.1200, 18.0800, 0.0050, 1_950_000_000d, null, 4);

        // Crypto
        add("BTC/USD", AssetClass.CRYPTO, 94280.00, 91640.00, 16.00, 42_800_000_000d, 1864.0, 2);
        add("ETH/USD", AssetClass.CRYPTO, 3418.50, 3304.20, 1.20, 21_400_000_000d, 412.0, 2);
        add("SOL/USD", AssetClass.CRYPTO, 238.45, 229.80, 0.10, 6_420_000_000d, 113.0, 2);
        add("XRP/USD", AssetClass.CRYPTO, 1.4120, 1.4680, 0.0008, 4_850_000_000d, 80.5, 4);
        add("AVAX/USD", AssetClass.CRYPTO, 41.82, 40.35, 0.04, 1_120_000_000d, 17.1, 2);

        // Stocks
        add("NVDA", AssetClass.STOCK, 141.95, 136.40, 0.04, 218_400_000d, 3480.0, 2);
        add("AAPL", AssetClass.STOCK, 232.84, 229.87, 0.04, 48_200_000d, 3540.0, 2);
        add("MSFT", AssetClass.STOCK, 424.18, 421.65, 0.08, 21_400_000d, 3150.0, 2);
        add("TSLA", AssetClass.STOCK, 338.59, 352.56, 0.14, 98_500_000d, 1085.0, 2);
        add("AMZN", AssetClass.STOCK, 207.86, 204.60, 0.06, 36_900_000d, 2180.0, 2);
        add("META", AssetClass.STOCK, 565.11, 572.44, 0.22, 15_800_000d, 1425.0, 2);

        // Commodities
        add("XAU/USD", AssetClass.COMMODITY, 2634.80, 2612.40, 0.60, 284_000d, null, 2);
        add("XAG/USD", AssetClass.COMMODITY, 30.84, 30.42, 0.04, 92_400d, null, 2);
        add("WTI", AssetClass.COMMODITY, 68.74, 70.18, 0.04, 412_000d, null, 2);
        add("BRENT", AssetClass.COMMODITY, 72.62, 73.98, 0.06, 356_000d, null, 2);
        add("NGAS", AssetClass.COMMODITY, 3.384, 3.246, 0.006, 194_000d, null, 3);
    }

    private InstrumentSeedCatalog() {
    }

    private static void add(
            String symbol,
            AssetClass assetClass,
            double price,
            double prevClose,
            double spreadWidth,
            double volume24h,
            Double marketCapBillions,
            int decimals) {
        PROFILES.put(symbol, new SeedProfile(
                symbol, assetClass, price, prevClose, spreadWidth, volume24h, marketCapBillions, decimals));
    }

    public static Optional<SeedProfile> find(String symbol) {
        if (symbol == null) {
            return Optional.empty();
        }
        return Optional.ofNullable(PROFILES.get(symbol.trim().toUpperCase()));
    }

    public static SeedProfile fallbackFor(String symbol, AssetClass assetClass, int decimals) {
        return new SeedProfile(symbol, assetClass, 100.0, 100.0, 0.04, 1_000_000d, null, decimals);
    }
}
