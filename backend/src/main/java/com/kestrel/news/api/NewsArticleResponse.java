package com.kestrel.news.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.news.application.NewsArticleView;
import com.kestrel.news.domain.NewsSentiment;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Matches frontend {@code NewsArticle} in {@code src/types/market.ts} field-for-field.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record NewsArticleResponse(
        UUID id,
        String title,
        String summary,
        List<String> content,
        String category,
        String source,
        String author,
        Instant publishedAt,
        String readTime,
        List<String> relatedSymbols,
        String imageUrl,
        NewsSentiment sentiment
) {
    public static NewsArticleResponse from(NewsArticleView v) {
        return new NewsArticleResponse(
                v.id(),
                v.title(),
                v.summary(),
                v.content(),
                v.category(),
                v.source(),
                v.author(),
                v.publishedAt(),
                v.readTime(),
                v.relatedSymbols(),
                v.imageUrl(),
                v.sentiment()
        );
    }
}
