package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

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

/**
 * Fetches real historical OHLCV klines from Binance's public REST API (no API key required)
 * for supported crypto spot pairs. Automatically falls back to {@code data-api.binance.vision}
 * if the primary host returns HTTP 451 (geo-restricted) or is unreachable.
 */
@Slf4j
@Component
public class BinanceRestClient {

    public record KlineFetchOutcome(
            List<CandleBatchWriter.CandleRow> candles,
            boolean providerReachable,
            String failureReason
    ) {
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

    public BinanceRestClient(KestrelProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        int connectTimeoutMs = Math.max(1000, properties.getMarketdata().getBinance().getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .build();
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
        if (symbol == null || timeframe == null) {
            return new KlineFetchOutcome(List.of(), false, "INVALID_ARGUMENT");
        }
        String binancePair = KESTREL_TO_BINANCE.get(symbol.getSymbol().trim().toUpperCase(Locale.ROOT));
        if (binancePair == null) {
            return new KlineFetchOutcome(List.of(), false, "UNSUPPORTED_SYMBOL");
        }

        int safeLimit = Math.max(10, Math.min(limit, 1000));
        String interval = toBinanceInterval(timeframe);
        String primaryBase = trimTrailingSlash(properties.getMarketdata().getBinance().getRestBaseUrl());
        if (primaryBase.isEmpty()) {
            primaryBase = VISION_FALLBACK_URL;
        }

        KlineFetchOutcome primary = requestKlines(primaryBase, binancePair, interval, safeLimit, symbol, timeframe);
        if (!primary.candles().isEmpty()) {
            return primary;
        }
        if (!VISION_FALLBACK_URL.equalsIgnoreCase(primaryBase)) {
            KlineFetchOutcome fallback = requestKlines(VISION_FALLBACK_URL, binancePair, interval, safeLimit, symbol, timeframe);
            if (!fallback.candles().isEmpty() || fallback.providerReachable()) {
                return fallback;
            }
            return fallback;
        }
        return primary;
    }

    private KlineFetchOutcome requestKlines(
            String baseUrl,
            String binancePair,
            String interval,
            int limit,
            SymbolEntity symbol,
            Timeframe timeframe) {
        String url = baseUrl + "/api/v3/klines?symbol="
                + URLEncoder.encode(binancePair, StandardCharsets.UTF_8)
                + "&interval=" + URLEncoder.encode(interval, StandardCharsets.UTF_8)
                + "&limit=" + limit;
        String host = extractHost(baseUrl);
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .header("Accept", "application/json")
                    .GET()
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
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
                    symbol.getSymbol(), timeframe.getCode(), host, reason, ex.getMessage(), ex);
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
