package com.kestrel.calendar.provider;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.calendar.domain.EconomicEventEntity;
import com.kestrel.calendar.domain.ImpactLevel;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class LiveEconomicCalendarProviderTest {

    @Test
    void parsesLiveMacroCalendarFeedIntoEconomicEvents() {
        LiveEconomicCalendarProvider provider = new LiveEconomicCalendarProvider(
                mock(DatabaseEconomicCalendarProvider.class),
                new ObjectMapper().findAndRegisterModules(),
                Clock.fixed(Instant.parse("2026-12-02T10:00:00Z"), ZoneOffset.UTC)
        );

        String json = """
                [
                  {
                    "title": "Non-Farm Employment Change",
                    "country": "USD",
                    "date": "2026-12-04T08:30:00-05:00",
                    "impact": "High",
                    "forecast": "185K",
                    "previous": "172K"
                  },
                  {
                    "title": "CPI Flash Estimate y/y",
                    "country": "EUR",
                    "date": "2026-12-03T10:00:00+00:00",
                    "impact": "Medium",
                    "forecast": "2.3%",
                    "previous": "2.1%"
                  }
                ]
                """;

        List<EconomicEventEntity> events = provider.parseFeedJson(json);

        assertThat(events).hasSize(2);
        assertThat(events.get(0).getCurrency()).isEqualTo("USD");
        assertThat(events.get(0).getCountry()).isEqualTo("United States");
        assertThat(events.get(0).getImpact()).isEqualTo(ImpactLevel.HIGH);
        assertThat(events.get(0).getScheduledAt()).isEqualTo(Instant.parse("2026-12-04T13:30:00Z"));
        assertThat(events.get(0).getForecast()).isEqualTo("185K");
        assertThat(events.get(0).getPrevious()).isEqualTo("172K");

        assertThat(events.get(1).getCurrency()).isEqualTo("EUR");
        assertThat(events.get(1).getCountry()).isEqualTo("Euro Area");
        assertThat(events.get(1).getImpact()).isEqualTo(ImpactLevel.MEDIUM);
    }
}
