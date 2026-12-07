package com.kestrel.admin.api;

import com.kestrel.marketdata.application.MarketDataAdminService;

import java.util.List;

public record AdminSymbolPageResponse(
        List<AdminSymbolResponse> items,
        int page,
        int size,
        long totalElements,
        int totalPages
) {
    public static AdminSymbolPageResponse from(MarketDataAdminService.AdminSymbolPageView view) {
        return new AdminSymbolPageResponse(
                view.items().stream().map(AdminSymbolResponse::from).toList(),
                view.page(),
                view.size(),
                view.totalElements(),
                view.totalPages()
        );
    }
}
