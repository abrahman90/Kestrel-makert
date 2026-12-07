package com.kestrel.alert.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AlertRepository extends JpaRepository<AlertEntity, UUID> {

    List<AlertEntity> findByUserIdOrderByCreatedAtDesc(UUID userId);

    List<AlertEntity> findByUserIdAndStatusOrderByCreatedAtDesc(UUID userId, AlertStatus status);

    Optional<AlertEntity> findByIdAndUserId(UUID id, UUID userId);

    List<AlertEntity> findByStatus(AlertStatus status);

    List<AlertEntity> findBySymbolIdAndStatus(Long symbolId, AlertStatus status);

    long countByStatus(AlertStatus status);

    long countByUserIdAndStatus(UUID userId, AlertStatus status);

    long countByUserIdAndSymbolIdAndStatus(UUID userId, Long symbolId, AlertStatus status);

    /**
     * Atomically claims a ONCE alert trigger. Only one instance/retry can observe a return value of 1.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE AlertEntity a
            SET a.status = com.kestrel.alert.domain.AlertStatus.TRIGGERED,
                a.triggeredAt = :triggeredAt,
                a.triggerSequence = a.triggerSequence + 1,
                a.version = a.version + 1
            WHERE a.id = :id
              AND a.status = com.kestrel.alert.domain.AlertStatus.ACTIVE
              AND a.version = :expectedVersion
            """)
    int claimOnceTrigger(
            @Param("id") UUID id,
            @Param("expectedVersion") long expectedVersion,
            @Param("triggeredAt") Instant triggeredAt);

    /**
     * Atomically claims an EVERY alert trigger while enforcing the cooldown window in the database.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE AlertEntity a
            SET a.triggeredAt = :triggeredAt,
                a.triggerSequence = a.triggerSequence + 1,
                a.version = a.version + 1
            WHERE a.id = :id
              AND a.status = com.kestrel.alert.domain.AlertStatus.ACTIVE
              AND a.version = :expectedVersion
              AND (a.triggeredAt IS NULL OR a.triggeredAt <= :cooldownCutoff)
            """)
    int claimEveryTrigger(
            @Param("id") UUID id,
            @Param("expectedVersion") long expectedVersion,
            @Param("triggeredAt") Instant triggeredAt,
            @Param("cooldownCutoff") Instant cooldownCutoff);

    /**
     * Atomically expires all ACTIVE alerts whose expiresAt timestamp has passed.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE AlertEntity a
            SET a.status = com.kestrel.alert.domain.AlertStatus.EXPIRED,
                a.version = a.version + 1
            WHERE a.status = com.kestrel.alert.domain.AlertStatus.ACTIVE
              AND a.expiresAt <= :now
            """)
    int expireActiveAlertsPast(@Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE AlertEntity a
            SET a.status = com.kestrel.alert.domain.AlertStatus.EXPIRED,
                a.note = CASE
                    WHEN a.note IS NULL OR a.note = '' THEN :reasonNote
                    ELSE CONCAT(a.note, ' ', :reasonNote)
                END,
                a.version = a.version + 1
            WHERE a.symbolId = :symbolId
              AND a.status = com.kestrel.alert.domain.AlertStatus.ACTIVE
            """)
    int expireActiveAlertsForSymbol(
            @Param("symbolId") Long symbolId,
            @Param("reasonNote") String reasonNote);
}
