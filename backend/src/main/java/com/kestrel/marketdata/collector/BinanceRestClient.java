package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;

/**
 * Fetches real historical OHLCV klines from Binance's public REST API (no API key required)
 * for supported crypto spot pairs. Supports {@code endTime}-cursor backwards paging (up to
 * 1000 bars per request) with exponential backoff + jitter retries and automatic fallback to
 * {@code data-api.binance.vision} when the primary host fails or returns HTTP 451.
 */
@Slf4j
@Component
public class BinanceRestClient {

    public static final int MAX_KLINES_PER_REQUEST = 1000;

    public record KlineFetchOutcome(
            List<CandleBatchWriter.CandleRow> candles,
            boolean providerReachable,
            String failureReason
    ) {
    }

    @FunctionalInterface
    interface HttpSender {
        HttpResponse<String> send(HttpRequest request) throws IOException, InterruptedException;
    }

    @FunctionalInterface
    interface BackoffSleeper {
        void sleep(long millis) throws InterruptedException;
    }

    private static final String VISION_FALLBACK_URL = "https://data-api.binance.vision";

    public static final Map<String, String> KESTREL_TO_BINANCE = Map.of(
            "BTC/USD", "BTCUSDT",
            "ETH/USD", "ETHUSDT",
            "SOL/USD", "SOLUSDT",
            "XRP/USD", "XRPUSDT",
            "AVAX/USD", "AVAXUSDT"
    );

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final HttpSender httpSender;
    private final BackoffSleeper sleeper;

    @Autowired
    public BinanceRestClient(KestrelProperties properties, ObjectMapper objectMapper) {
        this(properties, objectMapper, null, null);
    }

    BinanceRestClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            HttpSender customSender,
            BackoffSleeper customSleeper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBinance().getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .build();
        this.httpSender = customSender != null
                ? customSender
                : req -> this.httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        this.sleeper = customSleeper != null ? customSleeper : Thread::sleep;
    }

    public boolean supportsSymbol(String kestrelSymbol) {
        if (kestrelSymbol == null) {
            return false;
        }
        return KESTREL_TO_BINANCE.containsKey(kestrelSymbol.trim().toUpperCase(Locale.ROOT));
    }

    public static String toBinanceInterval(Timeframe timeframe) {
        return switch (timeframe) {
            case M1 -> "1m";
            case M5 -> "5m";
            case M15 -> "15m";
            case M30 -> "30m";
            case H1 -> "1h";
            case H4 -> "4h";
            case D1 -> "1d";
            case W1 -> "1w";
            case MO1 -> "1M";
        };
    }

    public List<CandleBatchWriter.CandleRow> fetchKlines(SymbolEntity symbol, Timeframe timeframe, int limit) {
        return fetchKlinesWithOutcome(symbol, timeframe, limit).candles();
    }

    public KlineFetchOutcome fetchKlinesWithOutcome(SymbolEntity symbol, Timeframe timeframe, int limit) {
        return fetchKlinesBeforeWithOutcome(symbol, timeframe, limit, null);
    }

    /**
     * Fetches up to 1000 klines ending at or before {@code endTimeMs} (inclusive, UTC epoch millis).
     * Retries transient timeouts, HTTP 429, and HTTP 5xx with exponential backoff + jitter.
     */
    public KlineFetchOutcome fetchKlinesBeforeWithOutcome(
            SymbolEntity symbol,
            Timeframe timeframe,
            int limit,
            Long endTimeMs) {
        if (symbol == null || timeframe == null) {
            return new KlineFetchOutcome(List.of(), false, "INVALID_ARGUMENT");
        }
        String binancePair = KESTREL_TO_BINANCE.get(symbol.getSymbol().trim().toUpperCase(Locale.ROOT));
        if (binancePair == null) {
            return new KlineFetchOutcome(List.of(), false, "UNSUPPORTED_SYMBOL");
        }

        int safeLimit = Math.max(10, Math.min(limit, MAX_KLINES_PER_REQUEST));
        String interval = toBinanceInterval(timeframe);
        String primaryBase = trimTrailingSlash(properties.getMarketdata().getBinance().getRestBaseUrl());
        if (primaryBase.isEmpty()) {
            primaryBase = VISION_FALLBACK_URL;
        }

        KlineFetchOutcome primary = requestKlinesWithRetries(
                primaryBase, binancePair, interval, safeLimit, endTimeMs, symbol, timeframe);
        if (!primary.candles().isEmpty() || (primary.providerReachable() && "EMPTY_SERIES".equals(primary.failureReason()))) {
            return primary;
        }
        if (!VISION_FALLBACK_URL.equalsIgnoreCase(primaryBase)) {
            KlineFetchOutcome fallback = requestKlinesWithRetries(
                    VISION_FALLBACK_URL, binancePair, interval, safeLimit, endTimeMs, symbol, timeframe);
            if (!fallback.candles().isEmpty() || fallback.providerReachable()) {
                return fallback;
            }
            return fallback;
        }
        return primary;
    }

    private KlineFetchOutcome requestKlinesWithRetries(
            String baseUrl,
            String binancePair,
            String interval,
            int limit,
            Long endTimeMs,
            SymbolEntity symbol,
            Timeframe timeframe) {
        int maxRetries = Math.max(0, Math.min(properties.getMarketdata().getDeepBackfill().getBinanceMaxRetries(), 5));
        long baseBackoffMs = Math.max(50L, properties.getMarketdata().getDeepBackfill().getBinanceRetryBackoffMs());
        KlineFetchOutcome lastOutcome = new KlineFetchOutcome(List.of(), false, "UNKNOWN");

        for (int attempt = 0; attempt <= maxRetries; attempt++) {
            lastOutcome = requestKlinesOnce(baseUrl, binancePair, interval, limit, endTimeMs, symbol, timeframe);
            if (!lastOutcome.candles().isEmpty() || lastOutcome.providerReachable()) {
                return lastOutcome;
            }
            if ("INTERRUPTED".equals(lastOutcome.failureReason()) || isNonRetryableHttp(lastOutcome.failureReason())) {
                return lastOutcome;
            }
            if (attempt < maxRetries) {
                long jitter = ThreadLocalRandom.current().nextLong(50L, 250L);
                long delayMs = Math.min(10_000L, (baseBackoffMs << attempt) + jitter);
                try {
                    sleeper.sleep(delayMs);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    return new KlineFetchOutcome(List.of(), false, "INTERRUPTED");
                }
            }
        }
        return lastOutcome;
    }

    private static boolean isNonRetryableHttp(String reason) {
        if (reason == null || !reason.startsWith("HTTP_")) {
            return false;
        }
        try {
            int code = Integer.parseInt(reason.substring(5));
            return code >= 400 && code < 500 && code != 429 && code != 408;
        } catch (NumberFormatException ex) {
            return false;
        }
    }

    private KlineFetchOutcome requestKlinesOnce(
            String baseUrl,
            String binancePair,
            String interval,
            int limit,
            Long endTimeMs,
            SymbolEntity symbol,
            Timeframe timeframe) {
        StringBuilder url = new StringBuilder(baseUrl)
                .append("/api/v3/klines?symbol=")
                .append(URLEncoder.encode(binancePair, StandardCharsets.UTF_8))
                .append("&interval=")
                .append(URLEncoder.encode(interval, StandardCharsets.UTF_8))
                .append("&limit=")
                .append(limit);
        if (endTimeMs != null && endTimeMs > 0L) {
            url.append("&endTime=").append(endTimeMs);
        }
        String host = extractHost(baseUrl);
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(url.toString()))
                    .timeout(Duration.ofSeconds(15))
                    .header("Accept", "application/json")
                    .GET()
                    .build();

            HttpResponse<String> response = httpSender.send(request);
            if (response.statusCode() != 200) {
                log.warn("Binance REST /api/v3/klines returned HTTP {} for {} {} ({})",
                        response.statusCode(), symbol.getSymbol(), timeframe.getCode(), host);
                return new KlineFetchOutcome(List.of(), false, "HTTP_" + response.statusCode());
            }
            List<CandleBatchWriter.CandleRow> rows = parseKlinesJson(
                    response.body(), symbol.getId(), symbol.getPriceScale(), timeframe);
            return new KlineFetchOutcome(rows, true, rows.isEmpty() ? "EMPTY_SERIES" : "OK");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return new KlineFetchOutcome(List.of(), false, "INTERRUPTED");
        } catch (Exception ex) {
            String reason = ex.getClass().getSimpleName();
            log.warn("Failed to fetch Binance klines for {} {} from {}: {} ({})",
                    symbol.getSymbol(), timeframe.getCode(), host, reason, ex.getMessage());
            return new KlineFetchOutcome(List.of(), false, reason);
        }
    }

    List<CandleBatchWriter.CandleRow> parseKlinesJson(
            String json,
            long symbolId,
            int priceScale,
            Timeframe timeframe) {
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isArray()) {
                return List.of();
            }
            int scale = Math.max(0, Math.min(priceScale, 8));
            List<CandleBatchWriter.CandleRow> rows = new ArrayList<>(root.size());
            for (JsonNode entry : root) {
                if (!entry.isArray() || entry.size() < 6) {
                    continue;
                }
                long openTimeMs = entry.get(0).asLong(-1L);
                if (openTimeMs <= 0L) {
                    continue;
                }
                BigDecimal open = new BigDecimal(entry.get(1).asText()).setScale(scale, RoundingMode.HALF_UP);
                BigDecimal high = new BigDecimal(entry.get(2).asText()).setScale(scale, RoundingMode.HALF_UP);
                BigDecimal low = new BigDecimal(entry.get(3).asText()).setScale(scale, RoundingMode.HALF_UP);
                BigDecimal close = new BigDecimal(entry.get(4).asText()).setScale(scale, RoundingMode.HALF_UP);
                BigDecimal volume = new BigDecimal(entry.get(5).asText()).setScale(4, RoundingMode.HALF_UP);
                if (open.compareTo(BigDecimal.ZERO) <= 0 || close.compareTo(BigDecimal.ZERO) <= 0) {
                    continue;
                }
                rows.add(new CandleBatchWriter.CandleRow(
                        symbolId,
                        timeframe,
                        Instant.ofEpochMilli(openTimeMs),
                        open,
                        high,
                        low,
                        close,
                        volume.max(BigDecimal.ZERO)
                ));
            }
            return rows;
        } catch (Exception ex) {
            log.warn("Failed to parse Binance klines JSON: {}", ex.getClass().getSimpleName());
            return List.of();
        }
    }

    private static String extractHost(String baseUrl) {
        try {
            URI uri = URI.create(baseUrl);
            return uri.getHost() != null ? uri.getHost() : "binance";
        } catch (Exception ex) {
            return "binance";
        }
    }

    private static String trimTrailingSlash(String value) {
        if (value == null) {
            return "";
        }
        String trimmed = value.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }
}
