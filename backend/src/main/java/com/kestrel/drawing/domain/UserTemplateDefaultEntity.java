package com.kestrel.drawing.domain;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/**
 * Stores per-user default drawing template selection without ever mutating
 * shared system template rows.
 */
@Entity
@Table(name = "user_template_defaults")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserTemplateDefaultEntity {

    @EmbeddedId
    private UserTemplateDefaultId id;

    @Column(name = "template_id", nullable = false)
    private UUID templateId;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = Instant.now();
    }
}
