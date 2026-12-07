package com.kestrel.news.provider;

import com.kestrel.news.domain.NewsArticleEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Abstraction for market news sources. Default implementation reads from PostgreSQL
 * ({@code news_articles}); production deployments requiring live headlines must plug in
 * a licensed external news provider.
 */
public interface NewsProvider {

    String providerName();

    Page<NewsArticleEntity> fetchArticles(String category, Long symbolId, Instant now, Pageable pageable);

    Optional<NewsArticleEntity> findById(UUID id, Instant now);
}
