package com.kestrel.news.provider;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.ApiKeyValidator;
import com.kestrel.common.config.KestrelProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;

/**
 * Resilient HTTP client for Finnhub REST news endpoints ({@code /news} and {@code /company-news}).
 * <ul>
 *   <li>Sends authentication exclusively via the {@code X-Finnhub-Token} HTTP header so the API key
 *       never appears in URLs, exceptions, or log statements.</li>
 *   <li>Enforces bounded concurrency, configurable connect/read timeouts, and exponential backoff
 *       with jitter on transient timeouts, DNS/TLS errors, and HTTP 5xx responses (never retries 4xx/401/403/429).</li>
 *   <li>Talks only to the configured Finnhub host and NEVER follows HTTP redirects.</li>
 * </ul>
 */
@Slf4j
@Component
public class FinnhubNewsClient {

    public record FetchBatchResult(
            List<FinnhubRawNewsItem> items,
            int malformedCount
    ) {
    }

    @FunctionalInterface
    public interface HttpSender {
        HttpResponse<String> send(HttpRequest request) throws IOException, InterruptedException;
    }

    @FunctionalInterface
    public interface BackoffSleeper {
        void sleep(long millis) throws InterruptedException;
    }

    public static class FinnhubClientException extends RuntimeException {
        private final boolean rateLimited;
        private final boolean authError;
        private final boolean transientError;
        private final int statusCode;
        private final String errorCategory;

        public FinnhubClientException(
                String message,
                int statusCode,
                boolean rateLimited,
                boolean authError,
                String errorCategory) {
            this(message, statusCode, rateLimited, authError, false, errorCategory);
        }

        public FinnhubClientException(
                String message,
                int statusCode,
                boolean rateLimited,
                boolean authError,
                boolean transientError,
                String errorCategory) {
            super(message);
            this.statusCode = statusCode;
            this.rateLimited = rateLimited;
            this.authError = authError;
            this.transientError = transientError;
            this.errorCategory = errorCategory;
        }

        public boolean isRateLimited() {
            return rateLimited;
        }

        public boolean isAuthError() {
            return authError;
        }

        public boolean isTransientError() {
            return transientError;
        }

        public int getStatusCode() {
            return statusCode;
        }

        public String getErrorCategory() {
            return errorCategory;
        }
    }

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final HttpSender httpSender;
    private final BackoffSleeper backoffSleeper;
    private final Semaphore concurrencyLimiter;

    @Autowired
    public FinnhubNewsClient(KestrelProperties properties, ObjectMapper objectMapper) {
        this(properties, objectMapper, null, Thread::sleep);
    }

    public FinnhubNewsClient(
            KestrelProperties properties,
            ObjectMapper objectMapper,
            HttpSender customSender,
            BackoffSleeper backoffSleeper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        KestrelProperties.Finnhub cfg = properties.getNews().getFinnhub();
        int connectMs = Math.max(1000, cfg.getConnectTimeoutMs());
        int maxConcurrency = Math.max(1, cfg.getMaxConcurrentRequests());
        this.concurrencyLimiter = new Semaphore(maxConcurrency, true);
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectMs))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        this.httpSender = customSender != null
                ? customSender
                : req -> this.httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        this.backoffSleeper = backoffSleeper != null ? backoffSleeper : Thread::sleep;
    }

    public FetchBatchResult fetchMarketNews(String category, long minId) {
        String encodedCat = URLEncoder.encode(category, StandardCharsets.UTF_8);
        String query = "category=" + encodedCat + (minId > 0 ? "&minId=" + minId : "");
        return executeGet("/news", query, "category:" + category);
    }

    public FetchBatchResult fetchCompanyNews(String symbol, LocalDate fromDate, LocalDate toDate) {
        String encodedSym = URLEncoder.encode(symbol, StandardCharsets.UTF_8);
        String query = "symbol=" + encodedSym + "&from=" + fromDate + "&to=" + toDate;
        return executeGet("/company-news", query, "symbol:" + symbol);
    }

    private FetchBatchResult executeGet(String path, String query, String contextLabel) {
        KestrelProperties.Finnhub cfg = properties.getNews().getFinnhub();
        ApiKeyValidator.ValidationResult keyValidation =
                ApiKeyValidator.validateApiKey("FINNHUB_API_KEY", cfg.getApiKey());
        if (!keyValidation.valid()) {
            throw new FinnhubClientException(
                    keyValidation.diagnostic(), 0, false, true, false,
                    "MISSING_KEY".equals(keyValidation.issueCode()) ? "AUTH_MISSING_KEY" : "AUTH_INVALID_CONFIG");
        }

        URI uri = buildValidatedUri(cfg.getBaseUrl(), path, query);

        int maxRetries = Math.max(1, cfg.getMaxRetries());
        long baseBackoffMs = Math.max(50L, cfg.getRetryBackoffMs());
        int readTimeoutMs = Math.max(1000, cfg.getReadTimeoutMs());
        String sanitizedKey = keyValidation.sanitizedValue();

        boolean permitAcquired = false;
        try {
            concurrencyLimiter.acquire();
            permitAcquired = true;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new FinnhubClientException(
                    "Finnhub request interrupted while awaiting concurrency permit", 0, false, false, true, "INTERRUPTED");
        }

        try {
            FinnhubClientException lastFailure = null;
            for (int attempt = 1; attempt <= maxRetries; attempt++) {
                HttpRequest request = HttpRequest.newBuilder(uri)
                        .GET()
                        .timeout(Duration.ofMillis(readTimeoutMs))
                        .header("Accept", "application/json")
                        .header("User-Agent", "Kestrel-NewsSync/1.0")
                        .header("X-Finnhub-Token", sanitizedKey)
                        .build();

                try {
                    log.debug("Finnhub request: provider=finnhub endpoint={} target={} attempt={}/{}",
                            path, contextLabel, attempt, maxRetries);
                    HttpResponse<String> response = httpSender.send(request);
                    int status = response.statusCode();

                    if (status == 429) {
                        log.warn("Finnhub request failed: provider=finnhub endpoint={} target={} httpStatus=429 errorCategory=HTTP_429 attempt={}/{}",
                                path, contextLabel, attempt, maxRetries);
                        throw new FinnhubClientException(
                                "Finnhub rate limit exceeded (HTTP 429)", 429, true, false, true, "HTTP_429");
                    }
                    if (status == 401 || status == 403) {
                        log.warn("Finnhub request failed: provider=finnhub endpoint={} target={} httpStatus={} errorCategory=HTTP_401_403 attempt={}/{}",
                                path, contextLabel, status, attempt, maxRetries);
                        throw new FinnhubClientException(
                                "Finnhub authentication error (HTTP " + status + ")", status, false, true, false, "HTTP_401_403");
                    }
                    if (status >= 300 && status < 400) {
                        log.warn("Finnhub request failed: provider=finnhub endpoint={} target={} httpStatus={} errorCategory=REDIRECT_BLOCKED",
                                path, contextLabel, status);
                        throw new FinnhubClientException(
                                "Finnhub redirect disallowed (HTTP " + status + ")", status, false, false, false, "REDIRECT_BLOCKED");
                    }
                    if (status >= 400 && status < 500) {
                        log.warn("Finnhub request failed: provider=finnhub endpoint={} target={} httpStatus={} errorCategory=HTTP_4XX",
                                path, contextLabel, status);
                        throw new FinnhubClientException(
                                "Finnhub client error (HTTP " + status + ")", status, false, false, false, "HTTP_4XX");
                    }
                    if (status >= 200 && status < 300) {
                        return parseResponseBody(response.body(), objectMapper);
                    }

                    // 5xx transient server error -> eligible for retry
                    lastFailure = new FinnhubClientException(
                            "Finnhub server error (HTTP " + status + ")", status, false, false, true, "HTTP_5XX");
                    log.warn("Finnhub transient server error: provider=finnhub endpoint={} target={} httpStatus={} errorCategory=HTTP_5XX attempt={}/{}",
                            path, contextLabel, status, attempt, maxRetries);
                } catch (FinnhubClientException ex) {
                    throw ex;
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new FinnhubClientException(
                            "Finnhub request interrupted", 0, false, false, true, "INTERRUPTED");
                } catch (Exception ex) {
                    // Log only exception class name (never message/URI/headers) to prevent accidental secret leaks
                    String exType = classifyTransportException(ex);
                    String category = isTimeoutException(ex) ? "NETWORK_TIMEOUT" : "NETWORK_ERROR";
                    lastFailure = new FinnhubClientException(
                            "Finnhub transport error: " + exType, 0, false, false, true, category);
                    log.warn("Finnhub transport error: provider=finnhub endpoint={} target={} errorCategory={} reason={} attempt={}/{}",
                            path, contextLabel, category, exType, attempt, maxRetries);
                }

                if (attempt < maxRetries) {
                    long delayMs = computeRetryDelayMs(attempt, baseBackoffMs);
                    try {
                        backoffSleeper.sleep(delayMs);
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new FinnhubClientException(
                                "Finnhub retry backoff interrupted", 0, false, false, true, "INTERRUPTED");
                    }
                }
            }

            throw lastFailure != null
                    ? lastFailure
                    : new FinnhubClientException("Finnhub request failed after retries", 0, false, false, true, "NETWORK_ERROR");
        } finally {
            if (permitAcquired) {
                concurrencyLimiter.release();
            }
        }
    }

    long computeRetryDelayMs(int attempt, long baseBackoffMs) {
        long exp = baseBackoffMs * (1L << Math.min(Math.max(0, attempt - 1), 5));
        long jitterBound = Math.max(1L, exp / 2L);
        long jitter = ThreadLocalRandom.current().nextLong(0L, jitterBound + 1L);
        return exp + jitter;
    }

    private static boolean isTimeoutException(Throwable ex) {
        Throwable cur = ex;
        int depth = 0;
        while (cur != null && depth < 8) {
            if (cur instanceof HttpConnectTimeoutException || cur instanceof HttpTimeoutException) {
                return true;
            }
            cur = cur.getCause();
            depth++;
        }
        return false;
    }

    private static String classifyTransportException(Throwable ex) {
        Throwable cur = ex;
        int depth = 0;
        while (cur != null && depth < 8) {
            if (cur instanceof HttpConnectTimeoutException) {
                return "HttpConnectTimeoutException";
            }
            if (cur instanceof HttpTimeoutException) {
                return "HttpTimeoutException";
            }
            if (cur instanceof SSLHandshakeException) {
                return "SSLHandshakeException";
            }
            if (cur instanceof SSLException) {
                return "SSLException";
            }
            if (cur instanceof UnknownHostException) {
                return "UnknownHostException";
            }
            cur = cur.getCause();
            depth++;
        }
        return ex.getClass().getSimpleName();
    }

    private static URI buildValidatedUri(String configuredBaseUrl, String path, String query) {
        String baseUrl = (configuredBaseUrl == null || configuredBaseUrl.isBlank())
                ? "https://finnhub.io/api/v1"
                : configuredBaseUrl.trim();
        while (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        URI parsedBase;
        try {
            parsedBase = URI.create(baseUrl);
        } catch (IllegalArgumentException ex) {
            throw new FinnhubClientException("Invalid Finnhub baseUrl", 0, false, false, false, "INVALID_CONFIG");
        }
        String scheme = parsedBase.getScheme();
        if (scheme == null || (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme))
                || parsedBase.getHost() == null || parsedBase.getHost().isBlank()) {
            throw new FinnhubClientException(
                    "Finnhub baseUrl must use http/https with an explicit host", 0, false, false, false, "INVALID_CONFIG");
        }
        URI target = URI.create(baseUrl + path + "?" + query);
        if (!parsedBase.getHost().equalsIgnoreCase(target.getHost())) {
            throw new FinnhubClientException(
                    "Finnhub target host mismatch", 0, false, false, false, "HOST_MISMATCH");
        }
        return target;
    }

    /**
     * Defensively parses a Finnhub JSON payload. Handles HTTP-200 error objects
     * ({@code {"error":"..."}}), non-array bodies, null fields, and wrong JSON types
     * per item so a single malformed item never fails the rest of the batch.
     */
    public static FetchBatchResult parseResponseBody(String rawBody, ObjectMapper mapper) {
        if (rawBody == null || rawBody.isBlank()) {
            return new FetchBatchResult(List.of(), 0);
        }
        JsonNode root;
        try {
            root = mapper.readTree(rawBody);
        } catch (Exception ex) {
            throw new FinnhubClientException("Malformed JSON response from Finnhub", 200, false, false, false, "PARSE_ERROR");
        }

        if (root == null || root.isNull()) {
            return new FetchBatchResult(List.of(), 0);
        }

        if (root.isObject() && root.has("error")) {
            String errText = safeText(root.get("error"));
            String lower = errText == null ? "" : errText.toLowerCase(Locale.ROOT);
            boolean rateLim = lower.contains("limit");
            boolean authErr = lower.contains("invalid api key") || lower.contains("api key") || lower.contains("unauthorized");
            throw new FinnhubClientException(
                    "Finnhub API returned error payload",
                    200,
                    rateLim,
                    authErr,
                    rateLim,
                    authErr ? "HTTP_401_403" : (rateLim ? "HTTP_429" : "API_ERROR_BODY"));
        }

        if (!root.isArray()) {
            throw new FinnhubClientException(
                    "Expected JSON array from Finnhub news endpoint", 200, false, false, false, "PARSE_ERROR");
        }

        List<FinnhubRawNewsItem> items = new ArrayList<>(root.size());
        int malformed = 0;
        for (JsonNode node : root) {
            if (node == null || !node.isObject()) {
                malformed++;
                continue;
            }
            Long id = safeLong(node.get("id"));
            Long datetime = safeLong(node.get("datetime"));
            String headline = safeText(node.get("headline"));
            String url = safeText(node.get("url"));
            if (id == null || id <= 0 || datetime == null || datetime <= 0) {
                malformed++;
                continue;
            }
            String category = safeText(node.get("category"));
            String summary = safeText(node.get("summary"));
            String source = safeText(node.get("source"));
            String image = safeText(node.get("image"));
            String related = safeText(node.get("related"));

            items.add(new FinnhubRawNewsItem(
                    id,
                    category == null ? "" : category,
                    datetime,
                    headline == null ? "" : headline,
                    summary == null ? "" : summary,
                    source == null ? "" : source,
                    url == null ? "" : url,
                    image,
                    related == null ? "" : related
            ));
        }

        return new FetchBatchResult(items, malformed);
    }

    private static Long safeLong(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isIntegralNumber()) {
            return node.asLong();
        }
        if (node.isTextual()) {
            String txt = node.asText().trim();
            if (txt.isEmpty()) {
                return null;
            }
            try {
                return Long.parseLong(txt);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private static String safeText(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isTextual()) {
            return node.asText();
        }
        if (node.isNumber() || node.isBoolean()) {
            return node.asText();
        }
        return null;
    }
}
