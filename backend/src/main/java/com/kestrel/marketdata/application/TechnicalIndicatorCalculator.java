package com.kestrel.marketdata.application;

import com.kestrel.marketdata.domain.MaSignal;

import java.util.Arrays;

/**
 * Exact Java port of {@code src/utils/indicators.ts} and consensus rules from
 * {@code src/components/screens/TechnicalAnalysisScreen.tsx}.
 */
public final class TechnicalIndicatorCalculator {

    public record MacdResult(Double[] macd, Double[] signal, Double[] histogram) {
    }

    private TechnicalIndicatorCalculator() {
    }

    public static Double[] calculateSMA(double[] values, int period) {
        Double[] result = new Double[values.length];
        if (period <= 0 || values.length < period) {
            return result;
        }
        double sum = 0.0;
        for (int i = 0; i < values.length; i++) {
            sum += values[i];
            if (i >= period) {
                sum -= values[i - period];
            }
            if (i >= period - 1) {
                result[i] = sum / period;
            }
        }
        return result;
    }

    public static Double[] calculateEMA(double[] values, int period) {
        Double[] result = new Double[values.length];
        if (period <= 0 || values.length < period) {
            return result;
        }
        double k = 2.0 / (period + 1.0);
        double sum = 0.0;
        for (int i = 0; i < period; i++) {
            sum += values[i];
        }
        double ema = sum / period;
        result[period - 1] = ema;
        for (int i = period; i < values.length; i++) {
            ema = values[i] * k + ema * (1.0 - k);
            result[i] = ema;
        }
        return result;
    }

    public static Double[] calculateRSI(double[] values, int period) {
        Double[] result = new Double[values.length];
        if (period <= 0 || values.length <= period) {
            return result;
        }

        double gainSum = 0.0;
        double lossSum = 0.0;
        for (int i = 1; i <= period; i++) {
            double diff = values[i] - values[i - 1];
            if (diff >= 0.0) {
                gainSum += diff;
            } else {
                lossSum += Math.abs(diff);
            }
        }

        double avgGain = gainSum / period;
        double avgLoss = lossSum / period;
        result[period] = avgLoss == 0.0 ? 100.0 : 100.0 - (100.0 / (1.0 + avgGain / avgLoss));

        for (int i = period + 1; i < values.length; i++) {
            double diff = values[i] - values[i - 1];
            double gain = diff > 0.0 ? diff : 0.0;
            double loss = diff < 0.0 ? Math.abs(diff) : 0.0;
            avgGain = (avgGain * (period - 1) + gain) / period;
            avgLoss = (avgLoss * (period - 1) + loss) / period;
            result[i] = avgLoss == 0.0 ? 100.0 : 100.0 - (100.0 / (1.0 + avgGain / avgLoss));
        }
        return result;
    }

    public static MacdResult calculateMACD(double[] values, int fastPeriod, int slowPeriod, int signalPeriod) {
        Double[] fastEma = calculateEMA(values, fastPeriod);
        Double[] slowEma = calculateEMA(values, slowPeriod);
        Double[] macd = new Double[values.length];

        int validMacdStart = -1;
        for (int i = 0; i < values.length; i++) {
            if (fastEma[i] != null && slowEma[i] != null) {
                macd[i] = fastEma[i] - slowEma[i];
                if (validMacdStart == -1) {
                    validMacdStart = i;
                }
            }
        }

        Double[] signal = new Double[values.length];
        Double[] histogram = new Double[values.length];

        if (validMacdStart != -1) {
            int sliceLen = values.length - validMacdStart;
            double[] validSlice = new double[sliceLen];
            for (int i = 0; i < sliceLen; i++) {
                validSlice[i] = macd[validMacdStart + i];
            }
            Double[] signalSlice = calculateEMA(validSlice, signalPeriod);
            for (int i = 0; i < signalSlice.length; i++) {
                int targetIdx = validMacdStart + i;
                signal[targetIdx] = signalSlice[i];
                if (macd[targetIdx] != null && signal[targetIdx] != null) {
                    histogram[targetIdx] = macd[targetIdx] - signal[targetIdx];
                }
            }
        }

        return new MacdResult(macd, signal, histogram);
    }

    public static double latestRsi14(double[] closes) {
        if (closes == null || closes.length <= 14) {
            return 50.0;
        }
        Double[] rsi = calculateRSI(closes, 14);
        Double latest = rsi[rsi.length - 1];
        return latest == null ? 50.0 : Math.round(latest * 10.0) / 10.0;
    }

    /**
     * Exact 6-vote consensus from TechnicalAnalysisScreen.tsx:
     * EMA(20), EMA(50), SMA(100), EMA20>EMA50, MACD>Signal, RSI(14) momentum band.
     */
    public static MaSignal computeMaSignal(double[] closes) {
        if (closes == null || closes.length < 2) {
            return MaSignal.NEUTRAL;
        }
        double lastPrice = closes[closes.length - 1];
        Double[] emaFastArr = calculateEMA(closes, 20);
        Double[] emaSlowArr = calculateEMA(closes, 50);
        Double[] smaArr = calculateSMA(closes, 100);
        MacdResult macdObj = calculateMACD(closes, 12, 26, 9);
        Double[] rsiArr = calculateRSI(closes, 14);

        double emaFastVal = lastOrDefault(emaFastArr, lastPrice);
        double emaSlowVal = lastOrDefault(emaSlowArr, lastPrice);
        double smaVal = lastOrDefault(smaArr, lastPrice);
        double macdLine = lastOrDefault(macdObj.macd(), 0.0);
        double macdSig = lastOrDefault(macdObj.signal(), 0.0);
        double rsi = lastOrDefault(rsiArr, 50.0);

        int buyVotes = 0;
        int sellVotes = 0;
        if (lastPrice > emaFastVal) buyVotes++; else sellVotes++;
        if (lastPrice > emaSlowVal) buyVotes++; else sellVotes++;
        if (lastPrice > smaVal) buyVotes++; else sellVotes++;
        if (emaFastVal > emaSlowVal) buyVotes++; else sellVotes++;
        if (macdLine > macdSig) buyVotes++; else sellVotes++;
        if (rsi > 55.0 && rsi < 75.0) buyVotes++;
        else if (rsi < 45.0 && rsi > 25.0) sellVotes++;

        int net = buyVotes - sellVotes;
        if (net >= 4) return MaSignal.STRONG_BUY;
        if (net >= 1) return MaSignal.BUY;
        if (net <= -4) return MaSignal.STRONG_SELL;
        if (net <= -1) return MaSignal.SELL;
        return MaSignal.NEUTRAL;
    }

    private static double lastOrDefault(Double[] arr, double fallback) {
        if (arr == null || arr.length == 0) {
            return fallback;
        }
        Double v = arr[arr.length - 1];
        return v != null ? v : fallback;
    }

    public static double[] lastN(double[] values, int count) {
        if (values == null || values.length == 0) {
            return new double[0];
        }
        int start = Math.max(0, values.length - count);
        return Arrays.copyOfRange(values, start, values.length);
    }
}
