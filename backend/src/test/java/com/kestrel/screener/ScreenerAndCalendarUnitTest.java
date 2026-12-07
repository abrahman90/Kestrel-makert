package com.kestrel.screener;

import com.kestrel.calendar.application.EconomicCalendarService;
import com.kestrel.calendar.application.EconomicEventView;
import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.EventSurprise;
import com.kestrel.calendar.domain.ImpactLevel;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.application.InstrumentSnapshot;
import com.kestrel.news.application.NewsService;
import com.kestrel.screener.application.ScreenerFilter;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ScreenerAndCalendarUnitTest {

    @Test
    void screenerFilterHandlesEmptyBoundsBoundariesAndRejectsInvalidText() {
        InstrumentSnapshot nvda = new InstrumentSnapshot(
                "NVDA", "NVIDIA Corporation", "NASDAQ", AssetClass.STOCK,
                141.95, 136.40, 5.55, 4.07, 143.10, 136.10, 152.89, 46.80,
                141.93, 141.97, "$0.04", 218_400_000, "218.4M", 3480.0, "$3.48T",
                2, "Open", 66.2, "Strong Buy", "Semiconductors", List.of(140.0, 141.95)
        );

        // Empty "" and null bounds mean "no bound"
        ScreenerFilter emptyFilter = ScreenerFilter.parse("All", "", null, "", "", "All", "", "");
        assertThat(emptyFilter.matches(nvda)).isTrue();

        // Exact inclusive boundary: price == minPrice, rsi == minRsi, changePercent == maxChangePct
        ScreenerFilter exactBoundary = ScreenerFilter.parse(
                "Stocks", "4.07", "4.07", "66.2", "66.2", "Strong Buy", "141.95", "141.95");
        assertThat(exactBoundary.matches(nvda)).isTrue();

        // Strictly outside boundary -> no match
        ScreenerFilter aboveMin = ScreenerFilter.parse("Stocks", "", "", "", "", "All", "141.96", "");
        assertThat(aboveMin.matches(nvda)).isFalse();

        ScreenerFilter wrongMa = ScreenerFilter.parse("All", "", "", "", "", "Sell", "", "");
        assertThat(wrongMa.matches(nvda)).isFalse();

        // Non-numeric text rejected with 400 INVALID_FILTER_BOUND
        assertThatThrownBy(() -> ScreenerFilter.parse("All", "not-a-number", "", "", "", "All", "", ""))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_FILTER_BOUND");

        // min > max rejected with 400 INVALID_FILTER_RANGE
        assertThatThrownBy(() -> ScreenerFilter.parse("All", "", "", "70", "40", "All", "", ""))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_FILTER_RANGE");
    }

    @Test
    void calendarValidatesDateRangesAndFormatsUtcDateAndTime() {
        Clock fixed = Clock.fixed(Instant.parse("2026-11-25T10:00:00Z"), ZoneOffset.UTC);

        // Default range: today to +7 days
        EconomicCalendarService.DateRange def =
                EconomicCalendarService.resolveAndValidateRange(null, null, 7, 90, fixed);
        assertThat(def.from()).isEqualTo(LocalDate.of(2026, 11, 25));
        assertThat(def.to()).isEqualTo(LocalDate.of(2026, 12, 2));

        // Exact 90-day span allowed
        EconomicCalendarService.DateRange maxOk = EconomicCalendarService.resolveAndValidateRange(
                LocalDate.of(2026, 11, 1), LocalDate.of(2027, 1, 30), 7, 90, fixed);
        assertThat(maxOk.from()).isEqualTo(LocalDate.of(2026, 11, 1));

        // 91-day span rejected
        assertThatThrownBy(() -> EconomicCalendarService.resolveAndValidateRange(
                LocalDate.of(2026, 11, 1), LocalDate.of(2027, 1, 31), 7, 90, fixed))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("DATE_RANGE_TOO_LARGE");

        // to < from rejected
        assertThatThrownBy(() -> EconomicCalendarService.resolveAndValidateRange(
                LocalDate.of(2026, 11, 26), LocalDate.of(2026, 11, 25), 7, 90, fixed))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_DATE_RANGE");

        // UTC Instant converts deterministically to YYYY-MM-DD and HH:mm UTC
        EconomicEventEntity entity = EconomicEventEntity.builder()
                .id(UUID.randomUUID())
                .scheduledAt(Instant.parse("2026-11-25T13:30:00Z"))
                .country("United States")
                .currency("USD")
                .event("Core PCE <MoM>")
                .impact(ImpactLevel.HIGH)
                .previous("0.2%")
                .forecast("0.3%")
                .actual("0.3%")
                .surprise(EventSurprise.INLINE)
                .description("Inflation gauge")
                .build();
        EconomicEventView view = EconomicCalendarService.toView(entity);
        assertThat(view.date()).isEqualTo("2026-11-25");
        assertThat(view.time()).isEqualTo("13:30 UTC");
        assertThat(view.event()).isEqualTo("Core PCE &lt;MoM&gt;");
    }

    @Test
    void newsSanitizesHtmlAndRestrictsImageUrlsToHttpHttpsOnly() {
        assertThat(NewsService.sanitizeText("<img src=x onerror=alert(1)>"))
                .isEqualTo("&lt;img src=x onerror=alert(1)&gt;");
        assertThat(NewsService.sanitizeHttpImageUrl("https://cdn.kestrel.test/news/1.jpg"))
                .isEqualTo("https://cdn.kestrel.test/news/1.jpg");
        assertThat(NewsService.sanitizeHttpImageUrl("data:image/png;base64,iVBORw0KGgo=")).isNull();
        assertThat(NewsService.sanitizeHttpImageUrl("javascript:alert(1)")).isNull();
        assertThat(NewsService.sanitizeHttpImageUrl("/src/assets/images/local.jpg")).isNull();
    }
}
