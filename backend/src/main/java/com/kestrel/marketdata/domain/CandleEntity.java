package com.kestrel.marketdata.domain;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;

/**
 * Read-model JPA entity for the TimescaleDB candles hypertable.
 * Writes MUST go through {@link CandleBatchWriter} (batch INSERT ... ON CONFLICT DO UPDATE).
 */
@Entity
@Table(name = "candles")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CandleEntity {

    @EmbeddedId
    private CandleId id;

    @Column(name = "open", nullable = false, precision = 24, scale = 8)
    private BigDecimal open;

    @Column(name = "high", nullable = false, precision = 24, scale = 8)
    private BigDecimal high;

    @Column(name = "low", nullable = false, precision = 24, scale = 8)
    private BigDecimal low;

    @Column(name = "close", nullable = false, precision = 24, scale = 8)
    private BigDecimal close;

    @Column(name = "volume", nullable = false, precision = 30, scale = 8)
    private BigDecimal volume;
}
