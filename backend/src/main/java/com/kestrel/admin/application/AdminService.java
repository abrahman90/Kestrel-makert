package com.kestrel.admin.application;

import com.kestrel.alert.application.AlertService;
import com.kestrel.auth.application.AuthService;
import com.kestrel.chart.application.ChartAnalyticsReportView;
import com.kestrel.chart.application.ChartAnalyticsService;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.drawing.application.DrawingTemplateService;
import com.kestrel.drawing.application.DrawingTemplateView;
import com.kestrel.marketdata.application.MarketDataAdminService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.news.application.AdminNewsStatusView;
import com.kestrel.news.application.NewsService;
import com.kestrel.news.application.NewsSyncService;
import com.kestrel.notification.application.NotificationService;
import com.kestrel.streaming.application.MarketStreamService;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.application.UserAccountSnapshot;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Orchestrates all ROLE_ADMIN administrative operations across modules strictly through
 * application-layer facades, recording an audit log entry for every write.
 */
@Service
@RequiredArgsConstructor
public class AdminService {

    private final UserAccountService userAccountService;
    private final AuthService authService;
    private final MarketStreamService marketStreamService;
    private final MarketDataAdminService marketDataAdminService;
    private final AlertService alertService;
    private final NotificationService notificationService;
    private final DrawingTemplateService drawingTemplateService;
    private final NewsService newsService;
    private final ChartAnalyticsService chartAnalyticsService;
    private final AdminAuditService auditService;
    private final CurrentUser currentUser;

    @Transactional(readOnly = true)
    public UserAccountService.UserPageView listUsers(String q, String role, Boolean enabled, int page, int size) {
        return userAccountService.listUsersForAdmin(q, role, enabled, page, size);
    }

    @Transactional(readOnly = true)
    public UserAccountSnapshot getUser(UUID userId) {
        return userAccountService.getUserForAdmin(userId);
    }

    @Transactional
    public UserAccountSnapshot updateUser(
            UUID targetUserId,
            Boolean enabled,
            String role,
            String requestIp) {
        UUID adminId = currentUser.id();
        UserAccountService.AdminUserUpdateResult result =
                userAccountService.updateUserForAdmin(adminId, targetUserId, enabled, role);

        int revokedTokens = 0;
        if (result.wasDisabled()) {
            revokedTokens = authService.revokeAllRefreshTokensForUser(targetUserId);
            marketStreamService.disconnectUserSessions(targetUserId);
        }

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("enabled", result.user().enabled());
        details.put("role", result.user().role());
        if (result.wasDisabled()) {
            details.put("revokedRefreshTokens", revokedTokens);
            details.put("webSocketSessionsClosed", true);
        }
        auditService.record(adminId, "USER_UPDATED", "USER", targetUserId.toString(), details, requestIp);
        return result.user();
    }

    @Transactional(readOnly = true)
    public MarketDataAdminService.AdminSymbolPageView listSymbols(int page, int size) {
        return marketDataAdminService.listSymbols(page, size);
    }

    @Transactional
    public SymbolRef createSymbol(MarketDataAdminService.CreateSymbolCommand cmd, String requestIp) {
        UUID adminId = currentUser.id();
        SymbolRef created = marketDataAdminService.createSymbol(cmd);

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("symbol", created.symbol());
        details.put("exchange", created.exchange());
        details.put("assetClass", created.category().name());
        details.put("priceScale", created.decimals());
        auditService.record(adminId, "SYMBOL_CREATED", "SYMBOL", String.valueOf(created.id()), details, requestIp);
        return created;
    }

    @Transactional
    public SymbolRef updateSymbol(Long symbolId, MarketDataAdminService.UpdateSymbolCommand cmd, String requestIp) {
        UUID adminId = currentUser.id();
        MarketDataAdminService.AdminSymbolUpdateResult result = marketDataAdminService.updateSymbol(symbolId, cmd);

        int expiredAlerts = 0;
        if (result.wasDeactivated()) {
            expiredAlerts = alertService.expireActiveAlertsForSymbol(
                    result.symbol().id(),
                    result.symbol().symbol(),
                    "Symbol deactivated by administrator");
        }

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("symbol", result.symbol().symbol());
        details.put("active", result.symbol().active());
        if (result.wasDeactivated()) {
            details.put("expiredActiveAlerts", expiredAlerts);
        }
        auditService.record(
                adminId,
                result.wasDeactivated() ? "SYMBOL_DEACTIVATED" : "SYMBOL_UPDATED",
                "SYMBOL",
                String.valueOf(symbolId),
                details,
                requestIp);
        return result.symbol();
    }

    @Transactional(readOnly = true)
    public List<DrawingTemplateView> listSystemTemplates() {
        return drawingTemplateService.listSystemTemplates();
    }

    @Transactional
    public DrawingTemplateView createSystemTemplate(
            DrawingTemplateService.CreateTemplateCommand cmd,
            boolean defaultForTool,
            String requestIp) {
        UUID adminId = currentUser.id();
        DrawingTemplateView created = drawingTemplateService.createSystemTemplate(cmd, defaultForTool);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("name", created.name());
        details.put("tool", created.tool());
        details.put("defaultForTool", created.isDefaultForTool());
        auditService.record(
                adminId, "SYSTEM_TEMPLATE_CREATED", "DRAWING_TEMPLATE", created.id().toString(), details, requestIp);
        return created;
    }

    @Transactional
    public DrawingTemplateView updateSystemTemplate(
            UUID templateId,
            DrawingTemplateService.UpdateTemplateCommand cmd,
            Boolean defaultForTool,
            String requestIp) {
        UUID adminId = currentUser.id();
        DrawingTemplateView updated = drawingTemplateService.updateSystemTemplate(templateId, cmd, defaultForTool);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("name", updated.name());
        details.put("tool", updated.tool());
        details.put("defaultForTool", updated.isDefaultForTool());
        auditService.record(
                adminId, "SYSTEM_TEMPLATE_UPDATED", "DRAWING_TEMPLATE", templateId.toString(), details, requestIp);
        return updated;
    }

    @Transactional
    public void deleteSystemTemplate(UUID templateId, String requestIp) {
        UUID adminId = currentUser.id();
        drawingTemplateService.deleteSystemTemplate(templateId);
        auditService.record(
                adminId, "SYSTEM_TEMPLATE_DELETED", "DRAWING_TEMPLATE", templateId.toString(), Map.of(), requestIp);
    }

    @Transactional(readOnly = true)
    public AdminNewsStatusView getAdminNewsStatus() {
        return newsService.getAdminStatus();
    }

    /**
     * Triggers one manual Finnhub sync cycle outside a long DB transaction (so each item's
     * REQUIRES_NEW upsert commits cleanly) and records an audit entry with outcome counts only.
     */
    public NewsSyncService.SyncSummary triggerNewsSync(String requestIp) {
        UUID adminId = currentUser.id();
        NewsSyncService.SyncSummary summary = newsService.triggerManualSync();

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("outcome", summary.outcome());
        details.put("fetched", summary.fetched());
        details.put("inserted", summary.inserted());
        details.put("updated", summary.updated());
        details.put("skipped", summary.skipped());
        auditService.record(adminId, "NEWS_SYNC_TRIGGERED", "NEWS", "finnhub", details, requestIp);
        return summary;
    }

    public MarketDataAdminService.UnsupportedCacheClearResult clearUnsupportedSymbolCache(
            String optionalSymbol,
            String requestIp) {
        UUID adminId = currentUser.id();
        MarketDataAdminService.UnsupportedCacheClearResult result =
                marketDataAdminService.clearUnsupportedSymbolCache(optionalSymbol);

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("symbol", optionalSymbol == null || optionalSymbol.isBlank() ? "ALL" : optionalSymbol.trim());
        details.put("clearedCount", result.clearedCount());
        details.put("remainingUnsupportedCount", result.remainingUnsupportedCount());
        auditService.record(
                adminId,
                "MARKET_UNSUPPORTED_CACHE_CLEARED",
                "MARKET_DATA",
                optionalSymbol == null || optionalSymbol.isBlank() ? "all" : optionalSymbol.trim(),
                details,
                requestIp
        );
        return result;
    }

    @Transactional(readOnly = true)
    public AdminStatsView getStats() {
        UserAccountService.UserCountsView users = userAccountService.countUsersForAdmin();
        MarketDataAdminService.MarketDataOperationalStats md = marketDataAdminService.getOperationalStats();
        AdminNewsStatusView news = newsService.getAdminStatus();
        return new AdminStatsView(
                users.totalUsers(),
                users.enabledUsers(),
                users.enabledAdmins(),
                md.totalSymbols(),
                md.activeSymbols(),
                alertService.countActiveAlerts(),
                notificationService.countByDeliveryStatus(),
                notificationService.countEmailByDeliveryStatus(),
                md.approxCandlesByTimeframe(),
                marketStreamService.activeConnectionCount(),
                md.lastTickTimeByProvider(),
                md.kafkaConsumerLag(),
                news.state(),
                news.lastSyncAt(),
                new AdminStatsView.NewsStatsSection(
                        news.provider(),
                        news.state(),
                        news.lastSyncAt(),
                        news.itemCount(),
                        news.articlesByCategory(),
                        news.budgetMinuteRemaining(),
                        news.budgetDayRemaining()
                ),
                md.kafkaLagByGroup().stream()
                        .map(g -> new AdminStatsView.KafkaGroupLagSection(
                                g.groupId(),
                                g.state(),
                                g.totalLag(),
                                g.maxPartitionLag(),
                                g.hotTopic(),
                                g.hotPartition(),
                                g.hotPartitionSharePct(),
                                g.partitions().stream()
                                        .map(p -> new AdminStatsView.KafkaPartitionLagSection(
                                                p.topic(),
                                                p.partition(),
                                                p.currentOffset(),
                                                p.endOffset(),
                                                p.lag()))
                                        .toList()))
                        .toList()
        );
    }

    @Transactional(readOnly = true)
    public ChartAnalyticsReportView getChartAnalytics(
            Instant from,
            Instant to,
            String symbol,
            String timeframe,
            String perfMode) {
        return chartAnalyticsService.query(from, to, symbol, timeframe, perfMode);
    }

    @Transactional(readOnly = true)
    public List<MarketDataAdminService.CandleHistorySeriesView> getCandleHistoryStatus(
            String symbol,
            String timeframe) {
        return marketDataAdminService.getCandleHistoryStatus(symbol, timeframe);
    }

    @Transactional(readOnly = true)
    public AdminAuditLogPageView listAuditLog(int page, int size) {
        return auditService.list(page, size);
    }
}
