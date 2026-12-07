package com.kestrel.layout.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface LayoutShareRepository extends JpaRepository<LayoutShareEntity, UUID> {

    Optional<LayoutShareEntity> findByTokenHash(String tokenHash);

    List<LayoutShareEntity> findByLayoutIdOrderByCreatedAtDesc(UUID layoutId);

    Optional<LayoutShareEntity> findByIdAndLayoutId(UUID id, UUID layoutId);

    @Query("""
            SELECT COUNT(s) FROM LayoutShareEntity s
            WHERE s.layoutId = :layoutId
              AND s.revokedAt IS NULL
              AND (s.expiresAt IS NULL OR s.expiresAt > :now)
            """)
    long countActiveByLayoutId(@Param("layoutId") UUID layoutId, @Param("now") Instant now);
}
