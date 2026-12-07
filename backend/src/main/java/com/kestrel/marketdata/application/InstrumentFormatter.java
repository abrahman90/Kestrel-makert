package com.kestrel.marketdata.application;

import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.domain.MarketStatus;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.Locale;

/**
 * Formats spread, volumeLabel, marketCapLabel, and exchange market status to match
 * the frontend {@code Instrument} display contract in {@code src/data/mockMarketData.ts}.
 */
public final class InstrumentFormatter {

    private static final ZoneId NEW_YORK = ZoneId.of("America/New_York");
    private static final ZoneId LONDON = ZoneId.of("Europe/London");
    private static final ZoneId FRANKFURT = ZoneId.of("Europe/Berlin");

    private InstrumentFormatter() {
    }

    public static String formatSpread(AssetClass assetClass, double spreadValue, int decimals) {
        double safeSpread = Math.max(0.0, spreadValue);
        return switch (assetClass) {
            case FOREX -> {
                double pips = safeSpread * Math.pow(10, Math.max(0, decimals - 1));
                yield String.format(Locale.US, "%.1f pips", pips);
            }
            case INDEX -> String.format(Locale.US, "%.2f pts", safeSpread);
            case CRYPTO, STOCK, COMMODITY -> String.format(Locale.US, "$%." + decimals + "f", safeSpread);
        };
    }

    public static String formatVolumeLabel(AssetClass assetClass, double volume) {
        double v = Math.max(0.0, volume);
        String prefix = (assetClass == AssetClass.FOREX || assetClass == AssetClass.CRYPTO) ? "$" : "";
        String suffix = (assetClass == AssetClass.COMMODITY) ? " lots" : "";
        return prefix + formatCompactNumber(v) + suffix;
    }

    public static String formatMarketCapLabel(Double marketCapBillions) {
        if (marketCapBillions == null || marketCapBillions <= 0.0) {
            return null;
        }
        if (marketCapBillions >= 1000.0) {
            return String.format(Locale.US, "$%.2fT", marketCapBillions / 1000.0);
        }
        if (marketCapBillions >= 100.0 && Math.abs(marketCapBillions - Math.rint(marketCapBillions)) < 0.05) {
            return String.format(Locale.US, "$%.0fB", marketCapBillions);
        }
        return String.format(Locale.US, "$%.1fB", marketCapBillions);
    }

    public static MarketStatus computeMarketStatus(AssetClass assetClass, String exchange, Instant now) {
        if (assetClass == AssetClass.CRYPTO) {
            return MarketStatus.ALWAYS_OPEN;
        }

        ZonedDateTime utc = now.atZone(ZoneOffset.UTC);
        DayOfWeek utcDay = utc.getDayOfWeek();
        LocalTime utcTime = utc.toLocalTime();

        if (assetClass == AssetClass.FOREX || assetClass == AssetClass.COMMODITY) {
            // Closed from Friday 22:00 UTC to Sunday 22:00 UTC
            if (utcDay == DayOfWeek.SATURDAY) {
                return MarketStatus.CLOSED;
            }
            if (utcDay == DayOfWeek.FRIDAY && !utcTime.isBefore(LocalTime.of(22, 0))) {
                return MarketStatus.CLOSED;
            }
            if (utcDay == DayOfWeek.SUNDAY && utcTime.isBefore(LocalTime.of(22, 0))) {
                return MarketStatus.CLOSED;
            }
            return MarketStatus.OPEN;
        }

        String ex = exchange == null ? "" : exchange.toUpperCase(Locale.ROOT);
        if (ex.contains("LSE")) {
            ZonedDateTime ldn = now.atZone(LONDON);
            if (isWeekend(ldn.getDayOfWeek())) return MarketStatus.CLOSED;
            LocalTime t = ldn.toLocalTime();
            return (!t.isBefore(LocalTime.of(8, 0)) && t.isBefore(LocalTime.of(16, 30)))
                    ? MarketStatus.OPEN
                    : MarketStatus.CLOSED;
        }

        if (ex.contains("XETRA")) {
            ZonedDateTime fra = now.atZone(FRANKFURT);
            if (isWeekend(fra.getDayOfWeek())) return MarketStatus.CLOSED;
            LocalTime t = fra.toLocalTime();
            if (!t.isBefore(LocalTime.of(9, 0)) && t.isBefore(LocalTime.of(17, 30))) {
                return MarketStatus.OPEN;
            }
            if ((!t.isBefore(LocalTime.of(8, 0)) && t.isBefore(LocalTime.of(9, 0)))
                    || (!t.isBefore(LocalTime.of(17, 30)) && t.isBefore(LocalTime.of(22, 0)))) {
                return MarketStatus.EXTENDED;
            }
            return MarketStatus.CLOSED;
        }

        // Default: US Equities / US Indices (America/New_York)
        ZonedDateTime ny = now.atZone(NEW_YORK);
        if (isWeekend(ny.getDayOfWeek())) {
            return MarketStatus.CLOSED;
        }
        LocalTime t = ny.toLocalTime();
        if (!t.isBefore(LocalTime.of(9, 30)) && t.isBefore(LocalTime.of(16, 0))) {
            return MarketStatus.OPEN;
        }
        if ((!t.isBefore(LocalTime.of(4, 0)) && t.isBefore(LocalTime.of(9, 30)))
                || (!t.isBefore(LocalTime.of(16, 0)) && t.isBefore(LocalTime.of(20, 0)))) {
            return MarketStatus.EXTENDED;
        }
        return MarketStatus.CLOSED;
    }

    private static boolean isWeekend(DayOfWeek day) {
        return day == DayOfWeek.SATURDAY || day == DayOfWeek.SUNDAY;
    }

    private static String formatCompactNumber(double value) {
        if (value >= 1_000_000_000.0) {
            double b = value / 1_000_000_000.0;
            return b >= 10.0 ? String.format(Locale.US, "%.1fB", b) : String.format(Locale.US, "%.2fB", b);
        }
        if (value >= 1_000_000.0) {
            double m = value / 1_000_000.0;
            if (m >= 100.0 && Math.abs(m - Math.rint(m)) < 0.05) {
                return String.format(Locale.US, "%.0fM", m);
            }
            return String.format(Locale.US, "%.1fM", m);
        }
        if (value >= 1_000.0) {
            double k = value / 1_000.0;
            if (k >= 100.0 && Math.abs(k - Math.rint(k)) < 0.05) {
                return String.format(Locale.US, "%.0fK", k);
            }
            return String.format(Locale.US, "%.1fK", k);
        }
        return String.format(Locale.US, "%.0f", value);
    }
}
