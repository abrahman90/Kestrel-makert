package com.kestrel.news.application;

import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleRepository;
import com.kestrel.news.domain.NewsArticleSymbolEntity;
import com.kestrel.news.domain.NewsArticleSymbolId;
import com.kestrel.news.domain.NewsArticleSymbolRepository;
import com.kestrel.news.domain.NewsSyncStateEntity;
import com.kestrel.news.domain.NewsSyncStateRepository;
import com.kestrel.news.provider.FinnhubNewsMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Transactional persistence helper for Finnhub news sync. Isolates each article upsert in its
 * own {@code REQUIRES_NEW} transaction so a single bad/conflicting item never aborts the batch.
 */
@Component
@RequiredArgsConstructor
public class NewsSyncPersistenceHelper {

    public enum UpsertOutcome {
        INSERTED,
        UPDATED,
        DUPLICATE_ID,
        DUPLICATE_HEADLINE
    }

    private final NewsArticleRepository articleRepository;
    private final NewsArticleSymbolRepository articleSymbolRepository;
    private final NewsSyncStateRepository syncStateRepository;

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UpsertOutcome upsertFinnhubArticle(
            FinnhubNewsMapper.MappedNewsArticle mapped,
            Instant fetchedAt,
            int dedupWindowMinutes) {
        Optional<NewsArticleEntity> existingOpt = articleRepository.findByProviderAndProviderItemId(
                NewsArticleEntity.PROVIDER_FINNHUB, mapped.providerItemId());

        if (existingOpt.isPresent()) {
            NewsArticleEntity existing = existingOpt.get();
            List<NewsArticleSymbolEntity> existingLinks = articleSymbolRepository.findByIdArticleId(existing.getId());
            Set<Long> existingSymIds = existingLinks.stream()
                    .map(l -> l.getId().getSymbolId())
                    .collect(Collectors.toSet());
            Set<Long> newSymIds = Set.copyOf(mapped.relatedSymbolIds());

            boolean changed = !Objects.equals(existing.getTitle(), mapped.title())
                    || !Objects.equals(existing.getSummary(), mapped.summary())
                    || !Objects.equals(existing.getContent(), mapped.content())
                    || !Objects.equals(existing.getCategory(), mapped.category())
                    || !Objects.equals(existing.getSource(), mapped.source())
                    || !Objects.equals(existing.getAuthor(), mapped.author())
                    || !Objects.equals(existing.getUrl(), mapped.url())
                    || !Objects.equals(existing.getImageUrl(), mapped.imageUrl())
                    || existing.getSentiment() != mapped.sentiment()
                    || !existingSymIds.equals(newSymIds);

            if (!changed) {
                return UpsertOutcome.DUPLICATE_ID;
            }

            existing.setTitle(mapped.title());
            existing.setSummary(mapped.summary());
            existing.setContent(new ArrayList<>(mapped.content()));
            existing.setCategory(mapped.category());
            existing.setSource(mapped.source());
            existing.setSourceName(mapped.source());
            existing.setAuthor(mapped.author());
            existing.setReadTime(mapped.readTime());
            existing.setUrl(mapped.url());
            existing.setImageUrl(mapped.imageUrl());
            existing.setSentiment(mapped.sentiment());
            existing.setHeadlineFingerprint(mapped.headlineFingerprint());
            existing.setFetchedAt(fetchedAt);
            articleRepository.saveAndFlush(existing);

            if (!existingSymIds.equals(newSymIds)) {
                articleSymbolRepository.deleteByIdArticleId(existing.getId());
                articleSymbolRepository.flush();
                saveSymbolLinks(existing.getId(), mapped.relatedSymbolIds());
            }
            return UpsertOutcome.UPDATED;
        }

        // Near-identical headline deduplication from the same source within a short window
        if (dedupWindowMinutes > 0 && mapped.headlineFingerprint() != null && !mapped.headlineFingerprint().isBlank()) {
            Instant windowStart = mapped.publishedAt().minus(dedupWindowMinutes, ChronoUnit.MINUTES);
            Instant windowEnd = mapped.publishedAt().plus(dedupWindowMinutes, ChronoUnit.MINUTES);
            boolean duplicateHeadline = articleRepository
                    .existsBySourceNameIgnoreCaseAndHeadlineFingerprintAndPublishedAtBetween(
                            mapped.source(), mapped.headlineFingerprint(), windowStart, windowEnd);
            if (duplicateHeadline) {
                return UpsertOutcome.DUPLICATE_HEADLINE;
            }
        }

        NewsArticleEntity entity = NewsArticleEntity.builder()
                .title(mapped.title())
                .summary(mapped.summary())
                .content(new ArrayList<>(mapped.content()))
                .category(mapped.category())
                .source(mapped.source())
                .sourceName(mapped.source())
                .author(mapped.author())
                .publishedAt(mapped.publishedAt())
                .readTime(mapped.readTime())
                .url(mapped.url())
                .imageUrl(mapped.imageUrl())
                .sentiment(mapped.sentiment())
                .provider(NewsArticleEntity.PROVIDER_FINNHUB)
                .providerItemId(mapped.providerItemId())
                .fetchedAt(fetchedAt)
                .headlineFingerprint(mapped.headlineFingerprint())
                .build();
        NewsArticleEntity saved = articleRepository.saveAndFlush(entity);
        saveSymbolLinks(saved.getId(), mapped.relatedSymbolIds());
        return UpsertOutcome.INSERTED;
    }

    @Transactional(readOnly = true)
    public long loadLastMinId(String syncKey) {
        return syncStateRepository.findById(syncKey)
                .map(NewsSyncStateEntity::getLastMinId)
                .orElse(0L);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void saveMinId(String syncKey, String provider, long minId, Instant syncedAt) {
        NewsSyncStateEntity entity = syncStateRepository.findById(syncKey)
                .orElseGet(() -> NewsSyncStateEntity.builder()
                        .syncKey(syncKey)
                        .provider(provider)
                        .lastMinId(0L)
                        .build());
        if (minId > entity.getLastMinId()) {
            entity.setLastMinId(minId);
        }
        entity.setLastSyncedAt(syncedAt);
        syncStateRepository.saveAndFlush(entity);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public int pruneExpiredProviderNews(int retentionDays, Instant now) {
        Instant cutoff = now.minus(Math.max(1, retentionDays), ChronoUnit.DAYS);
        return articleRepository.deleteExpiredNonSeedArticles(NewsArticleEntity.PROVIDER_SEED, cutoff);
    }

    @Transactional(readOnly = true)
    public long countTotalArticles() {
        return articleRepository.count();
    }

    @Transactional(readOnly = true)
    public Map<String, Long> countArticlesByCategory() {
        Map<String, Long> counts = new LinkedHashMap<>();
        for (Object[] row : articleRepository.countArticlesByCategory()) {
            if (row != null && row.length >= 2 && row[0] != null && row[1] instanceof Number n) {
                counts.put(row[0].toString(), n.longValue());
            }
        }
        return counts;
    }

    private void saveSymbolLinks(java.util.UUID articleId, List<Long> symbolIds) {
        if (symbolIds == null || symbolIds.isEmpty()) {
            return;
        }
        List<NewsArticleSymbolEntity> links = new ArrayList<>(symbolIds.size());
        for (Long symId : symbolIds) {
            links.add(new NewsArticleSymbolEntity(new NewsArticleSymbolId(articleId, symId)));
        }
        articleSymbolRepository.saveAllAndFlush(links);
    }
}
