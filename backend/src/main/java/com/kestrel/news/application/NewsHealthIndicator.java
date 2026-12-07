package com.kestrel.news.application;

import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

/**
 * Non-critical Actuator health contributor for the financial news provider.
 * <p>
 * ALWAYS reports {@code UP} so an external Finnhub outage, exhausted budget, open circuit
 * breaker, or missing API key NEVER takes the application out of load-balancer rotation.
 * Details are hidden from unauthenticated callers ({@code show-details=when-authorized},
 * {@code roles=ADMIN}) and also exposed on {@code GET /api/v1/admin/news/status}.
 */
@Component("newsHealthIndicator")
public class NewsHealthIndicator implements HealthIndicator {

    private final NewsSyncService newsSyncService;

    public NewsHealthIndicator(NewsSyncService newsSyncService) {
        this.newsSyncService = newsSyncService;
    }

    @Override
    public Health health() {
        try {
            AdminNewsStatusView status = newsSyncService.getAdminOperationalStatus();
            Health.Builder builder = Health.up()
                    .withDetail("provider", status.provider())
                    .withDetail("state", status.state())
                    .withDetail("circuitBreaker", status.circuitBreakerState())
                    .withDetail("budgetMinuteRemaining", status.budgetMinuteRemaining())
                    .withDetail("budgetDayRemaining", status.budgetDayRemaining())
                    .withDetail("lastErrorCategory", status.lastErrorCategory());
            if (status.lastSyncAt() != null) {
                builder.withDetail("lastSyncAt", status.lastSyncAt().toString());
            }
            return builder.build();
        } catch (Exception ex) {
            // Still UP: news is strictly non-critical for service rotation
            return Health.up()
                    .withDetail("state", "DEGRADED")
                    .withDetail("lastErrorCategory", "STATUS_CHECK_ERROR")
                    .build();
        }
    }
}
