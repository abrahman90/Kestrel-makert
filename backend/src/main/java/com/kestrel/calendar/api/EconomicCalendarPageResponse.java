package com.kestrel.calendar.api;

import com.kestrel.calendar.application.EconomicCalendarPageView;

import java.util.List;

public record EconomicCalendarPageResponse(
        List<EconomicEventResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static EconomicCalendarPageResponse from(EconomicCalendarPageView view) {
        return new EconomicCalendarPageResponse(
                view.items().stream().map(EconomicEventResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
