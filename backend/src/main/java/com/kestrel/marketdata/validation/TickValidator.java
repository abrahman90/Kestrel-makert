package com.kestrel.marketdata.validation;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Validates incoming ticks before normalization:
 * - non-null symbol, timestamp, and positive price
 * - valid bid/ask (positive and bid <= ask) and non-negative volume
 * - out-of-order rejection when older than configured tolerance behind the last accepted tick
 * - price spike rejection when deviating beyond configured percentage from last accepted price
 */
@Component
@RequiredArgsConstructor
public class TickValidator {

    private final KestrelProperties properties;
    private final MeterRegistry meterRegistry;

    private final ConcurrentMap<String, LastAccepted> lastAcceptedBySymbol = new ConcurrentHashMap<>();

    private record LastAccepted(BigDecimal price, Instant timestamp) {
    }

    public TickValidationResult validate(RawTickEvent tick) {
        if (tick == null) {
            return reject("null_tick");
        }
        if (tick.symbol() == null || tick.symbol().isBlank()) {
            return reject("blank_symbol");
        }
        if (tick.timestamp() == null) {
            return reject("missing_timestamp");
        }
        if (tick.price() == null || tick.price().compareTo(BigDecimal.ZERO) <= 0) {
            return reject("non_positive_price");
        }
        if (tick.bid() != null && tick.bid().compareTo(BigDecimal.ZERO) <= 0) {
            return reject("invalid_spread");
        }
        if (tick.ask() != null && tick.ask().compareTo(BigDecimal.ZERO) <= 0) {
            return reject("invalid_spread");
        }
        if (tick.bid() != null && tick.ask() != null && tick.bid().compareTo(tick.ask()) > 0) {
            return reject("invalid_spread");
        }
        if (tick.volume() != null && tick.volume().compareTo(BigDecimal.ZERO) < 0) {
            return reject("negative_volume");
        }

        String normalizedSymbol = tick.symbol().trim().toUpperCase(Locale.ROOT);
        // Track trade/poll ticks separately from quote-only (@bookTicker) updates so receipt-stamped
        // quotes never cause spurious out-of-order rejections against exchange-stamped trade ticks.
        String stateKey = normalizedSymbol + "|" + (tick.affectsCandles() ? "C" : "Q");
        LastAccepted prev = lastAcceptedBySymbol.get(stateKey);
        if (prev != null) {
            long toleranceMs = Math.max(0L, properties.getMarketdata().getValidation().getOutOfOrderToleranceMs());
            Instant earliestAllowed = prev.timestamp().minusMillis(toleranceMs);
            if (tick.timestamp().isBefore(earliestAllowed)) {
                return reject("out_of_order");
            }

            double maxSpikePct = properties.getMarketdata().getValidation().getMaxSpikePct();
            if (maxSpikePct > 0.0 && prev.price().compareTo(BigDecimal.ZERO) > 0) {
                BigDecimal pctDelta = tick.price()
                        .subtract(prev.price())
                        .abs()
                        .divide(prev.price(), 8, RoundingMode.HALF_UP);
                if (pctDelta.doubleValue() > maxSpikePct) {
                    return reject("price_spike");
                }
            }
        }

        // Advance last accepted state (keep the newest timestamp seen)
        Instant latestTs = (prev != null && prev.timestamp().isAfter(tick.timestamp()))
                ? prev.timestamp()
                : tick.timestamp();
        lastAcceptedBySymbol.put(stateKey, new LastAccepted(tick.price(), latestTs));
        return TickValidationResult.ok();
    }

    public void resetState() {
        lastAcceptedBySymbol.clear();
    }

    private TickValidationResult reject(String reason) {
        meterRegistry.counter("kestrel.marketdata.ticks.rejected", "reason", reason).increment();
        return TickValidationResult.rejected(reason);
    }
}
