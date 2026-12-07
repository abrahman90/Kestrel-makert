package com.kestrel.admin.application;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public record AdminStatsView(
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
    public AdminStatsView(
            long totalUsers,
            long enabledUsers,
            long enabledAdmins,
            long totalSymbols,
            long activeSymbols,
            long activeAlerts,
            Map<String, Long> notificationsByStatus,
            Map<String, Long> approxCandlesByTimeframe,
            int activeWebSocketConnections,
            Map<String, Instant> lastTickTimeByProvider,
            Double kafkaConsumerLag,
            String newsProviderState,
            Instant lastNewsSyncAt,
            NewsStatsSection news
    ) {
        this(
                totalUsers,
                enabledUsers,
                enabledAdmins,
                totalSymbols,
                activeSymbols,
                activeAlerts,
                notificationsByStatus,
                Map.of(),
                approxCandlesByTimeframe,
                activeWebSocketConnections,
                lastTickTimeByProvider,
                kafkaConsumerLag,
                newsProviderState,
                lastNewsSyncAt,
                news,
                List.of()
        );
    }

    public record KafkaPartitionLagSection(
            String topic,
            int partition,
            long currentOffset,
            long endOffset,
            long lag
    ) {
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
    }
}
