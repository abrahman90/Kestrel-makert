package com.kestrel.common.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TimeframeTest {

    private final TimeframeConverter converter = new TimeframeConverter();
    private final ObjectMapper objectMapper = new ObjectMapper();

    @ParameterizedTest
    @CsvSource({
            "1m, M1, 60",
            "5m, M5, 300",
            "15m, M15, 900",
            "30m, M30, 1800",
            "1h, H1, 3600",
            "4h, H4, 14400",
            "1D, D1, 86400",
            "1W, W1, 604800",
            "1M, MO1, 2592000"
    })
    void convertsAllNineTimeframesBothWays(String code, Timeframe expected, long durationSeconds) throws Exception {
        assertThat(Timeframe.fromCode(code)).isEqualTo(expected);
        assertThat(expected.getCode()).isEqualTo(code);
        assertThat(expected.getDurationSeconds()).isEqualTo(durationSeconds);

        // JPA AttributeConverter round-trip
        String dbColumn = converter.convertToDatabaseColumn(expected);
        assertThat(dbColumn).isEqualTo(code);
        assertThat(converter.convertToEntityAttribute(dbColumn)).isEqualTo(expected);

        // Jackson JSON round-trip
        String json = objectMapper.writeValueAsString(expected);
        assertThat(json).isEqualTo("\"" + code + "\"");
        assertThat(objectMapper.readValue(json, Timeframe.class)).isEqualTo(expected);
    }

    @Test
    void distinguishesMinuteFromMonthCaseSensitively() {
        Timeframe oneMinute = Timeframe.fromCode("1m");
        Timeframe oneMonth = Timeframe.fromCode("1M");

        assertThat(oneMinute).isEqualTo(Timeframe.M1);
        assertThat(oneMinute.getDurationSeconds()).isEqualTo(60L);

        assertThat(oneMonth).isEqualTo(Timeframe.MO1);
        assertThat(oneMonth.getDurationSeconds()).isEqualTo(2_592_000L);
        assertThat(oneMinute).isNotEqualTo(oneMonth);
    }

    @ParameterizedTest
    @ValueSource(strings = {"1d", "1w", "1H", "4H", "5M", "15M", "30M", "M1", "D1", "invalid", ""})
    void rejectsWrongCaseAndUnsupportedTimeframes(String invalid) {
        assertThatThrownBy(() -> Timeframe.fromCode(invalid))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
