package com.kestrel.marketdata.domain;

import com.kestrel.common.util.Timeframe;
import com.kestrel.common.util.TimeframeConverter;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Embeddable;
import lombok.AllArgsConstructor;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.io.Serializable;
import java.time.Instant;

@Embeddable
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@EqualsAndHashCode
public class CandleId implements Serializable {

    @Column(name = "symbol_id", nullable = false)
    private Long symbolId;

    @Convert(converter = TimeframeConverter.class)
    @Column(name = "timeframe", nullable = false, length = 8)
    private Timeframe timeframe;

    @Column(name = "open_time", nullable = false)
    private Instant openTime;
}
