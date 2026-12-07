package com.kestrel.screener.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.marketdata.application.InstrumentSnapshot;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.screener.domain.ScreenerPresetEntity;
import com.kestrel.screener.domain.ScreenerPresetRepository;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
public class ScreenerService {

    private final ScreenerPresetRepository presetRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final Timer screenerRunTimer;

    public ScreenerService(
            ScreenerPresetRepository presetRepository,
            MarketDataQueryService marketDataQueryService,
            CurrentUser currentUser,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.presetRepository = presetRepository;
        this.marketDataQueryService = marketDataQueryService;
        this.currentUser = currentUser;
        this.properties = properties;
        this.screenerRunTimer = Timer.builder("kestrel.screener.run.duration")
                .description("Execution latency of POST /api/v1/screener/run")
                .register(meterRegistry);
        Gauge.builder("kestrel.screener.cache.hit.ratio",
                        marketDataQueryService, MarketDataQueryService::getStatsCacheHitRatio)
                .description("Indicator/stats cache hit ratio backing market screener runs")
                .register(meterRegistry);
    }

    public record RunScreenerCommand(
            String category,
            String minChangePct,
            String maxChangePct,
            String minRsi,
            String maxRsi,
            String maFilter,
            String minPrice,
            String maxPrice,
            String sortBy,
            String sortDir,
            int page,
            int size
    ) {
    }

    public record SavePresetCommand(
            String name,
            String category,
            String minChangePct,
            String maxChangePct,
            String minRsi,
            String maxRsi,
            String maFilter,
            String minPrice,
            String maxPrice
    ) {
    }

    @Transactional(readOnly = true)
    public ScreenerRunResultView run(RunScreenerCommand cmd) {
        Timer.Sample sample = Timer.start();
        try {
            ScreenerFilter filter = ScreenerFilter.parse(
                    cmd.category(),
                    cmd.minChangePct(),
                    cmd.maxChangePct(),
                    cmd.minRsi(),
                    cmd.maxRsi(),
                    cmd.maFilter(),
                    cmd.minPrice(),
                    cmd.maxPrice()
            );

            Comparator<InstrumentSnapshot> comparator = buildComparator(cmd.sortBy(), cmd.sortDir());

            // Reuse MarketDataQueryService's TTL-cached stats + live Redis quotes (no duplicate indicator logic)
            List<InstrumentSnapshot> all = marketDataQueryService.listInstrumentSnapshots(filter.category());
            List<InstrumentSnapshot> matched = new ArrayList<>();
            for (InstrumentSnapshot inst : all) {
                if (filter.matches(inst)) {
                    matched.add(inst);
                }
            }
            matched.sort(comparator);

            int safePage = Math.max(0, cmd.page());
            int maxSize = Math.max(1, properties.getScreener().getMaxPageSize());
            int safeSize = Math.min(Math.max(1, cmd.size()), maxSize);
            int total = matched.size();
            int totalPages = total == 0 ? 0 : (int) Math.ceil((double) total / safeSize);
            int fromIndex = safePage * safeSize;
            List<InstrumentSnapshot> pageItems = fromIndex >= total
                    ? List.of()
                    : matched.subList(fromIndex, Math.min(fromIndex + safeSize, total));

            return new ScreenerRunResultView(pageItems, safePage, safeSize, total, totalPages);
        } finally {
            sample.stop(screenerRunTimer);
        }
    }

    @Transactional(readOnly = true)
    public ScreenerPresetPageView listPresets(int page, int size) {
        UUID userId = currentUser.id();
        int safePage = Math.max(0, page);
        int maxSize = Math.max(1, properties.getScreener().getMaxPageSize());
        int safeSize = Math.min(Math.max(1, size), maxSize);

        Page<ScreenerPresetEntity> result = presetRepository.findByUserIdOrderByCreatedAtDesc(
                userId, PageRequest.of(safePage, safeSize));

        return new ScreenerPresetPageView(
                result.getContent().stream().map(this::toView).toList(),
                result.getNumber(),
                result.getSize(),
                result.getTotalElements(),
                result.getTotalPages()
        );
    }

    @Transactional
    public ScreenerPresetView createPreset(SavePresetCommand cmd) {
        UUID userId = currentUser.id();
        String name = sanitizePresetName(cmd.name());

        int maxPresets = Math.max(1, properties.getScreener().getMaxPresetsPerUser());
        if (presetRepository.countByUserId(userId) >= maxPresets) {
            throw KestrelException.badRequest(
                    "PRESET_LIMIT_EXCEEDED",
                    "Maximum of " + maxPresets + " screener presets per user reached");
        }
        if (presetRepository.existsByUserIdAndNameIgnoreCase(userId, name)) {
            throw KestrelException.conflict(
                    "PRESET_NAME_EXISTS",
                    "A screener preset named '" + name + "' already exists");
        }

        ScreenerFilter filter = ScreenerFilter.parse(
                cmd.category(), cmd.minChangePct(), cmd.maxChangePct(),
                cmd.minRsi(), cmd.maxRsi(), cmd.maFilter(),
                cmd.minPrice(), cmd.maxPrice());

        ScreenerPresetEntity saved = presetRepository.saveAndFlush(ScreenerPresetEntity.builder()
                .userId(userId)
                .name(name)
                .filters(filter.toFilterMap())
                .build());
        return toView(saved);
    }

    @Transactional
    public ScreenerPresetView updatePreset(UUID presetId, SavePresetCommand cmd) {
        UUID userId = currentUser.id();
        ScreenerPresetEntity entity = requireOwnedPreset(presetId, userId);

        if (cmd.name() != null) {
            String name = sanitizePresetName(cmd.name());
            if (!entity.getName().equalsIgnoreCase(name)
                    && presetRepository.existsByUserIdAndNameIgnoreCase(userId, name)) {
                throw KestrelException.conflict(
                        "PRESET_NAME_EXISTS",
                        "A screener preset named '" + name + "' already exists");
            }
            entity.setName(name);
        }

        Map<String, Object> existing = entity.getFilters() == null ? Map.of() : entity.getFilters();
        ScreenerFilter updatedFilter = ScreenerFilter.parse(
                cmd.category() != null ? cmd.category() : str(existing, "category", "All"),
                cmd.minChangePct() != null ? cmd.minChangePct() : str(existing, "minChangePct", ""),
                cmd.maxChangePct() != null ? cmd.maxChangePct() : str(existing, "maxChangePct", ""),
                cmd.minRsi() != null ? cmd.minRsi() : str(existing, "minRsi", ""),
                cmd.maxRsi() != null ? cmd.maxRsi() : str(existing, "maxRsi", ""),
                cmd.maFilter() != null ? cmd.maFilter() : str(existing, "maFilter", "All"),
                cmd.minPrice() != null ? cmd.minPrice() : str(existing, "minPrice", ""),
                cmd.maxPrice() != null ? cmd.maxPrice() : str(existing, "maxPrice", "")
        );
        entity.setFilters(updatedFilter.toFilterMap());

        return toView(presetRepository.saveAndFlush(entity));
    }

    @Transactional
    public void deletePreset(UUID presetId) {
        ScreenerPresetEntity entity = requireOwnedPreset(presetId, currentUser.id());
        presetRepository.delete(entity);
    }

    private ScreenerPresetEntity requireOwnedPreset(UUID presetId, UUID userId) {
        return presetRepository.findByIdAndUserId(presetId, userId)
                .orElseThrow(() -> KestrelException.notFound("PRESET_NOT_FOUND", "Screener preset not found"));
    }

    private String sanitizePresetName(String rawName) {
        if (rawName == null) {
            throw KestrelException.badRequest("INVALID_PRESET_NAME", "Preset name is required");
        }
        String cleaned = rawName.replaceAll("[\\p{Cntrl}]", "").trim();
        int maxLen = Math.max(1, properties.getScreener().getMaxPresetNameLength());
        if (cleaned.isEmpty() || cleaned.length() > maxLen) {
            throw KestrelException.badRequest(
                    "INVALID_PRESET_NAME", "Preset name must be between 1 and " + maxLen + " characters");
        }
        return cleaned;
    }

    private Comparator<InstrumentSnapshot> buildComparator(String rawSortBy, String rawSortDir) {
        String field = (rawSortBy == null || rawSortBy.isBlank()) ? "changePercent" : rawSortBy.trim();
        String dir = (rawSortDir == null || rawSortDir.isBlank()) ? "desc" : rawSortDir.trim().toLowerCase(Locale.ROOT);
        if (!"asc".equals(dir) && !"desc".equals(dir)) {
            throw KestrelException.badRequest("INVALID_SORT_DIR", "sortDir must be 'asc' or 'desc'");
        }

        Comparator<InstrumentSnapshot> base = switch (field) {
            case "changePercent" -> Comparator.comparingDouble(InstrumentSnapshot::changePercent);
            case "price" -> Comparator.comparingDouble(InstrumentSnapshot::price);
            case "rsi14" -> Comparator.comparingDouble(InstrumentSnapshot::rsi14);
            case "volume24h" -> Comparator.comparingDouble(InstrumentSnapshot::volume24h);
            default -> throw KestrelException.badRequest(
                    "INVALID_SORT_BY",
                    "sortBy must be one of changePercent, price, rsi14, volume24h");
        };

        Comparator<InstrumentSnapshot> ordered = "desc".equals(dir) ? base.reversed() : base;
        return ordered.thenComparing(InstrumentSnapshot::symbol);
    }

    private ScreenerPresetView toView(ScreenerPresetEntity entity) {
        Map<String, Object> f = entity.getFilters() == null ? Map.of() : entity.getFilters();
        return new ScreenerPresetView(
                entity.getId(),
                entity.getName(),
                str(f, "category", "All"),
                str(f, "minChangePct", ""),
                str(f, "maxChangePct", ""),
                str(f, "minRsi", ""),
                str(f, "maxRsi", ""),
                str(f, "maFilter", "All"),
                str(f, "minPrice", ""),
                str(f, "maxPrice", "")
        );
    }

    private static String str(Map<String, Object> map, String key, String defaultVal) {
        Object v = map.get(key);
        return v == null ? defaultVal : String.valueOf(v);
    }
}
