package com.kestrel.drawing.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserTemplateDefaultRepository
        extends JpaRepository<UserTemplateDefaultEntity, UserTemplateDefaultId> {

    List<UserTemplateDefaultEntity> findByIdUserId(UUID userId);

    Optional<UserTemplateDefaultEntity> findByIdUserIdAndIdToolType(UUID userId, String toolType);

    void deleteByTemplateId(UUID templateId);
}
