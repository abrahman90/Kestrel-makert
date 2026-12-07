package com.kestrel.portfolio.domain;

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

@Entity
@Table(name = "portfolio_allocation_targets")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PortfolioAllocationTargetEntity {

    @EmbeddedId
    private PortfolioAllocationTargetId id;

    @Column(name = "allocation_target_pct", nullable = false, precision = 6, scale = 2)
    @Builder.Default
    private BigDecimal allocationTargetPct = BigDecimal.ZERO;
}
