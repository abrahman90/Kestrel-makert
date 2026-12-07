package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.util.Timeframe;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class BinanceRestClientTest {

    private final BinanceRestClient client = new BinanceRestClient(
            new KestrelProperties(),
            new ObjectMapper().findAndRegisterModules()
    );

    @Test
    void supportsAllFiveCryptoPairsAndMapsTimeframes() {
        assertThat(client.supportsSymbol("BTC/USD")).isTrue();
        assertThat(client.supportsSymbol("ETH/USD")).isTrue();
        assertThat(client.supportsSymbol("SOL/USD")).isTrue();
        assertThat(client.supportsSymbol("XRP/USD")).isTrue();
        assertThat(client.supportsSymbol("AVAX/USD")).isTrue();
        assertThat(client.supportsSymbol("NVDA")).isFalse();

        assertThat(BinanceRestClient.toBinanceInterval(Timeframe.M1)).isEqualTo("1m");
        assertThat(BinanceRestClient.toBinanceInterval(Timeframe.H1)).isEqualTo("1h");
        assertThat(BinanceRestClient.toBinanceInterval(Timeframe.D1)).isEqualTo("1d");
        assertThat(BinanceRestClient.toBinanceInterval(Timeframe.W1)).isEqualTo("1w");
        assertThat(BinanceRestClient.toBinanceInterval(Timeframe.MO1)).isEqualTo("1M");
    }

    @Test
    void parsesBinanceKlinesArrayIntoCandleRows() {
        String json = """
                [
                  [1733097600000, "96100.10", "96450.55", "95900.00", "96320.25", "123.4567", 1733101199999],
                  [1733101200000, "96320.25", "96800.00", "96200.50", "96750.80", "210.5000", 1733104799999]
                ]
                """;

        List<CandleBatchWriter.CandleRow> rows = client.parseKlinesJson(json, 42L, 2, Timeframe.H1);

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).symbolId()).isEqualTo(42L);
        assertThat(rows.get(0).timeframe()).isEqualTo(Timeframe.H1);
        assertThat(rows.get(0).openTime()).isEqualTo(Instant.ofEpochMilli(1733097600000L));
        assertThat(rows.get(0).open()).isEqualByComparingTo(new BigDecimal("96100.10"));
        assertThat(rows.get(0).high()).isEqualByComparingTo(new BigDecimal("96450.55"));
        assertThat(rows.get(0).low()).isEqualByComparingTo(new BigDecimal("95900.00"));
        assertThat(rows.get(0).close()).isEqualByComparingTo(new BigDecimal("96320.25"));
        assertThat(rows.get(0).volume()).isEqualByComparingTo(new BigDecimal("123.4567"));
        assertThat(rows.get(1).close()).isEqualByComparingTo(new BigDecimal("96750.80"));
    }
}
