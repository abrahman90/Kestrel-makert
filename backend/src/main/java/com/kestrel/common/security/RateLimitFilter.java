package com.kestrel.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.ApiErrorResponse;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

@Component
public class RateLimitFilter extends OncePerRequestFilter {

    private static final Set<String> AUTH_PATHS = Set.of(
            "/api/v1/auth/login",
            "/api/v1/auth/register",
            "/api/v1/auth/registration/verify",
            "/api/v1/auth/registration/resend",
            "/api/v1/auth/registration/change-email",
            "/api/v1/auth/email-code/send",
            "/api/v1/auth/email-code/verify",
            "/api/v1/auth/forgot-password",
            "/api/v1/auth/reset-password",
            "/api/v1/auth/refresh",
            "/api/v1/auth/google"
    );

    private static final String WS_TICKET_PATH = "/api/v1/ws/ticket";

    private static final Set<String> HEAVY_PATHS = Set.of(
            "/api/v1/candles",
            "/api/v1/screener/run"
    );

    private static final Set<String> PORTFOLIO_WRITE_PATHS = Set.of(
            "/api/v1/portfolio/orders",
            "/api/v1/portfolio/deposits"
    );

    private static final String ADMIN_PATH_PREFIX = "/api/v1/admin/";
    private static final String ADMIN_NEWS_SYNC_PATH = "/api/v1/admin/news/sync";
    private static final String SHARED_LAYOUT_PREFIX = "/api/v1/shared/layouts/";
    private static final String CHART_ANALYTICS_PATH = "/api/v1/analytics/chart-metrics";

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    private final ConcurrentMap<String, BucketEntry> buckets = new ConcurrentHashMap<>();

    @Autowired
    public RateLimitFilter(KestrelProperties properties, ObjectMapper objectMapper) {
        this(properties, objectMapper, Clock.systemUTC());
    }

    RateLimitFilter(KestrelProperties properties, ObjectMapper objectMapper, Clock clock) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    private static final class BucketEntry {
        private final Bucket bucket;
        private final AtomicLong lastAccessedMillis;

        private BucketEntry(Bucket bucket, long nowMillis) {
            this.bucket = bucket;
            this.lastAccessedMillis = new AtomicLong(nowMillis);
        }

        private void touch(long nowMillis) {
            lastAccessedMillis.set(nowMillis);
        }

        private long lastAccessedMillis() {
            return lastAccessedMillis.get();
        }
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {

        String path = request.getRequestURI();
        Integer limitRpm = resolveLimitRpm(path);
        if (limitRpm == null) {
            filterChain.doFilter(request, response);
            return;
        }

        long nowMillis = clock.millis();
        if (buckets.size() >= properties.getRateLimit().getMaxBuckets()) {
            evictIdleBuckets(nowMillis);
        }

        String bucketKey = resolveBucketPrefix(path) + resolveClientIp(request);
        BucketEntry entry = buckets.computeIfAbsent(bucketKey, k -> new BucketEntry(createBucket(limitRpm), nowMillis));
        entry.touch(nowMillis);

        ConsumptionProbe probe = entry.bucket.tryConsumeAndReturnRemaining(1);
        if (probe.isConsumed()) {
            response.setHeader("X-Rate-Limit-Remaining", String.valueOf(probe.getRemainingTokens()));
            filterChain.doFilter(request, response);
            return;
        }

        long retryAfterSeconds = Math.max(1L, TimeUnit.NANOSECONDS.toSeconds(probe.getNanosToWaitForRefill()));
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setHeader("Retry-After", String.valueOf(retryAfterSeconds));

        ApiErrorResponse error = ApiErrorResponse.of(
                HttpStatus.TOO_MANY_REQUESTS.value(),
                "RATE_LIMIT_EXCEEDED",
                "Too many requests. Please retry after " + retryAfterSeconds + " seconds."
        );
        objectMapper.writeValue(response.getWriter(), error);
    }

    @Scheduled(fixedDelay = 300_000L)
    public void evictIdleBucketsScheduled() {
        evictIdleBuckets(clock.millis());
    }

    public int evictIdleBuckets(long nowMillis) {
        long idleTtlMillis = TimeUnit.MINUTES.toMillis(
                Math.max(1, properties.getRateLimit().getBucketIdleEvictionMinutes()));
        long cutoff = nowMillis - idleTtlMillis;
        int before = buckets.size();
        buckets.entrySet().removeIf(e -> e.getValue().lastAccessedMillis() < cutoff);
        return Math.max(0, before - buckets.size());
    }

    public int activeBucketCount() {
        return buckets.size();
    }

    public void clearBuckets() {
        buckets.clear();
    }

    private Integer resolveLimitRpm(String path) {
        if (AUTH_PATHS.contains(path)) {
            return properties.getRateLimit().getAuthRequestsPerMinute();
        }
        if (WS_TICKET_PATH.equals(path)) {
            return properties.getRateLimit().getWsTicketRequestsPerMinute();
        }
        if (PORTFOLIO_WRITE_PATHS.contains(path)) {
            return properties.getRateLimit().getPortfolioWriteRequestsPerMinute();
        }
        if (ADMIN_NEWS_SYNC_PATH.equals(path)) {
            return properties.getRateLimit().getAdminNewsSyncRequestsPerMinute();
        }
        if (path != null && path.startsWith(ADMIN_PATH_PREFIX)) {
            return properties.getRateLimit().getAdminRequestsPerMinute();
        }
        if (path != null && path.startsWith(SHARED_LAYOUT_PREFIX)) {
            return properties.getRateLimit().getSharedLayoutRequestsPerMinute();
        }
        if (CHART_ANALYTICS_PATH.equals(path)) {
            return properties.getRateLimit().getAnalyticsRequestsPerMinute();
        }
        if (HEAVY_PATHS.contains(path)) {
            return properties.getRateLimit().getHeavyRequestsPerMinute();
        }
        return null;
    }

    private String resolveBucketPrefix(String path) {
        if (AUTH_PATHS.contains(path)) {
            return "auth:";
        }
        if (WS_TICKET_PATH.equals(path)) {
            return "ws-ticket:";
        }
        if (PORTFOLIO_WRITE_PATHS.contains(path)) {
            return "portfolio-write:";
        }
        if (ADMIN_NEWS_SYNC_PATH.equals(path)) {
            return "admin-news-sync:";
        }
        if (path != null && path.startsWith(ADMIN_PATH_PREFIX)) {
            return "admin:";
        }
        if (CHART_ANALYTICS_PATH.equals(path)) {
            return "analytics:";
        }
        if (path != null && path.startsWith(SHARED_LAYOUT_PREFIX)) {
            return "shared-layout:";
        }
        return "heavy:";
    }

    private Bucket createBucket(int requestsPerMinute) {
        int safeLimit = Math.max(1, requestsPerMinute);
        return Bucket.builder()
                .addLimit(limit -> limit.capacity(safeLimit).refillGreedy(safeLimit, Duration.ofMinutes(1)))
                .build();
    }

    /**
     * Trusts X-Forwarded-For ONLY when the direct remote address matches a configured trusted proxy.
     */
    public String resolveClientIp(HttpServletRequest request) {
        String remoteAddr = request.getRemoteAddr() != null ? request.getRemoteAddr().trim() : "unknown";
        List<String> trustedProxies = properties.getRateLimit().getTrustedProxies();
        if (trustedProxies != null && trustedProxies.contains(remoteAddr)) {
            String forwarded = request.getHeader("X-Forwarded-For");
            if (forwarded != null && !forwarded.isBlank()) {
                return forwarded.split(",")[0].trim();
            }
        }
        return remoteAddr;
    }
}
