package com.kestrel.admin.api;

import com.kestrel.admin.application.AdminService;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.marketdata.application.MarketDataAdminService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin")
@PreAuthorize("hasRole('ADMIN')")
@RequiredArgsConstructor
@Tag(name = "Admin", description = "ROLE_ADMIN operational management, news sync, stats, and audit trail")
public class AdminController {

    private final AdminService adminService;
    private final RateLimitFilter rateLimitFilter;

    // --- Users ---

    @GetMapping("/users")
    @Operation(summary = "List users (paginated, filterable by q, role, enabled; never returns hashes or tokens)")
    public AdminUserPageResponse listUsers(
            @RequestParam(value = "q", required = false) String q,
            @RequestParam(value = "role", required = false) String role,
            @RequestParam(value = "enabled", required = false) Boolean enabled,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return AdminUserPageResponse.from(adminService.listUsers(q, role, enabled, page, size));
    }

    @GetMapping("/users/{id}")
    @Operation(summary = "Get a single user by ID")
    public AdminUserResponse getUser(@PathVariable("id") UUID id) {
        return AdminUserResponse.from(adminService.getUser(id));
    }

    @PatchMapping("/users/{id}")
    @Operation(summary = "Enable/disable a user or change role (blocks self-disable/demote and last-admin removal)")
    public AdminUserResponse updateUser(
            @PathVariable("id") UUID id,
            @Valid @RequestBody UpdateAdminUserRequest request,
            HttpServletRequest httpRequest) {
        return AdminUserResponse.from(adminService.updateUser(
                id, request.enabled(), request.role(), rateLimitFilter.resolveClientIp(httpRequest)));
    }

    // --- Symbols ---

    @GetMapping("/symbols")
    @Operation(summary = "List all symbols (active and inactive, paginated)")
    public AdminSymbolPageResponse listSymbols(
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "50") int size) {
        return AdminSymbolPageResponse.from(adminService.listSymbols(page, size));
    }

    @PostMapping("/symbols")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a new symbol and trigger idempotent historical candle backfill")
    public AdminSymbolResponse createSymbol(
            @Valid @RequestBody CreateAdminSymbolRequest request,
            HttpServletRequest httpRequest) {
        return AdminSymbolResponse.from(adminService.createSymbol(
                request.toCommand(), rateLimitFilter.resolveClientIp(httpRequest)));
    }

    @PatchMapping("/symbols/{id}")
    @Operation(summary = "Update or soft-deactivate a symbol (deactivation stops ticks and expires active alerts)")
    public AdminSymbolResponse updateSymbol(
            @PathVariable("id") Long id,
            @Valid @RequestBody UpdateAdminSymbolRequest request,
            HttpServletRequest httpRequest) {
        return AdminSymbolResponse.from(adminService.updateSymbol(
                id, request.toCommand(), rateLimitFilter.resolveClientIp(httpRequest)));
    }

    // --- System Drawing Templates ---

    @GetMapping("/drawing-templates")
    @Operation(summary = "List shared system drawing templates (user_id IS NULL)")
    public List<AdminSystemTemplateResponse> listSystemTemplates() {
        return adminService.listSystemTemplates().stream()
                .map(AdminSystemTemplateResponse::from)
                .toList();
    }

    @PostMapping("/drawing-templates")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a shared system drawing template")
    public AdminSystemTemplateResponse createSystemTemplate(
            @Valid @RequestBody CreateAdminSystemTemplateRequest request,
            HttpServletRequest httpRequest) {
        return AdminSystemTemplateResponse.from(adminService.createSystemTemplate(
                request.toCommand(),
                Boolean.TRUE.equals(request.isDefaultForTool()),
                rateLimitFilter.resolveClientIp(httpRequest)));
    }

    @PatchMapping("/drawing-templates/{id}")
    @Operation(summary = "Update a shared system drawing template")
    public AdminSystemTemplateResponse updateSystemTemplate(
            @PathVariable("id") UUID id,
            @Valid @RequestBody UpdateAdminSystemTemplateRequest request,
            HttpServletRequest httpRequest) {
        return AdminSystemTemplateResponse.from(adminService.updateSystemTemplate(
                id,
                request.toCommand(),
                request.isDefaultForTool(),
                rateLimitFilter.resolveClientIp(httpRequest)));
    }

    @DeleteMapping("/drawing-templates/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete a shared system drawing template and clear pointing user defaults")
    public void deleteSystemTemplate(
            @PathVariable("id") UUID id,
            HttpServletRequest httpRequest) {
        adminService.deleteSystemTemplate(id, rateLimitFilter.resolveClientIp(httpRequest));
    }

    // --- News Operations (Admin Only) ---

    @GetMapping("/news/status")
    @Operation(summary = "Extended news provider status including budget remaining, circuit breaker, last error category, and sync counts")
    public AdminNewsStatusResponse newsStatus() {
        return AdminNewsStatusResponse.from(adminService.getAdminNewsStatus());
    }

    @PostMapping("/news/sync")
    @Operation(summary = "Trigger one Finnhub news sync cycle (respects budget & circuit breaker; 409 if running/disabled, 429 if budget empty)")
    public AdminNewsSyncResponse triggerNewsSync(HttpServletRequest httpRequest) {
        return AdminNewsSyncResponse.from(
                adminService.triggerNewsSync(rateLimitFilter.resolveClientIp(httpRequest)));
    }

    @PostMapping("/market/unsupported-cache/clear")
    @Operation(summary = "Clear Twelve Data negative cache of unsupported symbols (all or a specific ?symbol=)")
    public MarketDataAdminService.UnsupportedCacheClearResult clearUnsupportedSymbolCache(
            @RequestParam(value = "symbol", required = false) String symbol,
            HttpServletRequest httpRequest) {
        return adminService.clearUnsupportedSymbolCache(symbol, rateLimitFilter.resolveClientIp(httpRequest));
    }

    // --- Stats & Audit Log ---

    @GetMapping("/stats")
    @Operation(summary = "Cheap operational stats (counts, approximate candle rows, WS connections, lag, news status)")
    public AdminStatsResponse stats() {
        return AdminStatsResponse.from(adminService.getStats());
    }

    @GetMapping("/chart-analytics")
    @Operation(summary = "Aggregated chart performance telemetry with approximate histogram percentiles (p50/p95/p99), hourly time-series, slowest pairs, and baseline vs optimized comparisons")
    public AdminChartAnalyticsResponse chartAnalytics(
            @RequestParam(value = "from", required = false) String from,
            @RequestParam(value = "to", required = false) String to,
            @RequestParam(value = "symbol", required = false) String symbol,
            @RequestParam(value = "timeframe", required = false) String timeframe,
            @RequestParam(value = "perfMode", required = false) String perfMode) {
        return AdminChartAnalyticsResponse.from(
                adminService.getChartAnalytics(
                        parseFlexibleInstant("from", from),
                        parseFlexibleInstant("to", to),
                        symbol,
                        timeframe,
                        perfMode));
    }

    private static Instant parseFlexibleInstant(String paramName, String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        try {
            if (trimmed.matches("^-?\\d+$")) {
                long num = Long.parseLong(trimmed);
                return num > 100_000_000_000L ? Instant.ofEpochMilli(num) : Instant.ofEpochSecond(num);
            }
            return Instant.parse(trimmed);
        } catch (Exception ex) {
            throw KestrelException.badRequest("INVALID_TIMESTAMP", paramName + " must be ISO-8601 or epoch seconds/ms");
        }
    }

    @GetMapping("/candle-history")
    @Operation(summary = "Stored candle depth and deep-backfill status per symbol and timeframe")
    public AdminCandleHistoryResponse candleHistory(
            @RequestParam(value = "symbol", required = false) String symbol,
            @RequestParam(value = "timeframe", required = false) String timeframe) {
        return AdminCandleHistoryResponse.from(adminService.getCandleHistoryStatus(symbol, timeframe));
    }

    @GetMapping("/audit-log")
    @Operation(summary = "Paginated admin audit trail (newest first)")
    public AdminAuditLogPageResponse auditLog(
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return AdminAuditLogPageResponse.from(adminService.listAuditLog(page, size));
    }
}
