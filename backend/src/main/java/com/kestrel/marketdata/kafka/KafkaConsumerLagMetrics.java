package com.kestrel.marketdata.kafka;

import com.kestrel.common.config.KestrelProperties;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.admin.ConsumerGroupDescription;
import org.apache.kafka.clients.admin.ConsumerGroupListing;
import org.apache.kafka.clients.admin.ListConsumerGroupOffsetsSpec;
import org.apache.kafka.clients.admin.ListOffsetsResult;
import org.apache.kafka.clients.admin.OffsetSpec;
import org.apache.kafka.clients.consumer.OffsetAndMetadata;
import org.apache.kafka.common.Metric;
import org.apache.kafka.common.MetricName;
import org.apache.kafka.common.TopicPartition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Exposes Kafka consumer lag both via Micrometer ({@code kestrel.marketdata.kafka.consumer.lag})
 * and via per-group, per-partition lag breakdowns using {@link AdminClient}.
 *
 * <p>Unlike {@code records-lag-max}, which only reports the highest single-partition lag seen
 * locally by one JVM consumer client, {@link #collectGroupLags()} sums committed-to-end-offset
 * lag across every partition of each market-data consumer group and surfaces hot-partition skew.
 */
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.kafka.enabled", havingValue = "true", matchIfMissing = true)
public class KafkaConsumerLagMetrics {

    private static final Logger log = LoggerFactory.getLogger(KafkaConsumerLagMetrics.class);
    private static final Duration CACHE_TTL = Duration.ofSeconds(5);
    private static final long ADMIN_TIMEOUT_MS = 2500L;

    public record PartitionLag(
            String topic,
            int partition,
            long currentOffset,
            long endOffset,
            long lag
    ) {
    }

    public record GroupLag(
            String groupId,
            String state,
            long totalLag,
            long maxPartitionLag,
            String hotTopic,
            Integer hotPartition,
            double hotPartitionSharePct,
            List<PartitionLag> partitions
    ) {
    }

    private record CachedSnapshot(Instant fetchedAt, List<GroupLag> groups) {
    }

    private final ObjectProvider<KafkaListenerEndpointRegistry> registryProvider;
    private final ObjectProvider<KafkaAdmin> kafkaAdminProvider;
    private final ObjectProvider<KestrelProperties> propertiesProvider;
    private final AtomicReference<CachedSnapshot> snapshotCache = new AtomicReference<>();

    public KafkaConsumerLagMetrics(
            ObjectProvider<KafkaListenerEndpointRegistry> registryProvider,
            MeterRegistry meterRegistry) {
        this(registryProvider, null, null, meterRegistry);
    }

    @Autowired
    public KafkaConsumerLagMetrics(
            ObjectProvider<KafkaListenerEndpointRegistry> registryProvider,
            ObjectProvider<KafkaAdmin> kafkaAdminProvider,
            ObjectProvider<KestrelProperties> propertiesProvider,
            MeterRegistry meterRegistry) {
        this.registryProvider = registryProvider;
        this.kafkaAdminProvider = kafkaAdminProvider;
        this.propertiesProvider = propertiesProvider;
        Gauge.builder("kestrel.marketdata.kafka.consumer.lag", this, KafkaConsumerLagMetrics::computeMaxLag)
                .description("Total observed record lag across Kestrel Kafka consumer groups (falling back to container records-lag-max)")
                .register(meterRegistry);
    }

    public double computeMaxLag() {
        List<GroupLag> groups = collectGroupLags();
        if (!groups.isEmpty()) {
            long total = 0L;
            for (GroupLag g : groups) {
                total += Math.max(0L, g.totalLag());
            }
            return (double) total;
        }
        return computeContainerMaxLagFallback();
    }

    public List<GroupLag> collectGroupLags() {
        KafkaAdmin admin = kafkaAdminProvider != null ? kafkaAdminProvider.getIfAvailable() : null;
        if (admin == null) {
            return List.of();
        }
        CachedSnapshot cached = snapshotCache.get();
        Instant now = Instant.now();
        if (cached != null && Duration.between(cached.fetchedAt(), now).compareTo(CACHE_TTL) < 0) {
            return cached.groups();
        }
        List<GroupLag> fresh = fetchGroupLagsFromBroker(admin);
        snapshotCache.set(new CachedSnapshot(now, fresh));
        return fresh;
    }

    protected List<GroupLag> fetchGroupLagsFromBroker(KafkaAdmin admin) {
        Map<String, Object> props = admin.getConfigurationProperties();
        if (props == null || props.isEmpty()) {
            return List.of();
        }
        try (AdminClient client = AdminClient.create(props)) {
            Set<String> groupIds = resolveTargetGroupIds(client);
            if (groupIds.isEmpty()) {
                return List.of();
            }

            Map<String, ConsumerGroupDescription> descriptions = Map.of();
            try {
                descriptions = client.describeConsumerGroups(groupIds)
                        .all()
                        .get(ADMIN_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            } catch (Exception ex) {
                log.debug("Failed to describe consumer groups: {}", ex.getMessage());
            }

            Map<String, ListConsumerGroupOffsetsSpec> offsetSpecs = new HashMap<>();
            for (String groupId : groupIds) {
                offsetSpecs.put(groupId, new ListConsumerGroupOffsetsSpec());
            }
            Map<String, Map<TopicPartition, OffsetAndMetadata>> groupOffsets = client
                    .listConsumerGroupOffsets(offsetSpecs)
                    .all()
                    .get(ADMIN_TIMEOUT_MS, TimeUnit.MILLISECONDS);

            Set<TopicPartition> allPartitions = new LinkedHashSet<>();
            for (Map<TopicPartition, OffsetAndMetadata> offsets : groupOffsets.values()) {
                if (offsets != null) {
                    allPartitions.addAll(offsets.keySet());
                }
            }
            if (allPartitions.isEmpty()) {
                return List.of();
            }

            Map<TopicPartition, OffsetSpec> latestSpecs = new HashMap<>();
            for (TopicPartition tp : allPartitions) {
                latestSpecs.put(tp, OffsetSpec.latest());
            }
            Map<TopicPartition, ListOffsetsResult.ListOffsetsResultInfo> endOffsetInfos = client
                    .listOffsets(latestSpecs)
                    .all()
                    .get(ADMIN_TIMEOUT_MS, TimeUnit.MILLISECONDS);

            Map<TopicPartition, Long> endOffsets = new HashMap<>();
            for (Map.Entry<TopicPartition, ListOffsetsResult.ListOffsetsResultInfo> entry : endOffsetInfos.entrySet()) {
                if (entry.getValue() != null) {
                    endOffsets.put(entry.getKey(), entry.getValue().offset());
                }
            }

            List<GroupLag> result = new ArrayList<>();
            for (String groupId : groupIds) {
                Map<TopicPartition, OffsetAndMetadata> rawGroupOffsets = groupOffsets.getOrDefault(groupId, Map.of());
                if (rawGroupOffsets == null || rawGroupOffsets.isEmpty()) {
                    continue;
                }
                Map<TopicPartition, Long> committed = new HashMap<>();
                for (Map.Entry<TopicPartition, OffsetAndMetadata> e : rawGroupOffsets.entrySet()) {
                    if (e.getValue() != null) {
                        committed.put(e.getKey(), e.getValue().offset());
                    }
                }
                ConsumerGroupDescription desc = descriptions.get(groupId);
                String state = desc != null && desc.state() != null ? desc.state().name() : "UNKNOWN";
                result.add(computeGroupLagFromOffsets(groupId, state, committed, endOffsets));
            }
            result.sort(Comparator.comparingLong(GroupLag::totalLag).reversed()
                    .thenComparing(GroupLag::groupId));
            return List.copyOf(result);
        } catch (Exception ex) {
            log.debug("Unable to query Kafka AdminClient for per-partition consumer lag: {}", ex.getMessage());
            return List.of();
        }
    }

    private Set<String> resolveTargetGroupIds(AdminClient client) {
        Set<String> groupIds = new LinkedHashSet<>();
        KestrelProperties props = propertiesProvider != null ? propertiesProvider.getIfAvailable() : null;
        if (props != null && props.getMarketdata() != null && props.getMarketdata().getKafka() != null) {
            KestrelProperties.ConsumerGroups cg = props.getMarketdata().getKafka().getConsumerGroups();
            addIfNotBlank(groupIds, cg.getNormalization());
            addIfNotBlank(groupIds, cg.getAggregation());
            addIfNotBlank(groupIds, cg.getAlerts());
            addIfNotBlank(groupIds, cg.getNotifications());
        } else {
            groupIds.add("kestrel-md-normalization");
            groupIds.add("kestrel-md-aggregation");
            groupIds.add("kestrel-alert-evaluator");
            groupIds.add("kestrel-notification-dispatcher");
        }
        try {
            Collection<ConsumerGroupListing> listings = client.listConsumerGroups()
                    .all()
                    .get(ADMIN_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            for (ConsumerGroupListing listing : listings) {
                if (listing.groupId() != null && listing.groupId().startsWith("kestrel-")) {
                    groupIds.add(listing.groupId());
                }
            }
        } catch (Exception ex) {
            log.debug("Failed to list Kafka consumer groups; falling back to configured groups: {}", ex.getMessage());
        }
        return groupIds;
    }

    public static GroupLag computeGroupLagFromOffsets(
            String groupId,
            String state,
            Map<TopicPartition, Long> committedOffsets,
            Map<TopicPartition, Long> endOffsets) {
        List<PartitionLag> partitions = new ArrayList<>();
        long totalLag = 0L;
        long maxPartitionLag = 0L;
        String hotTopic = null;
        Integer hotPartition = null;

        List<TopicPartition> sortedTps = new ArrayList<>(committedOffsets.keySet());
        sortedTps.sort(Comparator.comparing(TopicPartition::topic).thenComparingInt(TopicPartition::partition));

        for (TopicPartition tp : sortedTps) {
            long current = Math.max(0L, committedOffsets.getOrDefault(tp, 0L));
            long end = Math.max(current, endOffsets.getOrDefault(tp, current));
            long lag = Math.max(0L, end - current);
            totalLag += lag;
            if (lag > maxPartitionLag || (lag == maxPartitionLag && hotPartition == null && lag > 0)) {
                maxPartitionLag = lag;
                hotTopic = tp.topic();
                hotPartition = tp.partition();
            }
            partitions.add(new PartitionLag(tp.topic(), tp.partition(), current, end, lag));
        }

        double hotSharePct = totalLag > 0 ? Math.round((maxPartitionLag * 1000.0) / totalLag) / 10.0 : 0.0;
        return new GroupLag(
                groupId,
                state != null ? state : "UNKNOWN",
                totalLag,
                maxPartitionLag,
                hotTopic,
                hotPartition,
                hotSharePct,
                List.copyOf(partitions)
        );
    }

    private double computeContainerMaxLagFallback() {
        KafkaListenerEndpointRegistry registry = registryProvider != null ? registryProvider.getIfAvailable() : null;
        if (registry == null) {
            return 0.0;
        }
        double maxLag = 0.0;
        for (MessageListenerContainer container : registry.getListenerContainers()) {
            Map<String, Map<MetricName, ? extends Metric>> containerMetrics = container.metrics();
            if (containerMetrics == null) {
                continue;
            }
            for (Map<MetricName, ? extends Metric> clientMetrics : containerMetrics.values()) {
                for (Map.Entry<MetricName, ? extends Metric> entry : clientMetrics.entrySet()) {
                    if ("records-lag-max".equals(entry.getKey().name())) {
                        Object val = entry.getValue().metricValue();
                        if (val instanceof Number n && Double.isFinite(n.doubleValue())) {
                            maxLag = Math.max(maxLag, n.doubleValue());
                        }
                    }
                }
            }
        }
        return maxLag;
    }

    private static void addIfNotBlank(Set<String> target, String value) {
        if (value != null && !value.isBlank()) {
            target.add(value);
        }
    }
}
