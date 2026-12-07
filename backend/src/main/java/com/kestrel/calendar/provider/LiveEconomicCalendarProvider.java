package com.kestrel.calendar.provider;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.ImpactLevel;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Real-time economic calendar provider ({@code CALENDAR_PROVIDER=live}) backed by the public
 * Forex Factory / FairEconomy weekly JSON feeds (this week + next week), cached in memory
 * for 15 minutes with automatic fallback to {@link DatabaseEconomicCalendarProvider}.
 */
@Slf4j
@Component
public class LiveEconomicCalendarProvider implements EconomicCalendarProvider {

    private static final List<String> FEED_URLS = List.of(
            "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
            "https://nfs.faireconomy.media/ff_calendar_nextweek.json"
    );

    private static final Duration CACHE_TTL = Duration.ofMinutes(15);
    private static final DateTimeFormatter UTC_TIME_FMT = DateTimeFormatter.ofPattern("HH:mm 'UTC'");

    private static final Map<String, String> CURRENCY_TO_COUNTRY = Map.ofEntries(
            Map.entry("USD", "United States"),
            Map.entry("EUR", "Euro Area"),
            Map.entry("GBP", "United Kingdom"),
            Map.entry("JPY", "Japan"),
            Map.entry("AUD", "Australia"),
            Map.entry("NZD", "New Zealand"),
            Map.entry("CAD", "Canada"),
            Map.entry("CHF", "Switzerland"),
            Map.entry("CNY", "China"),
            Map.entry("ZAR", "South Africa"),
            Map.entry("ALL", "Global")
    );

    private final DatabaseEconomicCalendarProvider fallbackProvider;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Clock clock;

    private volatile List<EconomicEventEntity> cachedEvents = List.of();
    private volatile Instant cacheExpiresAt = Instant.EPOCH;

    @Autowired
    public LiveEconomicCalendarProvider(
            DatabaseEconomicCalendarProvider fallbackProvider,
            ObjectMapper objectMapper) {
        this(fallbackProvider, objectMapper, Clock.systemUTC());
    }

    LiveEconomicCalendarProvider(
            DatabaseEconomicCalendarProvider fallbackProvider,
            ObjectMapper objectMapper,
            Clock clock) {
        this.fallbackProvider = fallbackProvider;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(6))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }

    @Override
    public String providerName() {
        return "live";
    }

    @Override
    public Page<EconomicEventEntity> fetchEvents(
            Instant fromInclusive,
            Instant toExclusive,
            ImpactLevel impact,
            String currency,
            String country,
            Pageable pageable) {

        List<EconomicEventEntity> allEvents = getOrRefreshEvents();
        if (allEvents.isEmpty()) {
            return fallbackProvider.fetchEvents(fromInclusive, toExclusive, impact, currency, country, pageable);
        }

        String normCurrency = (currency == null || currency.isBlank()) ? null : currency.trim().toUpperCase(Locale.ROOT);
        String normCountry = (country == null || country.isBlank()) ? null : country.trim().toLowerCase(Locale.ROOT);

        List<EconomicEventEntity> filtered = allEvents.stream()
                .filter(e -> !e.getScheduledAt().isBefore(fromInclusive) && e.getScheduledAt().isBefore(toExclusive))
                .filter(e -> impact == null || e.getImpact() == impact)
                .filter(e -> normCurrency == null || normCurrency.equalsIgnoreCase(e.getCurrency()))
                .filter(e -> normCountry == null || e.getCountry().toLowerCase(Locale.ROOT).contains(normCountry))
                .sorted(Comparator.comparing(EconomicEventEntity::getScheduledAt))
                .toList();

        // If the live feed has no events in the requested future window (e.g. beyond 2 weeks), return empty page cleanly
        int start = (int) Math.min(pageable.getOffset(), filtered.size());
        int end = Math.min(start + pageable.getPageSize(), filtered.size());
        List<EconomicEventEntity> pageContent = filtered.subList(start, end);
        return new PageImpl<>(pageContent, pageable, filtered.size());
    }

    private List<EconomicEventEntity> getOrRefreshEvents() {
        Instant now = clock.instant();
        if (!cachedEvents.isEmpty() && now.isBefore(cacheExpiresAt)) {
            return cachedEvents;
        }
        synchronized (this) {
            now = clock.instant();
            if (!cachedEvents.isEmpty() && now.isBefore(cacheExpiresAt)) {
                return cachedEvents;
            }
            Map<UUID, EconomicEventEntity> merged = new LinkedHashMap<>();
            for (String url : FEED_URLS) {
                for (EconomicEventEntity entity : fetchFeed(url)) {
                    merged.putIfAbsent(entity.getId(), entity);
                }
            }
            if (!merged.isEmpty()) {
                List<EconomicEventEntity> sorted = new ArrayList<>(merged.values());
                sorted.sort(Comparator.comparing(EconomicEventEntity::getScheduledAt));
                cachedEvents = List.copyOf(sorted);
                cacheExpiresAt = now.plus(CACHE_TTL);
                log.info("Synced {} real economic calendar events from live macro feeds", sorted.size());
            } else {
                // Short retry backoff if offline
                cacheExpiresAt = now.plusSeconds(60);
            }
            return cachedEvents;
        }
    }

    private List<EconomicEventEntity> fetchFeed(String url) {
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(10))
                    .header("Accept", "application/json")
                    .header("User-Agent", "KestrelMarkets/1.0")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                log.warn("Live economic calendar feed {} returned HTTP {}", url, response.statusCode());
                return List.of();
            }
            return parseFeedJson(response.body());
        } catch (Exception ex) {
            log.warn("Failed to fetch live economic calendar feed {}: {}", url, ex.getMessage());
            return List.of();
        }
    }

    List<EconomicEventEntity> parseFeedJson(String json) {
        List<EconomicEventEntity> events = new ArrayList<>();
        try {
            JsonNode root = objectMapper.readTree(json);
            if (root == null || !root.isArray()) {
                return events;
            }
            Instant now = clock.instant();
            for (JsonNode item : root) {
                String title = item.path("title").asText("").trim();
                String rawCurrency = item.path("country").asText("").trim().toUpperCase(Locale.ROOT);
                String rawDate = item.path("date").asText("").trim();
                String rawImpact = item.path("impact").asText("").trim();

                if (title.isEmpty() || rawCurrency.isEmpty() || rawDate.isEmpty()) {
                    continue;
                }
                Instant scheduledAt = parseIsoInstant(rawDate);
                if (scheduledAt == null) {
                    continue;
                }

                ImpactLevel impact = mapImpact(rawImpact);
                String countryName = CURRENCY_TO_COUNTRY.getOrDefault(rawCurrency, rawCurrency);
                String forecast = normalizeMetric(item.path("forecast").asText(""));
                String previous = normalizeMetric(item.path("previous").asText(""));
                String actual = normalizeMetric(item.path("actual").asText(""));
                if (actual.isEmpty()) {
                    actual = "—";
                }

                String key = rawCurrency + "|" + scheduledAt.getEpochSecond() + "|" + title;
                UUID id = UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
                var utc = scheduledAt.atZone(ZoneOffset.UTC);

                String desc = String.format(
                        "%s (%s) macroeconomic release — %s impact. Forecast: %s · Previous: %s.",
                        countryName,
                        rawCurrency,
                        impact.getLabel(),
                        forecast.isEmpty() ? "N/A" : forecast,
                        previous.isEmpty() ? "N/A" : previous
                );

                events.add(EconomicEventEntity.builder()
                        .id(id)
                        .eventDate(utc.toLocalDate())
                        .eventTime(utc.format(UTC_TIME_FMT))
                        .scheduledAt(scheduledAt)
                        .country(countryName)
                        .currency(rawCurrency)
                        .event(truncate(title, 200))
                        .impact(impact)
                        .previous(truncate(previous.isEmpty() ? "—" : previous, 40))
                        .forecast(truncate(forecast.isEmpty() ? "—" : forecast, 40))
                        .actual(truncate(actual, 40))
                        .description(desc)
                        .createdAt(now)
                        .build());
            }
        } catch (Exception ex) {
            log.warn("Failed to parse live economic calendar JSON: {}", ex.getMessage());
        }
        return events;
    }

    private static Instant parseIsoInstant(String rawDate) {
        try {
            return OffsetDateTime.parse(rawDate).toInstant();
        } catch (Exception ex) {
            try {
                return Instant.parse(rawDate);
            } catch (Exception ignored) {
                return null;
            }
        }
    }

    private static ImpactLevel mapImpact(String rawImpact) {
        if (rawImpact == null) {
            return ImpactLevel.LOW;
        }
        return switch (rawImpact.trim().toLowerCase(Locale.ROOT)) {
            case "high" -> ImpactLevel.HIGH;
            case "medium" -> ImpactLevel.MEDIUM;
            default -> ImpactLevel.LOW;
        };
    }

    private static String normalizeMetric(String value) {
        return value == null ? "" : value.trim();
    }

    private static String truncate(String value, int maxLen) {
        if (value == null) return "";
        return value.length() <= maxLen ? value : value.substring(0, maxLen);
    }
}
