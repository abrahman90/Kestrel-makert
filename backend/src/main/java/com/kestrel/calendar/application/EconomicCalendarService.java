package com.kestrel.calendar.application;

import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.ImpactLevel;
import com.kestrel.calendar.provider.EconomicCalendarProvider;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
public class EconomicCalendarService {

    private static final DateTimeFormatter UTC_DATE_FMT = DateTimeFormatter.ISO_LOCAL_DATE;
    private static final DateTimeFormatter UTC_TIME_FMT = DateTimeFormatter.ofPattern("HH:mm 'UTC'");

    private final Map<String, EconomicCalendarProvider> providersByName;
    private final KestrelProperties properties;
    private final Counter providerFailuresCounter;
    private final Clock clock;

    public record DateRange(LocalDate from, LocalDate to, Instant fromInclusiveUtc, Instant toExclusiveUtc) {
    }

    @Autowired
    public EconomicCalendarService(
            List<EconomicCalendarProvider> providers,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this(providers, properties, meterRegistry, Clock.systemUTC());
    }

    public EconomicCalendarService(
            List<EconomicCalendarProvider> providers,
            KestrelProperties properties,
            MeterRegistry meterRegistry,
            Clock clock) {
        Map<String, EconomicCalendarProvider> map = new LinkedHashMap<>();
        for (EconomicCalendarProvider provider : providers) {
            map.put(provider.providerName().toLowerCase(Locale.ROOT), provider);
        }
        this.providersByName = map;
        this.properties = properties;
        this.clock = clock;
        this.providerFailuresCounter = Counter.builder("kestrel.calendar.provider.failures")
                .description("Failures encountered while querying the active economic calendar provider")
                .register(meterRegistry);
    }

    @Transactional(readOnly = true)
    public EconomicCalendarPageView list(
            LocalDate from,
            LocalDate to,
            String rawImpact,
            String rawCurrency,
            String rawCountry,
            int page,
            int size) {
        DateRange range = resolveAndValidateRange(
                from,
                to,
                properties.getCalendar().getDefaultRangeDays(),
                properties.getCalendar().getMaxRangeDays(),
                clock
        );

        ImpactLevel impact = parseImpact(rawImpact);
        String currency = normalizeOptional(rawCurrency);
        String country = normalizeOptional(rawCountry);

        int safePage = Math.max(0, page);
        int maxSize = Math.max(1, properties.getCalendar().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxSize);
        PageRequest pageable = PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.ASC, "scheduledAt"));

        EconomicCalendarProvider provider = resolveProvider();
        Page<EconomicEventEntity> result;
        try {
            result = provider.fetchEvents(
                    range.fromInclusiveUtc(), range.toExclusiveUtc(), impact, currency, country, pageable);
        } catch (RuntimeException ex) {
            providerFailuresCounter.increment();
            throw ex;
        }

        List<EconomicEventView> views = result.getContent().stream()
                .map(EconomicCalendarService::toView)
                .toList();

        return new EconomicCalendarPageView(
                views,
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    public static DateRange resolveAndValidateRange(
            LocalDate from,
            LocalDate to,
            int defaultRangeDays,
            int maxRangeDays,
            Clock clock) {
        LocalDate todayUtc = LocalDate.now(clock.withZone(ZoneOffset.UTC));
        int safeDefault = Math.max(1, defaultRangeDays);
        int safeMax = Math.max(1, maxRangeDays);

        LocalDate resolvedFrom = from != null ? from : todayUtc;
        LocalDate resolvedTo = to != null ? to : resolvedFrom.plusDays(safeDefault);

        if (resolvedTo.isBefore(resolvedFrom)) {
            throw KestrelException.badRequest("INVALID_DATE_RANGE", "'to' date must not be before 'from' date");
        }
        long spanDays = ChronoUnit.DAYS.between(resolvedFrom, resolvedTo);
        if (spanDays > safeMax) {
            throw KestrelException.badRequest(
                    "DATE_RANGE_TOO_LARGE",
                    "Requested date range (" + spanDays + " days) exceeds maximum of " + safeMax + " days");
        }

        Instant fromUtc = resolvedFrom.atStartOfDay(ZoneOffset.UTC).toInstant();
        Instant toExclusiveUtc = resolvedTo.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant();
        return new DateRange(resolvedFrom, resolvedTo, fromUtc, toExclusiveUtc);
    }

    private EconomicCalendarProvider resolveProvider() {
        String configured = properties.getCalendar().getProvider();
        String key = (configured == null || configured.isBlank()) ? "database" : configured.trim().toLowerCase(Locale.ROOT);
        EconomicCalendarProvider provider = providersByName.get(key);
        if (provider == null) {
            providerFailuresCounter.increment();
            throw KestrelException.badRequest("UNKNOWN_CALENDAR_PROVIDER", "Unsupported calendar provider: " + configured);
        }
        return provider;
    }

    private static ImpactLevel parseImpact(String rawImpact) {
        if (rawImpact == null || rawImpact.isBlank() || "All".equalsIgnoreCase(rawImpact.trim())) {
            return null;
        }
        try {
            return ImpactLevel.fromString(rawImpact.trim());
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_IMPACT_LEVEL", ex.getMessage());
        }
    }

    private static String normalizeOptional(String raw) {
        if (raw == null || raw.isBlank() || "All".equalsIgnoreCase(raw.trim())) {
            return null;
        }
        return raw.trim();
    }

    /**
     * Converts stored UTC {@code scheduledAt} deterministically into UTC {@code date}
     * ({@code YYYY-MM-DD}) and {@code time} ({@code HH:mm UTC}) strings for the frontend.
     */
    public static EconomicEventView toView(EconomicEventEntity entity) {
        ZonedDateTime utc = entity.getScheduledAt().atZone(ZoneOffset.UTC);
        return new EconomicEventView(
                entity.getId(),
                utc.toLocalDate().format(UTC_DATE_FMT),
                utc.format(UTC_TIME_FMT),
                escapeHtml(entity.getCountry()),
                escapeHtml(entity.getCurrency()),
                escapeHtml(entity.getEvent()),
                entity.getImpact(),
                escapeHtml(entity.getPrevious()),
                escapeHtml(entity.getForecast()),
                escapeHtml(entity.getActual()),
                entity.getSurprise(),
                escapeHtml(entity.getDescription())
        );
    }

    private static String escapeHtml(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String stripped = raw.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]", "").trim();
        StringBuilder sb = new StringBuilder(stripped.length() + 16);
        for (int i = 0; i < stripped.length(); i++) {
            char c = stripped.charAt(i);
            switch (c) {
                case '&' -> sb.append("&amp;");
                case '<' -> sb.append("&lt;");
                case '>' -> sb.append("&gt;");
                case '"' -> sb.append("&quot;");
                case '\'' -> sb.append("&#x27;");
                default -> sb.append(c);
            }
        }
        return sb.toString();
    }
}
