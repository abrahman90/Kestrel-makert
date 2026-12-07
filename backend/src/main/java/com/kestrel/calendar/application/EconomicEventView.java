package com.kestrel.calendar.application;

import com.kestrel.calendar.domain.EventSurprise;
import com.kestrel.calendar.domain.ImpactLevel;

import java.util.UUID;

public record EconomicEventView(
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
}
