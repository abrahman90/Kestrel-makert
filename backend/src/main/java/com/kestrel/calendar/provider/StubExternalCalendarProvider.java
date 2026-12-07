package com.kestrel.calendar.provider;

import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.ImpactLevel;
import com.kestrel.common.exception.KestrelException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.time.Instant;

/**
 * Disabled-by-default stub for a licensed external macro economic calendar vendor
 * (e.g. TradingEconomics, Econoday, Refinitiv).
 */
@Slf4j
@Component
public class StubExternalCalendarProvider implements EconomicCalendarProvider {

    @Override
    public String providerName() {
        return "external";
    }

    @Override
    public Page<EconomicEventEntity> fetchEvents(
            Instant fromInclusive,
            Instant toExclusive,
            ImpactLevel impact,
            String currency,
            String country,
            Pageable pageable) {
        log.warn("External calendar provider is a stub and disabled by default; configure a licensed vendor");
        throw new KestrelException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "CALENDAR_PROVIDER_UNAVAILABLE",
                "External economic calendar provider is not configured; live macro releases require a licensed provider");
    }
}
