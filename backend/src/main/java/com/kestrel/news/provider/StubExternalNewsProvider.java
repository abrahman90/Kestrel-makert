package com.kestrel.news.provider;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.news.domain.NewsArticleEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Disabled-by-default stub for an external licensed financial news wire (e.g. Reuters,
 * Bloomberg, Benzinga, Dow Jones). Replace this stub with a licensed vendor client before
 * switching {@code kestrel.news.provider=external}.
 */
@Slf4j
@Component
public class StubExternalNewsProvider implements NewsProvider {

    @Override
    public String providerName() {
        return "external";
    }

    @Override
    public Page<NewsArticleEntity> fetchArticles(String category, Long symbolId, Instant now, Pageable pageable) {
        log.warn("External news provider is a stub and disabled by default; configure a licensed news feed");
        throw new KestrelException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "NEWS_PROVIDER_UNAVAILABLE",
                "External news provider is not configured; real financial news requires a licensed provider");
    }

    @Override
    public Optional<NewsArticleEntity> findById(UUID id, Instant now) {
        log.warn("External news provider is a stub and disabled by default; configure a licensed news feed");
        throw new KestrelException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "NEWS_PROVIDER_UNAVAILABLE",
                "External news provider is not configured; real financial news requires a licensed provider");
    }
}
