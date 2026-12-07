package com.kestrel.calendar.provider;

import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.ImpactLevel;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.time.Instant;

/**
 * Abstraction for economic calendar data sources. Default implementation reads PostgreSQL
 * ({@code economic_events}); production live releases require a licensed calendar provider.
 */
public interface EconomicCalendarProvider {

    String providerName();

    Page<EconomicEventEntity> fetchEvents(
            Instant fromInclusive,
            Instant toExclusive,
            ImpactLevel impact,
            String currency,
            String country,
            Pageable pageable);
}
