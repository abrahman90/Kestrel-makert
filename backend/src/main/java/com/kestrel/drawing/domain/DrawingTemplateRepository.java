package com.kestrel.drawing.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface DrawingTemplateRepository extends JpaRepository<DrawingTemplateEntity, UUID> {

    @Query("""
            SELECT t FROM DrawingTemplateEntity t
            WHERE t.userId = :userId OR t.userId IS NULL
            ORDER BY t.systemDefault DESC, t.createdAt ASC
            """)
    List<DrawingTemplateEntity> findAllVisibleForUser(@Param("userId") UUID userId);

    @Query("""
            SELECT t FROM DrawingTemplateEntity t
            WHERE (t.userId = :userId OR t.userId IS NULL)
              AND t.toolType = :toolType
            ORDER BY t.systemDefault DESC, t.createdAt ASC
            """)
    List<DrawingTemplateEntity> findVisibleForUserByTool(
            @Param("userId") UUID userId,
            @Param("toolType") String toolType);

    List<DrawingTemplateEntity> findBySystemDefaultTrueOrderByCreatedAtAsc();

    Optional<DrawingTemplateEntity> findByIdAndUserId(UUID id, UUID userId);

    Optional<DrawingTemplateEntity> findByIdAndSystemDefaultTrue(UUID id);

    boolean existsByUserIdAndToolTypeAndNameIgnoreCase(UUID userId, String toolType, String name);

    boolean existsByUserIdIsNullAndToolTypeAndNameIgnoreCase(String toolType, String name);
}
