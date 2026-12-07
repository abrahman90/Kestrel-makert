package com.kestrel.news.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleSymbolEntity;
import com.kestrel.news.domain.NewsArticleSymbolRepository;
import com.kestrel.news.provider.NewsProvider;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class NewsService {

    private static final Set<String> ALLOWED_CATEGORIES = Set.of(
            "All", "Forex", "Crypto", "Stocks", "Indices", "Commodities", "Macro");

    private final Map<String, NewsProvider> providersByName;
    private final NewsArticleSymbolRepository articleSymbolRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final NewsSyncService newsSyncService;
    private final KestrelProperties properties;
    private final Counter providerFailuresCounter;

    public NewsService(
            List<NewsProvider> providers,
            NewsArticleSymbolRepository articleSymbolRepository,
            MarketDataQueryService marketDataQueryService,
            NewsSyncService newsSyncService,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        Map<String, NewsProvider> map = new LinkedHashMap<>();
        for (NewsProvider provider : providers) {
            map.put(provider.providerName().toLowerCase(Locale.ROOT), provider);
        }
        this.providersByName = map;
        this.articleSymbolRepository = articleSymbolRepository;
        this.marketDataQueryService = marketDataQueryService;
        this.newsSyncService = newsSyncService;
        this.properties = properties;
        this.providerFailuresCounter = Counter.builder("kestrel.news.provider.failures")
                .description("Failures encountered while querying the active news provider")
                .register(meterRegistry);
    }

    @Transactional(readOnly = true)
    public NewsPageView list(String rawCategory, String rawSymbol, int page, int size) {
        String category = validateCategory(rawCategory);
        int safePage = Math.max(0, page);
        int maxSize = Math.max(1, properties.getNews().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxSize);

        Long symbolId = null;
        if (rawSymbol != null && !rawSymbol.isBlank()) {
            String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
            Map<String, SymbolRef> found = marketDataQueryService.findActiveSymbolsByCodes(List.of(normalized));
            SymbolRef ref = found.get(normalized);
            if (ref == null) {
                return new NewsPageView(List.of(), safePage, safeSize, 0, 0);
            }
            symbolId = ref.id();
        }

        PageRequest pageable = PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.DESC, "publishedAt"));
        NewsProvider provider = resolveProvider();
        Page<NewsArticleEntity> result;
        try {
            result = provider.fetchArticles(category, symbolId, Instant.now(), pageable);
        } catch (RuntimeException ex) {
            providerFailuresCounter.increment();
            throw ex;
        }

        List<NewsArticleEntity> entities = result.getContent();
        Map<UUID, List<String>> relatedByArticle = loadRelatedSymbols(entities);

        List<NewsArticleView> views = entities.stream()
                .map(e -> toSanitizedView(e, relatedByArticle.getOrDefault(e.getId(), List.of())))
                .toList();

        return new NewsPageView(
                views,
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional(readOnly = true)
    public NewsArticleView getById(UUID id) {
        NewsProvider provider = resolveProvider();
        NewsArticleEntity entity;
        try {
            entity = provider.findById(id, Instant.now())
                    .orElseThrow(() -> KestrelException.notFound("NEWS_NOT_FOUND", "News article not found"));
        } catch (KestrelException ex) {
            if (ex.getStatus().is5xxServerError()) {
                providerFailuresCounter.increment();
            }
            throw ex;
        } catch (RuntimeException ex) {
            providerFailuresCounter.increment();
            throw ex;
        }

        Map<UUID, List<String>> related = loadRelatedSymbols(List.of(entity));
        return toSanitizedView(entity, related.getOrDefault(entity.getId(), List.of()));
    }

    /**
     * Exposes current news provider status, last sync timestamp, attribution, and disclaimer
     * for {@code GET /api/v1/news/status} and {@code GET /api/v1/admin/stats}.
     */
    @Transactional(readOnly = true)
    public NewsStatusView getStatus() {
        return newsSyncService.getOperationalStatus();
    }

    /**
     * Exposes extended operational news metrics (budget, circuit breaker, last error category,
     * sync outcome counts, category breakdown) for {@code ROLE_ADMIN} endpoints.
     */
    @Transactional(readOnly = true)
    public AdminNewsStatusView getAdminStatus() {
        return newsSyncService.getAdminOperationalStatus();
    }

    /**
     * Triggers one manual Finnhub sync cycle through the shared budget manager and circuit breaker.
     */
    public NewsSyncService.SyncSummary triggerManualSync() {
        return newsSyncService.triggerManualSync();
    }

    private NewsProvider resolveProvider() {
        String configured = properties.getNews().getProvider();
        String key = (configured == null || configured.isBlank()) ? "database" : configured.trim().toLowerCase(Locale.ROOT);
        NewsProvider provider = providersByName.get(key);
        if (provider == null) {
            providerFailuresCounter.increment();
            throw KestrelException.badRequest("UNKNOWN_NEWS_PROVIDER", "Unsupported news provider: " + configured);
        }
        return provider;
    }

    private String validateCategory(String rawCategory) {
        if (rawCategory == null || rawCategory.isBlank()) {
            return null;
        }
        String trimmed = rawCategory.trim();
        for (String allowed : ALLOWED_CATEGORIES) {
            if (allowed.equalsIgnoreCase(trimmed)) {
                return "All".equals(allowed) ? null : allowed;
            }
        }
        throw KestrelException.badRequest("INVALID_NEWS_CATEGORY", "Invalid news category: " + rawCategory);
    }

    private Map<UUID, List<String>> loadRelatedSymbols(List<NewsArticleEntity> articles) {
        if (articles.isEmpty()) {
            return Map.of();
        }
        List<UUID> articleIds = articles.stream().map(NewsArticleEntity::getId).toList();
        List<NewsArticleSymbolEntity> links = articleSymbolRepository.findByIdArticleIdIn(articleIds);
        if (links.isEmpty()) {
            return Map.of();
        }
        List<Long> symbolIds = links.stream().map(l -> l.getId().getSymbolId()).distinct().toList();
        Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(symbolIds);

        Map<UUID, List<String>> map = new LinkedHashMap<>();
        for (NewsArticleSymbolEntity link : links) {
            SymbolRef ref = symbolRefs.get(link.getId().getSymbolId());
            if (ref != null) {
                map.computeIfAbsent(link.getId().getArticleId(), ignored -> new ArrayList<>()).add(ref.symbol());
            }
        }
        return map;
    }

    private NewsArticleView toSanitizedView(NewsArticleEntity entity, List<String> relatedSymbols) {
        int maxParagraphs = Math.max(1, properties.getNews().getMaxContentParagraphs());
        int maxChars = Math.max(256, properties.getNews().getMaxContentChars());

        List<String> sanitizedContent = new ArrayList<>();
        int totalChars = 0;
        if (entity.getContent() != null) {
            for (String paragraph : entity.getContent()) {
                if (sanitizedContent.size() >= maxParagraphs || totalChars >= maxChars) {
                    break;
                }
                String clean = sanitizeText(paragraph);
                if (clean.isEmpty()) {
                    continue;
                }
                if (totalChars + clean.length() > maxChars) {
                    clean = clean.substring(0, Math.max(0, maxChars - totalChars));
                }
                totalChars += clean.length();
                sanitizedContent.add(clean);
            }
        }

        String imageUrl = properties.getNews().isShowImages()
                ? sanitizeHttpImageUrl(entity.getImageUrl())
                : null;

        return new NewsArticleView(
                entity.getId(),
                sanitizeText(entity.getTitle()),
                sanitizeText(entity.getSummary()),
                sanitizedContent,
                sanitizeText(entity.getCategory()),
                sanitizeText(entity.getSource()),
                sanitizeText(entity.getAuthor()),
                entity.getPublishedAt(),
                sanitizeText(entity.getReadTime()),
                List.copyOf(relatedSymbols),
                imageUrl,
                entity.getSentiment()
        );
    }

    public static String sanitizeHttpImageUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = rawUrl.replaceAll("[\\p{Cntrl}]", "").trim();
        if (trimmed.length() > 2048 || trimmed.toLowerCase(Locale.ROOT).startsWith("data:")) {
            return null;
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if (scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))
                    && uri.getHost() != null && !uri.getHost().isBlank()) {
                return trimmed;
            }
        } catch (IllegalArgumentException ignored) {
            return null;
        }
        return null;
    }

    public static String sanitizeText(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String stripped = raw.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]", "").trim();
        StringBuilder sb = new StringBuilder(stripped.length() + 16);
        for (int i = 0; i < stripped.length(); i++) {
            char c = stripped.charAt(i);
            switch (c) {
                case '&' -> sb.append("&amp;");
                case '<' -> sb.append("&lt;");
                case '>' -> sb.append("&gt;");
                case '"' -> sb.append("&quot;");
                case '\'' -> sb.append("&#x27;");
                default -> sb.append(c);
            }
        }
        return sb.toString();
    }
}
