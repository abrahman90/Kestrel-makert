package com.kestrel.drawing.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Entity
@Table(name = "drawings")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class DrawingEntity {

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "layout_id")
    private UUID layoutId;

    @Column(name = "symbol_id", nullable = false)
    private Long symbolId;

    @Column(name = "tool_type", nullable = false, columnDefinition = "text")
    private String toolType;

    @Column(name = "category", nullable = false, length = 32)
    private String category;

    @Column(name = "name", nullable = false, length = 150)
    private String name;

    @Column(name = "group_name", nullable = false, length = 100)
    @Builder.Default
    private String groupName = "Default";

    @Column(name = "visible", nullable = false)
    @Builder.Default
    private boolean visible = true;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "visible_intervals", columnDefinition = "text[]")
    private List<String> visibleIntervals;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "points", nullable = false, columnDefinition = "jsonb")
    @Builder.Default
    private List<DrawingPoint> points = new ArrayList<>();

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "style", nullable = false, columnDefinition = "jsonb")
    @Builder.Default
    private Map<String, Object> style = new LinkedHashMap<>();

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "properties", nullable = false, columnDefinition = "jsonb")
    @Builder.Default
    private Map<String, Object> properties = new LinkedHashMap<>();

    @Column(name = "locked", nullable = false)
    @Builder.Default
    private boolean locked = false;

    @Version
    @Column(name = "version", nullable = false)
    @Builder.Default
    private Long version = 0L;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @PrePersist
    void prePersist() {
        DrawingPointValidator.validatePoints(points);
        Instant now = Instant.now();
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (createdAt == null) {
            createdAt = now;
        }
        updatedAt = now;
    }

    @PreUpdate
    void preUpdate() {
        DrawingPointValidator.validatePoints(points);
        updatedAt = Instant.now();
    }
}
