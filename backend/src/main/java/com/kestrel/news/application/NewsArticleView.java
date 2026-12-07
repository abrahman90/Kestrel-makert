package com.kestrel.news.application;

import com.kestrel.news.domain.NewsSentiment;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record NewsArticleView(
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
}
