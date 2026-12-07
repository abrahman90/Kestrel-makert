package com.kestrel.news.api;

import com.kestrel.news.application.NewsService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/news")
@RequiredArgsConstructor
@Tag(name = "News", description = "Financial market news feed, article details, and provider status")
public class NewsController {

    private final NewsService newsService;

    @GetMapping
    @Operation(summary = "List news articles (newest first, paginated, filtered by category and symbol)")
    public NewsPageResponse list(
            @RequestParam(value = "category", required = false) String category,
            @RequestParam(value = "symbol", required = false) String symbol,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return NewsPageResponse.from(newsService.list(category, symbol, page, size));
    }

    @GetMapping("/status")
    @Operation(summary = "Get active news provider health, last sync timestamp, attribution, and disclaimer")
    public NewsStatusResponse status() {
        return NewsStatusResponse.from(newsService.getStatus());
    }

    @GetMapping("/{id}")
    @Operation(summary = "Get a single news article by ID")
    public NewsArticleResponse getById(@PathVariable("id") UUID id) {
        return NewsArticleResponse.from(newsService.getById(id));
    }
}
