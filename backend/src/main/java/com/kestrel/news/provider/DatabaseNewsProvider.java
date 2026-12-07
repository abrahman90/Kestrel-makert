package com.kestrel.news.provider;

import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleRepository;
import com.kestrel.news.domain.NewsArticleSymbolEntity;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Component
@RequiredArgsConstructor
public class DatabaseNewsProvider implements NewsProvider {

    private final NewsArticleRepository articleRepository;

    @Override
    public String providerName() {
        return "database";
    }

    @Override
    public Page<NewsArticleEntity> fetchArticles(String category, Long symbolId, Instant now, Pageable pageable) {
        Specification<NewsArticleEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.lessThanOrEqualTo(root.get("publishedAt"), now));

            if (category != null && !category.isBlank() && !"All".equalsIgnoreCase(category)) {
                predicates.add(cb.equal(cb.lower(root.get("category")), category.toLowerCase(Locale.ROOT)));
            }

            if (symbolId != null) {
                Subquery<Long> subquery = query.subquery(Long.class);
                Root<NewsArticleSymbolEntity> nsRoot = subquery.from(NewsArticleSymbolEntity.class);
                subquery.select(nsRoot.get("id").get("symbolId"))
                        .where(
                                cb.equal(nsRoot.get("id").get("articleId"), root.get("id")),
                                cb.equal(nsRoot.get("id").get("symbolId"), symbolId)
                        );
                predicates.add(cb.exists(subquery));
            }

            return cb.and(predicates.toArray(new Predicate[0]));
        };
        return articleRepository.findAll(spec, pageable);
    }

    @Override
    public Optional<NewsArticleEntity> findById(UUID id, Instant now) {
        return articleRepository.findById(id)
                .filter(article -> article.getPublishedAt() != null && !article.getPublishedAt().isAfter(now));
    }
}
