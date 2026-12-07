package com.kestrel.marketdata.normalization;

import com.kestrel.common.events.NormalizedTickEvent;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.marketdata.domain.SymbolEntity;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;

@Component
public class TickNormalizer {

    public NormalizedTickEvent normalize(RawTickEvent raw, SymbolEntity symbol) {
        int scale = symbol.getPriceScale();
        BigDecimal price = raw.price().setScale(scale, RoundingMode.HALF_UP);
        BigDecimal bid = raw.bid() != null
                ? raw.bid().setScale(scale, RoundingMode.HALF_UP)
                : price;
        BigDecimal ask = raw.ask() != null
                ? raw.ask().setScale(scale, RoundingMode.HALF_UP)
                : price;
        BigDecimal volume = raw.volume() != null
                ? raw.volume().setScale(8, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;

        return new NormalizedTickEvent(
                symbol.getId(),
                symbol.getSymbol(),
                price,
                bid,
                ask,
                volume,
                raw.timestamp(),
                scale,
                raw.provider(),
                raw.tickType(),
                raw.receivedAt()
        );
    }
}
