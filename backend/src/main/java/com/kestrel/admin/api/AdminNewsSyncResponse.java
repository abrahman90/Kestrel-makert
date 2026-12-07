package com.kestrel.admin.api;

import com.kestrel.news.application.NewsSyncService;

import java.util.Map;

public record AdminNewsSyncResponse(
        String outcome,
        int fetched,
        int inserted,
        int updated,
        int skipped,
        Map<String, Integer> skippedByReason
) {
    public static AdminNewsSyncResponse from(NewsSyncService.SyncSummary s) {
        return new AdminNewsSyncResponse(
                s.outcome(),
                s.fetched(),
                s.inserted(),
                s.updated(),
                s.skipped(),
                s.skippedByReason()
        );
    }
}
