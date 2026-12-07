package com.kestrel.news.domain;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface NewsArticleSymbolRepository extends JpaRepository<NewsArticleSymbolEntity, NewsArticleSymbolId> {

    List<NewsArticleSymbolEntity> findByIdArticleIdIn(Collection<UUID> articleIds);

    List<NewsArticleSymbolEntity> findByIdArticleId(UUID articleId);

    void deleteByIdArticleId(UUID articleId);
}
