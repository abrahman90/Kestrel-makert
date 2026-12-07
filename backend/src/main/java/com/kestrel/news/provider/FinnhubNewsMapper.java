package com.kestrel.news.provider;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.security.TokenHashUtil;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.domain.NewsSentiment;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Pure deterministic mapper and sanitizer converting Finnhub raw news payloads into
 * validated Kestrel domain records matching the frontend {@code NewsArticle} contract.
 */
public final class FinnhubNewsMapper {

    private static final int MAX_TITLE_LENGTH = 300;
    private static final int MAX_SOURCE_LENGTH = 120;
    private static final int MAX_URL_LENGTH = 2048;

    private static final Pattern SCRIPT_STYLE_PATTERN =
            Pattern.compile("(?is)<(script|style)[^>]*>.*?</\\1>");
    private static final Pattern HTML_TAG_PATTERN = Pattern.compile("<[^>]+>");
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]");
    private static final Pattern MULTI_WHITESPACE = Pattern.compile("[ \\t\\f\\r]+");
    private static final Pattern NON_ALNUM = Pattern.compile("[^a-z0-9]+");

    /**
     * Explicit, table-driven keyword matcher for major Forex pairs, Crypto assets, and
     * Commodities. Never guesses — only emits a symbol if it also exists in our active
     * {@code symbols} catalog.
     */
    static final Map<String, List<String>> KEYWORD_SYMBOL_TABLE = buildKeywordTable();

    private static final List<String> BULLISH_HEURISTIC_TERMS = List.of(
            "beats estimates", "record high", "raises guidance", "upgrades to buy", "rally", "surges");
    private static final List<String> BEARISH_HEURISTIC_TERMS = List.of(
            "misses estimates", "cuts guidance", "downgrades to sell", "plunges", "selloff", "slumps");

    private FinnhubNewsMapper() {
    }

    public record MappedNewsArticle(
            String providerItemId,
            String title,
            String summary,
            List<String> content,
            String category,
            String source,
            String author,
            Instant publishedAt,
            String readTime,
            String url,
            String imageUrl,
            NewsSentiment sentiment,
            String headlineFingerprint,
            List<Long> relatedSymbolIds
    ) {
    }

    public record MappingResult(
            MappedNewsArticle article,
            String skipReason
    ) {
        public boolean isAccepted() {
            return article != null;
        }

        public static MappingResult accepted(MappedNewsArticle article) {
            return new MappingResult(article, null);
        }

        public static MappingResult skipped(String reason) {
            return new MappingResult(null, reason);
        }
    }

    public static MappingResult map(
            FinnhubRawNewsItem raw,
            String requestedCategory,
            String companySymbolOverride,
            Map<String, SymbolRef> activeSymbolsByCode,
            KestrelProperties.News newsProps,
            Instant now) {
        if (raw == null || raw.id() <= 0 || raw.datetimeSeconds() <= 0) {
            return MappingResult.skipped("malformed");
        }

        String title = truncate(cleanPlainText(raw.headline()), MAX_TITLE_LENGTH);
        if (title.isBlank()) {
            return MappingResult.skipped("missing_title");
        }

        String validatedUrl = validateArticleUrl(raw.url());
        if (validatedUrl == null) {
            return MappingResult.skipped("invalid_url");
        }

        Instant publishedAt = Instant.ofEpochSecond(raw.datetimeSeconds());
        long maxFutureSkew = Math.max(0L, newsProps.getFutureSkewSeconds());
        if (publishedAt.isAfter(now.plusSeconds(maxFutureSkew))) {
            return MappingResult.skipped("future_date");
        }

        int summaryMaxLen = Math.max(80, newsProps.getSummaryMaxLength());
        String rawSummary = cleanParagraphPreservingText(raw.summary());
        String summary = rawSummary.isBlank() ? title : truncate(rawSummary, summaryMaxLen);

        List<String> content = splitParagraphs(summary);
        String source = truncate(cleanPlainText(raw.source()), MAX_SOURCE_LENGTH);
        if (source.isBlank()) {
            source = "Finnhub";
        }
        // Finnhub provides no author; use source name rather than inventing a person
        String author = source;

        String category = mapCategory(requestedCategory, raw.category(), companySymbolOverride != null);
        String readTime = estimateReadTime(summary);

        String imageUrl = newsProps.isShowImages()
                ? sanitizeHttpsImageUrl(raw.image(), newsProps.getImageMaxUrlLength(), newsProps.getImageAllowedHosts())
                : null;

        NewsSentiment sentiment = newsProps.getFinnhub().isKeywordSentimentEnabled()
                ? classifyHeuristicSentiment(title + " " + summary)
                : NewsSentiment.NEUTRAL;

        List<Long> relatedSymbolIds = resolveRelatedSymbolIds(
                raw.related(),
                companySymbolOverride,
                title,
                summary,
                activeSymbolsByCode
        );

        String fingerprint = computeHeadlineFingerprint(title);

        return MappingResult.accepted(new MappedNewsArticle(
                String.valueOf(raw.id()),
                title,
                summary,
                content,
                category,
                source,
                author,
                publishedAt,
                readTime,
                validatedUrl,
                imageUrl,
                sentiment,
                fingerprint,
                relatedSymbolIds
        ));
    }

    public static String mapCategory(String requestedCategory, String itemCategory, boolean isCompanyNews) {
        if (isCompanyNews) {
            return "Stocks";
        }
        String candidate = (requestedCategory != null && !requestedCategory.isBlank())
                ? requestedCategory
                : itemCategory;
        if (candidate == null || candidate.isBlank()) {
            return "Macro";
        }
        return switch (candidate.trim().toLowerCase(Locale.ROOT)) {
            case "forex" -> "Forex";
            case "crypto" -> "Crypto";
            case "merger", "company", "company news", "stocks" -> "Stocks";
            case "general", "top news", "business", "macro" -> "Macro";
            default -> "Macro";
        };
    }

    public static List<Long> resolveRelatedSymbolIds(
            String rawRelated,
            String companySymbolOverride,
            String title,
            String summary,
            Map<String, SymbolRef> activeSymbolsByCode) {
        if (activeSymbolsByCode == null || activeSymbolsByCode.isEmpty()) {
            return List.of();
        }
        Set<Long> matchedIds = new LinkedHashSet<>();

        // 1. Explicit company-news query symbol
        if (companySymbolOverride != null && !companySymbolOverride.isBlank()) {
            SymbolRef ref = activeSymbolsByCode.get(companySymbolOverride.trim().toUpperCase(Locale.ROOT));
            if (ref != null) {
                matchedIds.add(ref.id());
            }
        }

        // 2. Provider's comma-separated `related` tickers mapped strictly against our symbols table
        if (rawRelated != null && !rawRelated.isBlank()) {
            for (String token : rawRelated.split("[,;\\s]+")) {
                String normalized = token.trim().toUpperCase(Locale.ROOT);
                if (normalized.isEmpty()) {
                    continue;
                }
                SymbolRef exact = activeSymbolsByCode.get(normalized);
                if (exact != null) {
                    matchedIds.add(exact.id());
                    continue;
                }
                // Handle exchange prefixes like "BINANCE:BTCUSDT" or "OANDA:EUR_USD"
                int colonIdx = normalized.indexOf(':');
                if (colonIdx > 0 && colonIdx + 1 < normalized.length()) {
                    String suffix = normalized.substring(colonIdx + 1).replace('_', '/');
                    SymbolRef fromSuffix = activeSymbolsByCode.get(suffix);
                    if (fromSuffix != null) {
                        matchedIds.add(fromSuffix.id());
                    } else if (suffix.endsWith("USDT")) {
                        String usdPair = suffix.substring(0, suffix.length() - 4) + "/USD";
                        SymbolRef cryptoRef = activeSymbolsByCode.get(usdPair);
                        if (cryptoRef != null) {
                            matchedIds.add(cryptoRef.id());
                        }
                    }
                }
            }
        }

        // 3. Table-driven keyword match for major Forex pairs, Crypto, and Commodities
        String haystack = (" " + (title == null ? "" : title) + " " + (summary == null ? "" : summary) + " ")
                .toLowerCase(Locale.ROOT);
        for (Map.Entry<String, List<String>> entry : KEYWORD_SYMBOL_TABLE.entrySet()) {
            SymbolRef ref = activeSymbolsByCode.get(entry.getKey());
            if (ref == null || matchedIds.contains(ref.id())) {
                continue;
            }
            for (String keyword : entry.getValue()) {
                if (containsWholePhrase(haystack, keyword)) {
                    matchedIds.add(ref.id());
                    break;
                }
            }
        }

        return List.copyOf(matchedIds);
    }

    public static String cleanPlainText(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String withoutScripts = SCRIPT_STYLE_PATTERN.matcher(raw).replaceAll(" ");
        String withoutTags = HTML_TAG_PATTERN.matcher(withoutScripts).replaceAll(" ");
        String decoded = decodeCommonHtmlEntities(withoutTags);
        String noCtrl = CONTROL_CHARS.matcher(decoded).replaceAll(" ");
        return noCtrl.replace('\n', ' ').replaceAll("\\s+", " ").trim();
    }

    private static String cleanParagraphPreservingText(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String withoutScripts = SCRIPT_STYLE_PATTERN.matcher(raw).replaceAll(" ");
        String withBreakHints = withoutScripts.replaceAll("(?i)</p>|<br\\s*/?>", "\n");
        String withoutTags = HTML_TAG_PATTERN.matcher(withBreakHints).replaceAll(" ");
        String decoded = decodeCommonHtmlEntities(withoutTags);
        String noCtrl = CONTROL_CHARS.matcher(decoded).replaceAll(" ");
        String[] lines = noCtrl.split("\n+");
        List<String> cleaned = new ArrayList<>(lines.length);
        for (String line : lines) {
            String collapsed = MULTI_WHITESPACE.matcher(line).replaceAll(" ").trim();
            if (!collapsed.isEmpty()) {
                cleaned.add(collapsed);
            }
        }
        return String.join("\n", cleaned);
    }

    private static String decodeCommonHtmlEntities(String text) {
        return text
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&#x27;", "'")
                .replace("&apos;", "'")
                .replace("&nbsp;", " ");
    }

    private static List<String> splitParagraphs(String summary) {
        if (summary == null || summary.isBlank()) {
            return List.of();
        }
        String[] parts = summary.split("\n+");
        List<String> paragraphs = new ArrayList<>(parts.length);
        for (String part : parts) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) {
                paragraphs.add(trimmed);
            }
        }
        return paragraphs.isEmpty() ? List.of(summary.trim()) : List.copyOf(paragraphs);
    }

    public static String validateArticleUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = CONTROL_CHARS.matcher(rawUrl).replaceAll("").trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) {
            return null;
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("vbscript:")) {
            return null;
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if (scheme != null
                    && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))
                    && uri.getHost() != null
                    && !uri.getHost().isBlank()) {
                return trimmed;
            }
        } catch (IllegalArgumentException ignored) {
            return null;
        }
        return null;
    }

    public static String sanitizeHttpsImageUrl(String rawUrl, int maxLength, List<String> allowedHosts) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = CONTROL_CHARS.matcher(rawUrl).replaceAll("").trim();
        int cap = Math.max(64, maxLength);
        if (trimmed.isEmpty() || trimmed.length() > cap) {
            return null;
        }
        try {
            URI uri = URI.create(trimmed);
            if (!"https".equalsIgnoreCase(uri.getScheme())) {
                return null;
            }
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return null;
            }
            if (allowedHosts != null && !allowedHosts.isEmpty()) {
                String lowerHost = host.toLowerCase(Locale.ROOT);
                boolean allowed = false;
                for (String pattern : allowedHosts) {
                    if (pattern == null || pattern.isBlank()) {
                        continue;
                    }
                    String p = pattern.trim().toLowerCase(Locale.ROOT);
                    if (lowerHost.equals(p) || lowerHost.endsWith("." + p)) {
                        allowed = true;
                        break;
                    }
                }
                if (!allowed) {
                    return null;
                }
            }
            return trimmed;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    public static String computeHeadlineFingerprint(String title) {
        if (title == null || title.isBlank()) {
            return "";
        }
        String normalized = NON_ALNUM.matcher(title.toLowerCase(Locale.ROOT)).replaceAll(" ").trim();
        return TokenHashUtil.sha256Hex(normalized);
    }

    public static String estimateReadTime(String summary) {
        if (summary == null || summary.isBlank()) {
            return "1 min read";
        }
        int words = summary.trim().split("\\s+").length;
        int minutes = Math.max(1, (words + 199) / 200);
        return minutes + " min read";
    }

    private static NewsSentiment classifyHeuristicSentiment(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        int score = 0;
        for (String term : BULLISH_HEURISTIC_TERMS) {
            if (lower.contains(term)) {
                score++;
            }
        }
        for (String term : BEARISH_HEURISTIC_TERMS) {
            if (lower.contains(term)) {
                score--;
            }
        }
        if (score > 0) {
            return NewsSentiment.BULLISH;
        }
        if (score < 0) {
            return NewsSentiment.BEARISH;
        }
        return NewsSentiment.NEUTRAL;
    }

    private static boolean containsWholePhrase(String paddedLowerHaystack, String lowerPhrase) {
        int idx = paddedLowerHaystack.indexOf(lowerPhrase);
        while (idx >= 0) {
            boolean leftBoundary = idx == 0 || !Character.isLetterOrDigit(paddedLowerHaystack.charAt(idx - 1));
            int endIdx = idx + lowerPhrase.length();
            boolean rightBoundary = endIdx >= paddedLowerHaystack.length()
                    || !Character.isLetterOrDigit(paddedLowerHaystack.charAt(endIdx));
            if (leftBoundary && rightBoundary) {
                return true;
            }
            idx = paddedLowerHaystack.indexOf(lowerPhrase, idx + 1);
        }
        return false;
    }

    private static String truncate(String text, int maxLen) {
        if (text == null || text.length() <= maxLen) {
            return text == null ? "" : text;
        }
        return text.substring(0, maxLen).trim();
    }

    private static Map<String, List<String>> buildKeywordTable() {
        Map<String, List<String>> table = new LinkedHashMap<>();
        // Major Forex pairs
        table.put("EUR/USD", List.of("eur/usd", "eurusd", "euro/dollar"));
        table.put("GBP/USD", List.of("gbp/usd", "gbpusd", "pound/dollar", "cable"));
        table.put("USD/JPY", List.of("usd/jpy", "usdjpy", "dollar/yen"));
        table.put("USD/CHF", List.of("usd/chf", "usdchf", "dollar/franc"));
        table.put("AUD/USD", List.of("aud/usd", "audusd", "aussie/dollar"));
        table.put("USD/CAD", List.of("usd/cad", "usdcad", "dollar/loonie"));
        table.put("NZD/USD", List.of("nzd/usd", "nzdusd", "kiwi/dollar"));
        // Major Crypto assets
        table.put("BTC/USD", List.of("btc/usd", "btcusd", "bitcoin", "btc"));
        table.put("ETH/USD", List.of("eth/usd", "ethusd", "ethereum", "ether"));
        table.put("SOL/USD", List.of("sol/usd", "solusd", "solana"));
        table.put("XRP/USD", List.of("xrp/usd", "xrpusd", "ripple", "xrp"));
        table.put("BNB/USD", List.of("bnb/usd", "bnbusd", "binance coin"));
        // Major Commodities (Finnhub has no commodities category; match explicit mentions)
        table.put("XAU/USD", List.of("xau/usd", "xauusd", "gold price", "spot gold", "gold futures"));
        table.put("XAG/USD", List.of("xag/usd", "xagusd", "silver price", "spot silver"));
        table.put("WTI", List.of("wti crude", "west texas intermediate", "wti oil"));
        table.put("BRENT", List.of("brent crude", "brent oil"));
        table.put("NGAS", List.of("natural gas", "henry hub"));
        return Map.copyOf(table);
    }
}
