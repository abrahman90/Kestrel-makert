package com.kestrel.news.application;

import java.util.List;

public record NewsPageView(
        List<NewsArticleView> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
}
