package com.kestrel.alert.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "alerts")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AlertEntity {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "symbol_id", nullable = false)
    private Long symbolId;

    @Enumerated(EnumType.STRING)
    @Column(name = "condition", nullable = false, length = 24)
    private AlertCondition condition;

    @Column(name = "target_price", nullable = false, precision = 24, scale = 8)
    private BigDecimal targetPrice;

    @Column(name = "price_at_creation", nullable = false, precision = 24, scale = 8)
    private BigDecimal priceAtCreation;

    @Column(name = "note", columnDefinition = "text")
    private String note;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "notification_methods", nullable = false, columnDefinition = "text[]")
    @Builder.Default
    private List<String> notificationMethods = new ArrayList<>();

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    @Builder.Default
    private AlertStatus status = AlertStatus.ACTIVE;

    @Enumerated(EnumType.STRING)
    @Column(name = "repeat_mode", nullable = false, length = 16)
    @Builder.Default
    private AlertRepeatMode repeatMode = AlertRepeatMode.ONCE;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "triggered_at")
    private Instant triggeredAt;

    @Version
    @Column(name = "version", nullable = false)
    @Builder.Default
    private Long version = 0L;

    @Column(name = "trigger_sequence", nullable = false)
    @Builder.Default
    private long triggerSequence = 0L;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void prePersist() {
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (createdAt == null) {
            createdAt = Instant.now();
        }
        if (version == null) {
            version = 0L;
        }
    }
}
