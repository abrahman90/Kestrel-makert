package com.kestrel.news.provider;

import com.kestrel.news.domain.NewsArticleEntity;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Finnhub implementation of {@link NewsProvider}.
 * <p>
 * User read requests NEVER call Finnhub directly; all reads are served from our PostgreSQL
 * {@code news_articles} table populated asynchronously by {@code NewsSyncService}, protecting
 * API quotas and ensuring old news remains available during provider outages.
 */
@Component
@RequiredArgsConstructor
public class FinnhubNewsProvider implements NewsProvider {

    private final DatabaseNewsProvider databaseNewsProvider;

    @Override
    public String providerName() {
        return NewsArticleEntity.PROVIDER_FINNHUB;
    }

    @Override
    public Page<NewsArticleEntity> fetchArticles(String category, Long symbolId, Instant now, Pageable pageable) {
        return databaseNewsProvider.fetchArticles(category, symbolId, now, pageable);
    }

    @Override
    public Optional<NewsArticleEntity> findById(UUID id, Instant now) {
        return databaseNewsProvider.findById(id, now);
    }
}
