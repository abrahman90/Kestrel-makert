package com.kestrel.calendar.api;

import com.kestrel.calendar.application.EconomicCalendarService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

@RestController
@RequestMapping("/api/v1/calendar")
@RequiredArgsConstructor
@Tag(name = "Economic Calendar", description = "Macro economic release calendar stored in UTC")
public class EconomicCalendarController {

    private final EconomicCalendarService calendarService;

    @GetMapping
    @Operation(summary = "List economic calendar events (defaults today to +7 days UTC, max 90-day span)")
    public EconomicCalendarPageResponse list(
            @RequestParam(value = "from", required = false)
            @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(value = "to", required = false)
            @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(value = "impact", required = false) String impact,
            @RequestParam(value = "currency", required = false) String currency,
            @RequestParam(value = "country", required = false) String country,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return EconomicCalendarPageResponse.from(
                calendarService.list(from, to, impact, currency, country, page, size));
    }
}
