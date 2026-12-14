package com.kestrel.marketdata.application;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.collector.DeepHistoryBackfillService;
import com.kestrel.marketdata.collector.HistoricalCandleBackfillService;
import com.kestrel.marketdata.collector.MarketDataCollector;
import com.kestrel.marketdata.collector.MarketDataProvider;
import com.kestrel.marketdata.collector.TwelveDataSymbolRegistry;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.marketdata.kafka.KafkaConsumerLagMetrics;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Cross-module administrative facade for symbol lifecycle management and cheap O(1)
 * operational stats. Designed so both manual admin CRUD and Step 11 automatic symbol
 * discovery share the same validation and idempotent backfill path.
 */
@Service
@RequiredArgsConstructor
public class MarketDataAdminService {

    private static final Pattern SYMBOL_PATTERN = Pattern.compile("^[A-Z0-9][A-Z0-9/_.-]{0,31}$");

    private final SymbolRepository symbolRepository;
    private final HistoricalCandleBackfillService backfillService;
    private final MarketDataProvider marketDataProvider;
    private final MarketDataCollector marketDataCollector;
    private final MarketDataQueryService marketDataQueryService;
    private final CandleBatchWriter candleBatchWriter;
    private final ObjectProvider<KafkaConsumerLagMetrics> kafkaLagMetricsProvider;
    private final ObjectProvider<TwelveDataSymbolRegistry> symbolRegistryProvider;
    private final ObjectProvider<DeepHistoryBackfillService> deepBackfillServiceProvider;

    public record CandleHistorySeriesView(
            String symbol,
            String timeframe,
            long storedBars,
            int targetBars,
            int providerDepthBars,
            String provider,
            String status,
            Instant oldestOpenTime,
            Instant newestOpenTime,
            String lastError,
            Instant updatedAt
    ) {
    }

    public record AdminSymbolPageView(
            List<SymbolRef> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {
    }

    public record CreateSymbolCommand(
            String symbol,
            String name,
            String exchange,
            AssetClass assetClass,
            String sector,
            Integer priceScale
    ) {
    }

    public record UpdateSymbolCommand(
            String name,
            String exchange,
            AssetClass assetClass,
            String sector,
            Integer priceScale,
            Boolean active
    ) {
    }

    public record AdminSymbolUpdateResult(
            SymbolRef symbol,
            boolean wasDeactivated
    ) {
    }

    public record KafkaPartitionLagView(
            String topic,
            int partition,
            long currentOffset,
            long endOffset,
            long lag
    ) {
    }

    public record KafkaGroupLagView(
            String groupId,
            String state,
            long totalLag,
            long maxPartitionLag,
            String hotTopic,
            Integer hotPartition,
            double hotPartitionSharePct,
            List<KafkaPartitionLagView> partitions
    ) {
    }

    public record MarketDataOperationalStats(
            long totalSymbols,
            long activeSymbols,
            Map<String, Long> approxCandlesByTimeframe,
            Map<String, Instant> lastTickTimeByProvider,
            Double kafkaConsumerLag,
            List<KafkaGroupLagView> kafkaLagByGroup
    ) {
        public MarketDataOperationalStats(
                long totalSymbols,
                long activeSymbols,
                Map<String, Long> approxCandlesByTimeframe,
                Map<String, Instant> lastTickTimeByProvider,
                Double kafkaConsumerLag
        ) {
            this(totalSymbols, activeSymbols, approxCandlesByTimeframe, lastTickTimeByProvider, kafkaConsumerLag, List.of());
        }
    }

    @Transactional(readOnly = true)
    public AdminSymbolPageView listSymbols(int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(Math.max(1, size), 100);
        Page<SymbolEntity> result = symbolRepository.findAll(
                PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.ASC, "id")));
        return new AdminSymbolPageView(
                result.getContent().stream().map(MarketDataAdminService::toRef).toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional
    public SymbolRef createSymbol(CreateSymbolCommand cmd) {
        String normalizedSymbol = validateSymbolCode(cmd.symbol());
        if (symbolRepository.existsBySymbol(normalizedSymbol)) {
            throw KestrelException.conflict("SYMBOL_ALREADY_EXISTS", "Symbol already exists: " + normalizedSymbol);
        }

        String name = requireCleanText(cmd.name(), 150, "INVALID_SYMBOL_NAME", "name");
        String exchange = requireCleanText(cmd.exchange(), 80, "INVALID_EXCHANGE", "exchange");
        String sector = requireCleanText(
                cmd.sector() == null || cmd.sector().isBlank() ? "General" : cmd.sector(),
                100, "INVALID_SECTOR", "sector");
        if (cmd.assetClass() == null) {
            throw KestrelException.badRequest("INVALID_ASSET_CLASS", "assetClass is required");
        }
        int priceScale = cmd.priceScale() == null ? 2 : cmd.priceScale();
        if (priceScale < 0 || priceScale > 8) {
            throw KestrelException.badRequest("INVALID_PRICE_SCALE", "priceScale must be between 0 and 8");
        }

        SymbolEntity saved = symbolRepository.saveAndFlush(SymbolEntity.builder()
                .symbol(normalizedSymbol)
                .name(name)
                .exchange(exchange)
                .assetClass(cmd.assetClass())
                .sector(sector)
                .priceScale(priceScale)
                .active(true)
                .build());

        // Trigger idempotent backfill and notify active provider so streaming starts cleanly
        backfillService.backfillSymbolIfMissing(saved);
        marketDataProvider.addSymbol(saved);
        marketDataQueryService.evictStatsCache();
        return toRef(saved);
    }

    @Transactional
    public AdminSymbolUpdateResult updateSymbol(Long symbolId, UpdateSymbolCommand cmd) {
        SymbolEntity entity = symbolRepository.findById(symbolId)
                .orElseThrow(() -> KestrelException.notFound("SYMBOL_NOT_FOUND", "Symbol not found"));

        boolean previouslyActive = entity.isActive();

        if (cmd.name() != null) {
            entity.setName(requireCleanText(cmd.name(), 150, "INVALID_SYMBOL_NAME", "name"));
        }
        if (cmd.exchange() != null) {
            entity.setExchange(requireCleanText(cmd.exchange(), 80, "INVALID_EXCHANGE", "exchange"));
        }
        if (cmd.assetClass() != null) {
            entity.setAssetClass(cmd.assetClass());
        }
        if (cmd.sector() != null) {
            entity.setSector(requireCleanText(cmd.sector(), 100, "INVALID_SECTOR", "sector"));
        }
        if (cmd.priceScale() != null) {
            if (cmd.priceScale() < 0 || cmd.priceScale() > 8) {
                throw KestrelException.badRequest("INVALID_PRICE_SCALE", "priceScale must be between 0 and 8");
            }
            entity.setPriceScale(cmd.priceScale());
        }
        if (cmd.active() != null) {
            entity.setActive(cmd.active());
        }

        SymbolEntity saved = symbolRepository.saveAndFlush(entity);
        boolean wasDeactivated = previouslyActive && !saved.isActive();

        if (wasDeactivated) {
            marketDataProvider.removeSymbol(saved.getSymbol());
        } else if (!previouslyActive && saved.isActive()) {
            backfillService.backfillSymbolIfMissing(saved);
            marketDataProvider.addSymbol(saved);
        }
        marketDataQueryService.evictStatsCache();
        return new AdminSymbolUpdateResult(toRef(saved), wasDeactivated);
    }

    public record UnsupportedCacheClearResult(
            int clearedCount,
            int remainingUnsupportedCount
    ) {
    }

    public UnsupportedCacheClearResult clearUnsupportedSymbolCache(String optionalSymbol) {
        TwelveDataSymbolRegistry registry = symbolRegistryProvider.getIfAvailable();
        if (registry == null) {
            return new UnsupportedCacheClearResult(0, 0);
        }
        int cleared;
        if (optionalSymbol != null && !optionalSymbol.isBlank()) {
            cleared = registry.clearUnsupported(optionalSymbol) ? 1 : 0;
        } else {
            cleared = registry.clearAllUnsupported();
        }
        marketDataQueryService.evictStatsCache();
        return new UnsupportedCacheClearResult(cleared, registry.listUnsupported().size());
    }

    @Transactional(readOnly = true)
    public MarketDataOperationalStats getOperationalStats() {
        KafkaConsumerLagMetrics lagMetrics = kafkaLagMetricsProvider.getIfAvailable();
        Double kafkaLag = lagMetrics != null ? lagMetrics.computeMaxLag() : null;
        List<KafkaGroupLagView> groupLags = lagMetrics != null
                ? lagMetrics.collectGroupLags().stream()
                        .map(g -> new KafkaGroupLagView(
                                g.groupId(),
                                g.state(),
                                g.totalLag(),
                                g.maxPartitionLag(),
                                g.hotTopic(),
                                g.hotPartition(),
                                g.hotPartitionSharePct(),
                                g.partitions().stream()
                                        .map(p -> new KafkaPartitionLagView(
                                                p.topic(),
                                                p.partition(),
                                                p.currentOffset(),
                                                p.endOffset(),
                                                p.lag()))
                                        .toList()))
                        .toList()
                : List.of();
        return new MarketDataOperationalStats(
                symbolRepository.count(),
                symbolRepository.countByActiveTrue(),
                candleBatchWriter.getApproxCandleCountsByTimeframe(),
                marketDataCollector.getLastTickTimeByProvider(),
                kafkaLag,
                groupLags
        );
    }

    @Transactional(readOnly = true)
    public List<CandleHistorySeriesView> getCandleHistoryStatus(String symbolFilter, String timeframeFilter) {
        DeepHistoryBackfillService svc = deepBackfillServiceProvider != null
                ? deepBackfillServiceProvider.getIfAvailable()
                : null;
        if (svc == null) {
            return List.of();
        }
        String normSym = symbolFilter != null && !symbolFilter.isBlank()
                ? symbolFilter.trim().toUpperCase(Locale.ROOT)
                : null;
        String normTf = timeframeFilter != null && !timeframeFilter.isBlank()
                ? timeframeFilter.trim()
                : null;
        return svc.listAllHistoryStatus().stream()
                .filter(row -> normSym == null || row.symbol().equalsIgnoreCase(normSym))
                .filter(row -> normTf == null || (row.timeframe() != null && row.timeframe().getCode().equalsIgnoreCase(normTf)))
                .map(row -> {
                    String resolvedProvider = (row.provider() == null || row.provider().isBlank()
                            || "unknown".equalsIgnoreCase(row.provider()))
                            ? svc.resolveProviderForSymbol(row.symbol())
                            : row.provider();
                    String resolvedStatus = row.status();
                    if ("IDLE".equalsIgnoreCase(resolvedStatus)
                            && !svc.isProviderEnabledForDeepBackfill(resolvedProvider)) {
                        resolvedStatus = "OPT_IN_OFF";
                    }
                    return new CandleHistorySeriesView(
                            row.symbol(),
                            row.timeframe() != null ? row.timeframe().getCode() : "",
                            row.storedBars(),
                            row.targetBars(),
                            row.providerDepthBars(),
                            resolvedProvider,
                            resolvedStatus,
                            row.oldestOpenTime(),
                            row.newestOpenTime(),
                            row.lastError(),
                            row.updatedAt()
                    );
                })
                .toList();
    }

    private static String validateSymbolCode(String raw) {
        if (raw == null || raw.isBlank()) {
            throw KestrelException.badRequest("INVALID_SYMBOL", "symbol is required");
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        if (!SYMBOL_PATTERN.matcher(normalized).matches()) {
            throw KestrelException.badRequest(
                    "INVALID_SYMBOL",
                    "symbol must be 1..32 uppercase alphanumeric characters (may include /, _, -, .)");
        }
        return normalized;
    }

    private static String requireCleanText(String raw, int maxLen, String code, String fieldName) {
        if (raw == null) {
            throw KestrelException.badRequest(code, fieldName + " is required");
        }
        String cleaned = raw.replaceAll("[\\p{Cntrl}]", "").trim();
        if (cleaned.isEmpty() || cleaned.length() > maxLen) {
            throw KestrelException.badRequest(
                    code, fieldName + " must be between 1 and " + maxLen + " characters");
        }
        return cleaned;
    }

    private static SymbolRef toRef(SymbolEntity e) {
        return new SymbolRef(
                e.getId(),
                e.getSymbol(),
                e.getName(),
                e.getExchange(),
                e.getAssetClass(),
                e.getSector(),
                e.getPriceScale(),
                e.isActive()
        );
    }
}
