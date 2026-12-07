package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.AssetClass;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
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
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Keyless REST client for {@code biquote.io} supporting:
 * <ul>
 *   <li>Batch latest quotes via {@code GET /api/latest?symbols=EURUSD&amp;symbols=GBPJPY&amp;symbols=XAUUSD}</li>
 *   <li>Historical OHLC candles via {@code GET /api/{SYMBOL}/ohlc?interval={INTERVAL}&amp;limit={LIMIT}}</li>
 *   <li>SignalR hub negotiation via {@code POST /hubs/tick/negotiate?negotiateVersion=1}</li>
 * </ul>
 * Covers Forex, Gold/Metals ({@code XAU/USD}, {@code XAG/USD}), Commodities, and Indices while leaving
 * Crypto on Binance and Stocks on Twelve Data.
 */
@Slf4j
@Component
public class BiquoteClient implements MarketDataQuoteClient {

    private static final Pattern SLASH_SIX_CHAR_PAIR = Pattern.compile("^[A-Z]{3}/[A-Z]{3}$");
    private static final DateTimeFormatter SPACE_DATETIME_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    public record BiquoteTick(
            String canonicalSymbol,
            String providerSymbol,
            BigDecimal bid,
            BigDecimal ask,
            BigDecimal mid,
            Instant timestamp,
            String marketState,
            boolean stale,
            Long quoteAgeSeconds
    ) {
        public boolean isMarketClosed() {
            return marketState != null && "closed".equalsIgnoreCase(marketState.trim());
        }

        public BigDecimal effectivePrice() {
            if (mid != null && mid.compareTo(BigDecimal.ZERO) > 0) {
                return mid;
            }
            if (bid != null && ask != null && bid.compareTo(BigDecimal.ZERO) > 0 && ask.compareTo(BigDecimal.ZERO) > 0) {
                return bid.add(ask).divide(BigDecimal.valueOf(2), 8, RoundingMode.HALF_UP);
            }
            if (bid != null && bid.compareTo(BigDecimal.ZERO) > 0) {
                return bid;
            }
            return (ask != null && ask.compareTo(BigDecimal.ZERO) > 0) ? ask : null;
        }
    }

    public record OhlcFetchOutcome(
            List<CandleBatchWriter.CandleRow> candles,
            boolean providerReachable,
            String failureReason
    ) {
    }

    @FunctionalInterface
    interface HttpSender {
        HttpResponse<String> send(HttpRequest request) throws IOException, InterruptedException;
    }

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final MarketDataProviderHealthRegistry healthRegistry;
    private final ProviderSymbolMapper symbolMapper;
    private final Clock clock;
    private final HttpClient httpClient;
    private final HttpSender httpSender;

    @Autowired
    public BiquoteClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            ObjectProvider<MarketDataProviderHealthRegistry> healthRegistryProvider,
            ObjectProvider<ProviderSymbolMapper> symbolMapperProvider) {
        this(
                properties,
                objectMapper,
                healthRegistryProvider != null ? healthRegistryProvider.getIfAvailable() : null,
                symbolMapperProvider != null ? symbolMapperProvider.getIfAvailable() : null,
                Clock.systemUTC(),
                null
        );
    }

    BiquoteClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            MarketDataProviderHealthRegistry healthRegistry,
            ProviderSymbolMapper symbolMapper,
            Clock clock,
            HttpSender customSender) {
        this.properties = properties != null ? properties : new KestrelProperties();
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.healthRegistry = healthRegistry != null ? healthRegistry : new MarketDataProviderHealthRegistry(this.clock);
        this.symbolMapper = symbolMapper != null ? symbolMapper : new DefaultProviderSymbolMapper(this.properties);

        int connectTimeoutMs = Math.max(1000, this.properties.getMarketdata().getBiquote().getConnectTimeoutMs());
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.httpSender = customSender != null
                ? customSender
                : req -> this.httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    @Override
    public String providerName() {
        return MarketDataProviderHealthRegistry.PROVIDER_BIQUOTE;
    }

    @Override
    public boolean isConfigured() {
        boolean enabled = properties.getMarketdata().getBiquote().isEnabled();
        String baseUrl = properties.getMarketdata().getBiquote().getBaseUrl();
        if (!enabled || baseUrl == null || baseUrl.isBlank()) {
            ProviderHealthSnapshot current = healthRegistry.getSnapshot(providerName());
            if (current.status() != ProviderHealthState.DISABLED) {
                healthRegistry.markDisabled(providerName(), "DISABLED", "Biquote provider disabled in configuration");
            }
            return false;
        }
        if (healthRegistry.getSnapshot(providerName()).status() == ProviderHealthState.DISABLED) {
            healthRegistry.resetProvider(providerName());
        }
        return true;
    }

    @Override
    public boolean supportsAssetClass(AssetClass assetClass) {
        return assetClass == AssetClass.FOREX
                || assetClass == AssetClass.INDEX
                || assetClass == AssetClass.COMMODITY;
    }

    /**
     * Returns {@code true} for Forex pairs, Gold/Silver ({@code XAU/USD}, {@code XAG/USD}),
     * configured Commodity CFDs, and Indices ({@code SPX}, {@code NDX}, {@code DJI}, {@code DAX}, {@code FTSE}).
     * Leaves Binance crypto pairs on Binance and equity tickers on Twelve Data.
     */
    public boolean supportsSymbol(String canonicalSymbol) {
        if (canonicalSymbol == null || canonicalSymbol.isBlank()) {
            return false;
        }
        String normalized = canonicalSymbol.trim().toUpperCase(Locale.ROOT);
        if (BinanceRestClient.KESTREL_TO_BINANCE.containsKey(normalized)) {
            return false;
        }
        if (symbolMapper.configuredMappingsFor(providerName()).containsKey(normalized)) {
            return true;
        }
        return SLASH_SIX_CHAR_PAIR.matcher(normalized).matches();
    }

    public boolean supportsTimeframe(Timeframe timeframe) {
        return toBiquoteInterval(timeframe).isPresent();
    }

    public static Optional<String> toBiquoteInterval(Timeframe timeframe) {
        if (timeframe == null) {
            return Optional.empty();
        }
        return switch (timeframe) {
            case M1 -> Optional.of("1m");
            case M5 -> Optional.of("5m");
            case M15 -> Optional.of("15m");
            case M30 -> Optional.of("30m");
            case H1 -> Optional.of("1h");
            case H4 -> Optional.of("4h");
            case D1 -> Optional.of("1d");
            case W1, MO1 -> Optional.empty();
        };
    }

    public String toBiquoteSymbol(String canonicalSymbol) {
        return symbolMapper.toProviderSymbol(providerName(), canonicalSymbol);
    }

    public Optional<String> toCanonicalSymbol(String biquoteSymbol) {
        return symbolMapper.toCanonicalSymbol(providerName(), biquoteSymbol);
    }

    public MarketDataProviderHealthRegistry getHealthRegistry() {
        return healthRegistry;
    }

    @Override
    public ProviderHealthSnapshot getHealthSnapshot() {
        return healthRegistry.getSnapshot(providerName());
    }

    /**
     * Batch-fetches latest quotes from {@code GET /api/latest?symbols=EURUSD&amp;symbols=GBPJPY&amp;symbols=XAUUSD}.
     */
    public Map<String, BiquoteTick> fetchLatestTicks(List<String> canonicalSymbols) {
        if (!isConfigured() || canonicalSymbols == null || canonicalSymbols.isEmpty()) {
            return Map.of();
        }
        Map<String, String> bqToCanonical = new LinkedHashMap<>();
        for (String raw : canonicalSymbols) {
            if (raw == null || raw.isBlank()) {
                continue;
            }
            String canonical = raw.trim().toUpperCase(Locale.ROOT);
            if (!supportsSymbol(canonical)) {
                continue;
            }
            String bqSym = toBiquoteSymbol(canonical);
            if (!bqSym.isBlank()) {
                bqToCanonical.put(bqSym.toUpperCase(Locale.ROOT), canonical);
            }
        }
        if (bqToCanonical.isEmpty()) {
            return Map.of();
        }
        if (!healthRegistry.tryAcquireRequestPermit(providerName())) {
            return Map.of();
        }

        StringBuilder query = new StringBuilder();
        for (String bqSym : bqToCanonical.keySet()) {
            if (!query.isEmpty()) {
                query.append('&');
            }
            query.append("symbols=").append(URLEncoder.encode(bqSym, StandardCharsets.UTF_8));
        }

        String baseUrl = trimTrailingSlash(properties.getMarketdata().getBiquote().getBaseUrl());
        URI uri = URI.create(baseUrl + "/api/latest?" + query);
        int readTimeoutMs = Math.max(1000, properties.getMarketdata().getBiquote().getReadTimeoutMs());

        try {
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofMillis(readTimeoutMs))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpSender.send(request);
            int status = response.statusCode();
            if (status == 429) {
                Duration cooldown = parseRetryAfter(response)
                        .orElse(Duration.ofSeconds(Math.max(10L, properties.getMarketdata().getBiquote().getRateLimitCooldownSeconds())));
                healthRegistry.recordRateLimited(providerName(), 429, "Biquote /api/latest HTTP 429", cooldown);
                return Map.of();
            }
            if (status >= 500) {
                recordTransientHttpFailure(status, "Biquote /api/latest HTTP " + status);
                return Map.of();
            }
            if (status < 200 || status >= 300) {
                healthRegistry.releaseRecoveryProbeIfAborted(providerName());
                log.debug("Biquote /api/latest returned HTTP {}", status);
                return Map.of();
            }

            healthRegistry.recordSuccess(providerName(), status);
            return parseLatestResponse(response.body(), bqToCanonical);
        } catch (InterruptedException ex) {
            healthRegistry.releaseRecoveryProbeIfAborted(providerName());
            Thread.currentThread().interrupt();
            return Map.of();
        } catch (Exception ex) {
            recordTransientException(ex, "/api/latest");
            return Map.of();
        }
    }

    @Override
    public Map<String, TwelveDataClient.QuoteSnapshot> fetchLatestQuotes(List<String> canonicalSymbols) {
        Map<String, BiquoteTick> ticks = fetchLatestTicks(canonicalSymbols);
        if (ticks.isEmpty()) {
            return Map.of();
        }
        Map<String, TwelveDataClient.QuoteSnapshot> result = new LinkedHashMap<>();
        for (Map.Entry<String, BiquoteTick> entry : ticks.entrySet()) {
            BigDecimal price = entry.getValue().effectivePrice();
            if (price != null && price.compareTo(BigDecimal.ZERO) > 0) {
                result.put(
                        entry.getKey(),
                        new TwelveDataClient.QuoteSnapshot(price, null, BigDecimal.ZERO, entry.getValue().timestamp())
                );
            }
        }
        return result;
    }

    /**
     * Fetches historical OHLC candles from {@code GET /api/{SYMBOL}/ohlc?interval={INTERVAL}&amp;limit={LIMIT}}
     * and returns them strictly sorted ascending by UTC {@code openTime}.
     */
    public OhlcFetchOutcome fetchOhlcCandlesWithOutcome(SymbolEntity symbol, Timeframe timeframe, int limit) {
        if (!isConfigured()) {
            return new OhlcFetchOutcome(List.of(), false, "BIQUOTE_DISABLED");
        }
        if (symbol == null || timeframe == null) {
            return new OhlcFetchOutcome(List.of(), false, "INVALID_ARGUMENT");
        }
        String canonical = symbol.getSymbol().trim().toUpperCase(Locale.ROOT);
        if (!supportsSymbol(canonical)) {
            return new OhlcFetchOutcome(List.of(), true, "UNSUPPORTED_SYMBOL");
        }
        Optional<String> maybeInterval = toBiquoteInterval(timeframe);
        if (maybeInterval.isEmpty()) {
            return new OhlcFetchOutcome(List.of(), true, "UNSUPPORTED_TIMEFRAME");
        }
        if (!healthRegistry.tryAcquireRequestPermit(providerName())) {
            return new OhlcFetchOutcome(List.of(), false, "PROVIDER_PAUSED");
        }

        String bqSym = toBiquoteSymbol(canonical);
        int safeLimit = Math.max(10, Math.min(limit, 1000));
        String baseUrl = trimTrailingSlash(properties.getMarketdata().getBiquote().getBaseUrl());
        URI uri = URI.create(baseUrl + "/api/"
                + URLEncoder.encode(bqSym, StandardCharsets.UTF_8)
                + "/ohlc?interval=" + URLEncoder.encode(maybeInterval.get(), StandardCharsets.UTF_8)
                + "&limit=" + safeLimit);
        int readTimeoutMs = Math.max(1000, properties.getMarketdata().getBiquote().getReadTimeoutMs());

        try {
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofMillis(readTimeoutMs))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpSender.send(request);
            int status = response.statusCode();
            if (status == 429) {
                Duration cooldown = parseRetryAfter(response)
                        .orElse(Duration.ofSeconds(Math.max(10L, properties.getMarketdata().getBiquote().getRateLimitCooldownSeconds())));
                healthRegistry.recordRateLimited(providerName(), 429, "Biquote /ohlc HTTP 429", cooldown);
                return new OhlcFetchOutcome(List.of(), false, "HTTP_429");
            }
            if (status >= 500) {
                recordTransientHttpFailure(status, "Biquote /ohlc HTTP " + status);
                return new OhlcFetchOutcome(List.of(), false, "HTTP_" + status);
            }
            if (status == 404 || status == 400) {
                healthRegistry.recordSuccess(providerName(), status);
                return new OhlcFetchOutcome(List.of(), true, "HTTP_" + status);
            }
            if (status < 200 || status >= 300) {
                healthRegistry.releaseRecoveryProbeIfAborted(providerName());
                return new OhlcFetchOutcome(List.of(), false, "HTTP_" + status);
            }

            healthRegistry.recordSuccess(providerName(), status);
            List<CandleBatchWriter.CandleRow> rows = parseOhlcJson(
                    response.body(), symbol.getId(), symbol.getPriceScale(), timeframe);
            return new OhlcFetchOutcome(rows, true, rows.isEmpty() ? "EMPTY_SERIES" : "OK");
        } catch (InterruptedException ex) {
            healthRegistry.releaseRecoveryProbeIfAborted(providerName());
            Thread.currentThread().interrupt();
            return new OhlcFetchOutcome(List.of(), false, "INTERRUPTED");
        } catch (Exception ex) {
            recordTransientException(ex, "/ohlc");
            return new OhlcFetchOutcome(List.of(), false, ex.getClass().getSimpleName());
        }
    }

    /**
     * Performs SignalR hub negotiation ({@code POST /hubs/tick/negotiate?negotiateVersion=1})
     * returning the {@code connectionToken} or {@code connectionId} when available.
     */
    Optional<String> negotiateSignalRToken() {
        if (!isConfigured()) {
            return Optional.empty();
        }
        String baseUrl = trimTrailingSlash(properties.getMarketdata().getBiquote().getBaseUrl());
        String hubPath = normalizeLeadingSlash(properties.getMarketdata().getBiquote().getHubPath());
        URI uri = URI.create(baseUrl + hubPath + "/negotiate?negotiateVersion=1");
        int readTimeoutMs = Math.max(1000, properties.getMarketdata().getBiquote().getReadTimeoutMs());

        try {
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofMillis(readTimeoutMs))
                    .header("Accept", "application/json")
                    .POST(HttpRequest.BodyPublishers.noBody())
                    .build();
            HttpResponse<String> response = httpSender.send(request);
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                return Optional.empty();
            }
            JsonNode root = objectMapper.readTree(response.body());
            if (root == null || !root.isObject()) {
                return Optional.empty();
            }
            String token = root.path("connectionToken").asText("");
            if (token.isBlank()) {
                token = root.path("connectionId").asText("");
            }
            return token.isBlank() ? Optional.empty() : Optional.of(token);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception ex) {
            log.debug("Biquote SignalR negotiate skipped ({}): {}", ex.getClass().getSimpleName(), ex.getMessage());
            return Optional.empty();
        }
    }

    Map<String, BiquoteTick> parseLatestResponse(String json, Map<String, String> bqToCanonical) {
        Map<String, BiquoteTick> result = new LinkedHashMap<>();
        if (json == null || json.isBlank()) {
            return result;
        }
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null) {
                return result;
            }
            if (root.isArray()) {
                for (JsonNode item : root) {
                    parseTickNode(item, null, bqToCanonical).ifPresent(t -> result.put(t.canonicalSymbol(), t));
                }
                return result;
            }
            if (!root.isObject()) {
                return result;
            }
            // Envelope array variants: { "ticks": [...] } / { "quotes": [...] } / { "data": [...] }
            JsonNode arrayNode = root.has("ticks") ? root.get("ticks")
                    : (root.has("quotes") ? root.get("quotes")
                    : (root.has("data") && root.get("data").isArray() ? root.get("data") : null));
            if (arrayNode != null && arrayNode.isArray()) {
                for (JsonNode item : arrayNode) {
                    parseTickNode(item, null, bqToCanonical).ifPresent(t -> result.put(t.canonicalSymbol(), t));
                }
                return result;
            }
            // Single tick object: { "symbol": "EURUSD", "bid": ..., "ask": ... }
            if (root.has("symbol") && (root.has("bid") || root.has("ask") || root.has("mid") || root.has("price"))) {
                parseTickNode(root, null, bqToCanonical).ifPresent(t -> result.put(t.canonicalSymbol(), t));
                return result;
            }
            // Map of providerSymbol -> tick object: { "EURUSD": { "bid": ..., ... }, ... }
            JsonNode mapNode = (root.has("data") && root.get("data").isObject()) ? root.get("data") : root;
            for (Map.Entry<String, JsonNode> entry : mapNode.properties()) {
                if (entry.getValue() != null && entry.getValue().isObject()) {
                    parseTickNode(entry.getValue(), entry.getKey(), bqToCanonical)
                            .ifPresent(t -> result.put(t.canonicalSymbol(), t));
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to parse Biquote /api/latest JSON: {}", ex.getClass().getSimpleName());
        }
        return result;
    }

    public Optional<BiquoteTick> parseTickNode(JsonNode node) {
        return parseTickNode(node, null, Map.of());
    }

    Optional<BiquoteTick> parseTickNode(JsonNode node, String fallbackSymbolKey, Map<String, String> bqToCanonical) {
        if (node == null || !node.isObject()) {
            return Optional.empty();
        }
        String rawSym = node.path("symbol").asText("");
        if (rawSym.isBlank() && fallbackSymbolKey != null) {
            rawSym = fallbackSymbolKey;
        }
        if (rawSym.isBlank()) {
            return Optional.empty();
        }
        String providerSym = rawSym.trim().toUpperCase(Locale.ROOT);
        String canonical = (bqToCanonical != null && bqToCanonical.containsKey(providerSym))
                ? bqToCanonical.get(providerSym)
                : toCanonicalSymbol(providerSym).orElse(providerSym);

        BigDecimal bid = parsePositiveDecimal(node.get("bid"));
        BigDecimal ask = parsePositiveDecimal(node.get("ask"));
        BigDecimal mid = parsePositiveDecimal(node.get("mid"));
        if (mid == null) {
            mid = parsePositiveDecimal(node.get("price"));
        }
        if (mid == null) {
            mid = parsePositiveDecimal(node.get("last"));
        }
        if (mid == null && bid != null && ask != null) {
            mid = bid.add(ask).divide(BigDecimal.valueOf(2), 8, RoundingMode.HALF_UP);
        }
        if (mid == null && bid != null) {
            mid = bid;
        }
        if (mid == null && ask != null) {
            mid = ask;
        }
        if (mid == null) {
            return Optional.empty();
        }
        if (bid == null) {
            bid = mid;
        }
        if (ask == null) {
            ask = mid;
        }
        if (bid.compareTo(ask) > 0) {
            BigDecimal tmp = bid;
            bid = ask;
            ask = tmp;
        }

        Instant ts = parseFlexibleTimestamp(node.get("timestamp"));
        if (ts == null) {
            ts = parseFlexibleTimestamp(node.get("time"));
        }
        if (ts == null) {
            ts = parseFlexibleTimestamp(node.get("updatedAt"));
        }

        String marketState = node.has("marketState") && !node.get("marketState").isNull()
                ? node.get("marketState").asText("open")
                : "open";
        boolean stale = node.path("stale").asBoolean(false);
        Long ageSec = (node.has("quoteAgeSeconds") && node.get("quoteAgeSeconds").isNumber())
                ? node.get("quoteAgeSeconds").asLong()
                : null;

        return Optional.of(new BiquoteTick(canonical, providerSym, bid, ask, mid, ts, marketState, stale, ageSec));
    }

    List<CandleBatchWriter.CandleRow> parseOhlcJson(
            String json,
            long symbolId,
            int priceScale,
            Timeframe timeframe) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null) {
                return List.of();
            }
            JsonNode items = root.isArray() ? root
                    : (root.has("bars") ? root.get("bars")
                    : (root.has("candles") ? root.get("candles")
                    : (root.has("data") ? root.get("data") : null)));
            if (items == null || !items.isArray() || items.isEmpty()) {
                return List.of();
            }

            int scale = Math.max(0, Math.min(priceScale, 8));
            Map<Instant, CandleBatchWriter.CandleRow> byOpenTime = new LinkedHashMap<>();
            for (JsonNode bar : items) {
                if (bar == null || !bar.isObject()) {
                    continue;
                }
                Instant openTime = parseFlexibleTimestamp(bar.get("openTime"));
                if (openTime == null) {
                    openTime = parseFlexibleTimestamp(bar.get("timestamp"));
                }
                if (openTime == null) {
                    openTime = parseFlexibleTimestamp(bar.get("time"));
                }
                if (openTime == null) {
                    continue;
                }

                BigDecimal open = parsePositiveDecimal(bar.get("open"), scale);
                BigDecimal high = parsePositiveDecimal(bar.get("high"), scale);
                BigDecimal low = parsePositiveDecimal(bar.get("low"), scale);
                BigDecimal close = parsePositiveDecimal(bar.get("close"), scale);
                if (open == null || high == null || low == null || close == null) {
                    continue;
                }

                // Guarantee OHLC invariants (high >= max(O,H,L,C), low <= min(O,H,L,C))
                BigDecimal safeHigh = open.max(high).max(low).max(close);
                BigDecimal safeLow = open.min(high).min(low).min(close);

                BigDecimal volume = parseNonNegativeDecimal(bar.get("volume"), 4);
                if (volume.compareTo(BigDecimal.ZERO) == 0 && bar.has("tickVolume")) {
                    volume = parseNonNegativeDecimal(bar.get("tickVolume"), 4);
                }

                byOpenTime.put(openTime, new CandleBatchWriter.CandleRow(
                        symbolId,
                        timeframe,
                        openTime,
                        open,
                        safeHigh,
                        safeLow,
                        close,
                        volume
                ));
            }
            List<CandleBatchWriter.CandleRow> sorted = new ArrayList<>(byOpenTime.values());
            sorted.sort(Comparator.comparing(CandleBatchWriter.CandleRow::openTime));
            return sorted;
        } catch (Exception ex) {
            log.warn("Failed to parse Biquote /ohlc JSON: {}", ex.getClass().getSimpleName());
            return List.of();
        }
    }

    static Instant parseFlexibleTimestamp(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isNumber()) {
            long raw = node.asLong(0L);
            if (raw <= 0L) {
                return null;
            }
            return raw >= 100_000_000_000L ? Instant.ofEpochMilli(raw) : Instant.ofEpochSecond(raw);
        }
        String text = node.asText("").trim();
        if (text.isEmpty()) {
            return null;
        }
        try {
            if (text.chars().allMatch(Character::isDigit)) {
                long raw = Long.parseLong(text);
                if (raw <= 0L) {
                    return null;
                }
                return raw >= 100_000_000_000L ? Instant.ofEpochMilli(raw) : Instant.ofEpochSecond(raw);
            }
            if (text.length() == 10 && text.charAt(4) == '-' && text.charAt(7) == '-') {
                return LocalDate.parse(text, DateTimeFormatter.ISO_LOCAL_DATE).atStartOfDay(ZoneOffset.UTC).toInstant();
            }
            if (text.contains("T")) {
                return Instant.parse(text.endsWith("Z") || text.contains("+") || text.lastIndexOf('-') > 10
                        ? text : text + "Z");
            }
            return LocalDateTime.parse(text, SPACE_DATETIME_FMT).toInstant(ZoneOffset.UTC);
        } catch (Exception ex) {
            return null;
        }
    }

    private void recordTransientHttpFailure(int status, String summary) {
        KestrelProperties.Biquote cfg = properties.getMarketdata().getBiquote();
        healthRegistry.recordTransientFailure(
                providerName(),
                status,
                "TRANSIENT_SERVER",
                summary,
                Math.max(1, cfg.getCircuitBreakerFailureThreshold()),
                Duration.ofSeconds(Math.max(5L, cfg.getCircuitBreakerOpenSeconds()))
        );
    }

    private void recordTransientException(Exception ex, String endpoint) {
        KestrelProperties.Biquote cfg = properties.getMarketdata().getBiquote();
        String errType = ex.getClass().getSimpleName();
        log.warn("Biquote {} request failed: {} — {}", endpoint, ex.getClass().getName(), ex.getMessage(), ex);
        healthRegistry.recordTransientFailure(
                providerName(),
                null,
                "TRANSIENT_NETWORK",
                "Biquote " + endpoint + " failed: " + errType + (ex.getMessage() != null ? " (" + ex.getMessage() + ")" : ""),
                Math.max(1, cfg.getCircuitBreakerFailureThreshold()),
                Duration.ofSeconds(Math.max(5L, cfg.getCircuitBreakerOpenSeconds()))
        );
    }

    private static Optional<Duration> parseRetryAfter(HttpResponse<?> response) {
        if (response == null || response.headers() == null) {
            return Optional.empty();
        }
        Optional<String> header = response.headers().firstValue("Retry-After");
        if (header.isEmpty()) {
            return Optional.empty();
        }
        try {
            long sec = Long.parseLong(header.get().trim());
            return sec > 0 ? Optional.of(Duration.ofSeconds(sec)) : Optional.empty();
        } catch (NumberFormatException ignored) {
            return Optional.empty();
        }
    }

    private static BigDecimal parsePositiveDecimal(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        String raw = node.isNumber() ? node.decimalValue().toPlainString() : node.asText("").trim();
        if (raw.isEmpty()) {
            return null;
        }
        try {
            BigDecimal bd = new BigDecimal(raw);
            return bd.compareTo(BigDecimal.ZERO) > 0 ? bd : null;
        } catch (Exception ex) {
            return null;
        }
    }

    private static BigDecimal parsePositiveDecimal(JsonNode node, int scale) {
        BigDecimal bd = parsePositiveDecimal(node);
        return bd != null ? bd.setScale(scale, RoundingMode.HALF_UP) : null;
    }

    private static BigDecimal parseNonNegativeDecimal(JsonNode node, int scale) {
        if (node == null || node.isNull()) {
            return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
        }
        String raw = node.isNumber() ? node.decimalValue().toPlainString() : node.asText("").trim();
        if (raw.isEmpty()) {
            return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
        }
        try {
            BigDecimal bd = new BigDecimal(raw);
            return (bd.compareTo(BigDecimal.ZERO) < 0 ? BigDecimal.ZERO : bd).setScale(scale, RoundingMode.HALF_UP);
        } catch (Exception ex) {
            return BigDecimal.ZERO.setScale(scale, RoundingMode.HALF_UP);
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

    private static String normalizeLeadingSlash(String value) {
        if (value == null || value.isBlank()) {
            return "/hubs/tick";
        }
        String trimmed = value.trim();
        return trimmed.startsWith("/") ? trimmed : "/" + trimmed;
    }
}
