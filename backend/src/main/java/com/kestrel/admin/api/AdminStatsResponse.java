package com.kestrel.admin.api;

import com.kestrel.admin.application.AdminStatsView;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public record AdminStatsResponse(
        long totalUsers,
        long enabledUsers,
        long enabledAdmins,
        long totalSymbols,
        long activeSymbols,
        long activeAlerts,
        Map<String, Long> notificationsByStatus,
        Map<String, Long> emailNotificationsByStatus,
        Map<String, Long> approxCandlesByTimeframe,
        int activeWebSocketConnections,
        Map<String, Instant> lastTickTimeByProvider,
        Double kafkaConsumerLag,
        String newsProviderState,
        Instant lastNewsSyncAt,
        NewsStatsSection news,
        List<KafkaGroupLagSection> kafkaLagByGroup
) {
    public record KafkaPartitionLagSection(
            String topic,
            int partition,
            long currentOffset,
            long endOffset,
            long lag
    ) {
        public static KafkaPartitionLagSection from(AdminStatsView.KafkaPartitionLagSection p) {
            return new KafkaPartitionLagSection(p.topic(), p.partition(), p.currentOffset(), p.endOffset(), p.lag());
        }
    }

    public record KafkaGroupLagSection(
            String groupId,
            String state,
            long totalLag,
            long maxPartitionLag,
            String hotTopic,
            Integer hotPartition,
            double hotPartitionSharePct,
            List<KafkaPartitionLagSection> partitions
    ) {
        public static KafkaGroupLagSection from(AdminStatsView.KafkaGroupLagSection g) {
            return new KafkaGroupLagSection(
                    g.groupId(),
                    g.state(),
                    g.totalLag(),
                    g.maxPartitionLag(),
                    g.hotTopic(),
                    g.hotPartition(),
                    g.hotPartitionSharePct(),
                    g.partitions() != null ? g.partitions().stream().map(KafkaPartitionLagSection::from).toList() : List.of()
            );
        }
    }

    public record NewsStatsSection(
            String provider,
            String state,
            Instant lastSyncAt,
            long itemCount,
            Map<String, Long> articlesByCategory,
            int budgetMinuteRemaining,
            int budgetDayRemaining
    ) {
        public static NewsStatsSection from(AdminStatsView.NewsStatsSection n) {
            return new NewsStatsSection(
                    n.provider(),
                    n.state(),
                    n.lastSyncAt(),
                    n.itemCount(),
                    n.articlesByCategory(),
                    n.budgetMinuteRemaining(),
                    n.budgetDayRemaining()
            );
        }
    }

    public static AdminStatsResponse from(AdminStatsView v) {
        return new AdminStatsResponse(
                v.totalUsers(),
                v.enabledUsers(),
                v.enabledAdmins(),
                v.totalSymbols(),
                v.activeSymbols(),
                v.activeAlerts(),
                v.notificationsByStatus(),
                v.emailNotificationsByStatus() != null ? v.emailNotificationsByStatus() : Map.of(),
                v.approxCandlesByTimeframe(),
                v.activeWebSocketConnections(),
                v.lastTickTimeByProvider(),
                v.kafkaConsumerLag(),
                v.newsProviderState(),
                v.lastNewsSyncAt(),
                v.news() != null ? NewsStatsSection.from(v.news()) : null,
                v.kafkaLagByGroup() != null
                        ? v.kafkaLagByGroup().stream().map(KafkaGroupLagSection::from).toList()
                        : List.of()
        );
    }
}
