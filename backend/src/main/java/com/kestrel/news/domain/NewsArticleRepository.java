package com.kestrel.news.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface NewsArticleRepository
        extends JpaRepository<NewsArticleEntity, UUID>, JpaSpecificationExecutor<NewsArticleEntity> {

    Optional<NewsArticleEntity> findByProviderAndProviderItemId(String provider, String providerItemId);

    boolean existsBySourceNameIgnoreCaseAndHeadlineFingerprintAndPublishedAtBetween(
            String sourceName,
            String headlineFingerprint,
            Instant windowStart,
            Instant windowEnd);

    @Modifying
    @Query("DELETE FROM NewsArticleEntity a WHERE a.provider <> :seedProvider AND a.publishedAt < :cutoff")
    int deleteExpiredNonSeedArticles(@Param("seedProvider") String seedProvider, @Param("cutoff") Instant cutoff);

    long countByProvider(String provider);

    @Query("SELECT a.category, COUNT(a) FROM NewsArticleEntity a GROUP BY a.category")
    List<Object[]> countArticlesByCategory();
}
