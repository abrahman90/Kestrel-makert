package com.kestrel.news.provider;

public record FinnhubRawNewsItem(
        long id,
        String category,
        long datetimeSeconds,
        String headline,
        String summary,
        String source,
        String url,
        String image,
        String related
) {
}
