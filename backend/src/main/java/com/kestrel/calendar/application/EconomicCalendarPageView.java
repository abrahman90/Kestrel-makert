package com.kestrel.calendar.application;

import java.util.List;

public record EconomicCalendarPageView(
        List<EconomicEventView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
