package com.kestrel.news.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "news_articles")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class NewsArticleEntity {

    public static final String PROVIDER_SEED = "seed";
    public static final String PROVIDER_FINNHUB = "finnhub";

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "title", nullable = false, length = 300)
    private String title;

    @Column(name = "summary", nullable = false, columnDefinition = "text")
    private String summary;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "content", nullable = false, columnDefinition = "jsonb")
    @Builder.Default
    private List<String> content = new ArrayList<>();

    @Column(name = "category", nullable = false, length = 32)
    private String category;

    @Column(name = "source", nullable = false, length = 120)
    private String source;

    @Column(name = "author", nullable = false, length = 120)
    private String author;

    @Column(name = "published_at", nullable = false)
    private Instant publishedAt;

    @Column(name = "read_time", nullable = false, length = 32)
    private String readTime;

    @Column(name = "image_url", columnDefinition = "text")
    private String imageUrl;

    @Enumerated(EnumType.STRING)
    @Column(name = "sentiment", nullable = false, length = 16)
    private NewsSentiment sentiment;

    @Column(name = "provider", nullable = false, length = 32)
    @Builder.Default
    private String provider = PROVIDER_SEED;

    @Column(name = "provider_item_id", length = 128)
    private String providerItemId;

    @Column(name = "url", columnDefinition = "text")
    private String url;

    @Column(name = "source_name", length = 120)
    private String sourceName;

    @Column(name = "fetched_at")
    private Instant fetchedAt;

    @Column(name = "headline_fingerprint", length = 64)
    private String headlineFingerprint;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void prePersist() {
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (provider == null || provider.isBlank()) {
            provider = PROVIDER_SEED;
        }
        if (sourceName == null || sourceName.isBlank()) {
            sourceName = source;
        }
        if (createdAt == null) {
            createdAt = Instant.now();
        }
    }
}
