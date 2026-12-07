package com.kestrel.news.api;

import com.kestrel.news.application.NewsPageView;

import java.util.List;

public record NewsPageResponse(
        List<NewsArticleResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static NewsPageResponse from(NewsPageView view) {
        return new NewsPageResponse(
                view.items().stream().map(NewsArticleResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
