package com.kestrel.screener.domain;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ScreenerPresetRepository extends JpaRepository<ScreenerPresetEntity, UUID> {

    List<ScreenerPresetEntity> findByUserIdOrderByCreatedAtDesc(UUID userId);

    Page<ScreenerPresetEntity> findByUserIdOrderByCreatedAtDesc(UUID userId, Pageable pageable);

    Optional<ScreenerPresetEntity> findByIdAndUserId(UUID id, UUID userId);

    boolean existsByUserIdAndNameIgnoreCase(UUID userId, String name);

    long countByUserId(UUID userId);
}
