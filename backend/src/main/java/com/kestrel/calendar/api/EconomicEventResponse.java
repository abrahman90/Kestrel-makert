package com.kestrel.calendar.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.calendar.application.EconomicEventView;
import com.kestrel.calendar.domain.EventSurprise;
import com.kestrel.calendar.domain.ImpactLevel;

import java.util.UUID;

/**
 * Matches frontend {@code EconomicEvent} in {@code src/types/market.ts} field-for-field.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record EconomicEventResponse(
        UUID id,
        String date,
        String time,
        String country,
        String currency,
        String event,
        ImpactLevel impact,
        String previous,
        String forecast,
        String actual,
        EventSurprise surprise,
        String description
) {
    public static EconomicEventResponse from(EconomicEventView v) {
        return new EconomicEventResponse(
                v.id(),
                v.date(),
                v.time(),
                v.country(),
                v.currency(),
                v.event(),
                v.impact(),
                v.previous(),
                v.forecast(),
                v.actual(),
                v.surprise(),
                v.description()
        );
    }
}
