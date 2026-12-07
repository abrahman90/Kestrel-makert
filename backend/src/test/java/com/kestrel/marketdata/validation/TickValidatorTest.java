package com.kestrel.marketdata.validation;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class TickValidatorTest {

    private SimpleMeterRegistry meterRegistry;
    private TickValidator validator;

    @BeforeEach
    void setUp() {
        KestrelProperties props = new KestrelProperties();
        props.getMarketdata().getValidation().setOutOfOrderToleranceMs(5_000L);
        props.getMarketdata().getValidation().setMaxSpikePct(0.15);
        meterRegistry = new SimpleMeterRegistry();
        validator = new TickValidator(props, meterRegistry);
    }

    @Test
    void rejectsNonPositivePriceInvalidSpreadAndNegativeVolume() {
        Instant now = Instant.parse("2026-11-25T10:00:00Z");

        assertThat(validator.validate(new RawTickEvent("NVDA", BigDecimal.ZERO, null, null, BigDecimal.ONE, now, "sim")).valid())
                .isFalse();
        assertThat(validator.validate(new RawTickEvent("NVDA", new BigDecimal("-5"), null, null, BigDecimal.ONE, now, "sim")).valid())
                .isFalse();
        assertThat(validator.validate(new RawTickEvent("NVDA", new BigDecimal("100"), new BigDecimal("101"), new BigDecimal("99"), BigDecimal.ONE, now, "sim")).valid())
                .isFalse();
        assertThat(validator.validate(new RawTickEvent("NVDA", new BigDecimal("100"), new BigDecimal("99.9"), new BigDecimal("100.1"), new BigDecimal("-1"), now, "sim")).valid())
                .isFalse();

        assertThat(meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", "non_positive_price").count()).isEqualTo(2.0);
        assertThat(meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", "invalid_spread").count()).isEqualTo(1.0);
        assertThat(meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", "negative_volume").count()).isEqualTo(1.0);
    }

    @Test
    void enforcesOutOfOrderToleranceAndPriceSpikeThreshold() {
        Instant t0 = Instant.parse("2026-11-25T10:00:10Z");
        assertThat(validator.validate(raw("BTC/USD", "94000.00", t0)).valid()).isTrue();

        // Within 5s out-of-order tolerance -> accepted
        assertThat(validator.validate(raw("BTC/USD", "94100.00", t0.minusSeconds(3))).valid()).isTrue();

        // Older than 5s tolerance -> rejected
        TickValidationResult oldRes = validator.validate(raw("BTC/USD", "94050.00", t0.minusSeconds(6)));
        assertThat(oldRes.valid()).isFalse();
        assertThat(oldRes.rejectionReason()).isEqualTo("out_of_order");

        // Spike > 15% from last price -> rejected
        TickValidationResult spikeRes = validator.validate(raw("BTC/USD", "120000.00", t0.plusSeconds(1)));
        assertThat(spikeRes.valid()).isFalse();
        assertThat(spikeRes.rejectionReason()).isEqualTo("price_spike");

        // Normal move within 15% -> accepted
        assertThat(validator.validate(raw("BTC/USD", "94500.00", t0.plusSeconds(2))).valid()).isTrue();
    }

    private RawTickEvent raw(String symbol, String price, Instant ts) {
        BigDecimal p = new BigDecimal(price);
        return new RawTickEvent(symbol, p, p.subtract(BigDecimal.ONE), p.add(BigDecimal.ONE), BigDecimal.TEN, ts, "sim");
    }
}
