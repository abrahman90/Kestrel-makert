package com.kestrel.layout.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.layout.domain.ChartLayoutEntity;
import com.kestrel.layout.domain.ChartLayoutRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class ChartLayoutService {

    private static final int MAX_NAME_LENGTH = 80;

    private final ChartLayoutRepository layoutRepository;
    private final LayoutAccessService layoutAccessService;
    private final LayoutDataValidator layoutDataValidator;
    private final DrawingService drawingService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final Counter layoutsSavedCounter;
    private final Counter layoutConflictsCounter;

    public ChartLayoutService(
            ChartLayoutRepository layoutRepository,
            LayoutAccessService layoutAccessService,
            LayoutDataValidator layoutDataValidator,
            DrawingService drawingService,
            CurrentUser currentUser,
            KestrelProperties properties,
            MeterRegistry meterRegistry) {
        this.layoutRepository = layoutRepository;
        this.layoutAccessService = layoutAccessService;
        this.layoutDataValidator = layoutDataValidator;
        this.drawingService = drawingService;
        this.currentUser = currentUser;
        this.properties = properties;
        this.layoutsSavedCounter = Counter.builder("kestrel.layouts.saved")
                .description("Number of chart layouts created or updated")
                .register(meterRegistry);
        this.layoutConflictsCounter = Counter.builder("kestrel.layouts.conflicts")
                .description("Number of chart layout optimistic lock 409 conflicts")
                .register(meterRegistry);
    }

    @Transactional
    public List<ChartLayoutSummaryView> listLayouts() {
        UUID userId = currentUser.id();
        ChartLayoutEntity defaultLayout = layoutAccessService.ensureDefaultLayout(userId);
        drawingService.attachUnassignedDrawingsToLayout(userId, defaultLayout.getId());

        UUID lastOpenedId = layoutAccessService.getLastOpenedLayoutId(userId);
        List<ChartLayoutEntity> layouts = layoutRepository.findByUserIdOrderByUpdatedAtDesc(userId);
        return layouts.stream()
                .map(l -> new ChartLayoutSummaryView(
                        l.getId(),
                        l.getName(),
                        l.getUpdatedAt(),
                        layoutDataValidator.countPairs(l.getData()),
                        lastOpenedId != null && lastOpenedId.equals(l.getId()),
                        l.getVersion() == null ? 0L : l.getVersion(),
                        l.isAutoSave()
                ))
                .toList();
    }

    @Transactional(readOnly = true)
    public ChartLayoutView getLayout(UUID layoutId) {
        UUID userId = currentUser.id();
        ChartLayoutEntity entity = layoutAccessService.requireOwnedLayout(userId, layoutId);
        return toView(entity);
    }

    @Transactional
    public ChartLayoutView createLayout(String rawName, Map<String, Object> rawData, Boolean autoSave) {
        UUID userId = currentUser.id();
        String name = normalizeAndValidateName(rawName);
        enforceLayoutLimit(userId);
        if (layoutRepository.existsByUserIdAndNameIgnoreCase(userId, name)) {
            throw KestrelException.conflict("LAYOUT_NAME_EXISTS", "A layout named '" + name + "' already exists");
        }
        Map<String, Object> validatedData = layoutDataValidator.validateAndNormalize(rawData);

        ChartLayoutEntity saved = layoutRepository.saveAndFlush(ChartLayoutEntity.builder()
                .userId(userId)
                .name(name)
                .data(validatedData)
                .autoSave(autoSave == null || autoSave)
                .build());
        layoutsSavedCounter.increment();
        return toView(saved);
    }

    @Transactional
    public ChartLayoutView updateLayout(
            UUID layoutId,
            String rawName,
            Map<String, Object> rawData,
            Boolean autoSave,
            Long expectedVersion) {
        UUID userId = currentUser.id();
        ChartLayoutEntity entity = layoutAccessService.requireOwnedLayout(userId, layoutId);

        if (expectedVersion == null) {
            throw KestrelException.badRequest(
                    "LAYOUT_VERSION_REQUIRED",
                    "Current layout version is required via If-Match header or request body version field"
            );
        }

        long serverVersion = entity.getVersion() == null ? 0L : entity.getVersion();
        if (expectedVersion != serverVersion) {
            layoutConflictsCounter.increment();
            throw KestrelException.versionConflict(
                    "LAYOUT_VERSION_CONFLICT",
                    "Layout version mismatch (expected " + expectedVersion + ", current " + serverVersion + ")",
                    serverVersion
            );
        }

        if (rawName != null) {
            String name = normalizeAndValidateName(rawName);
            if (layoutRepository.existsByUserIdAndNameIgnoreCaseAndIdNot(userId, name, layoutId)) {
                throw KestrelException.conflict("LAYOUT_NAME_EXISTS", "A layout named '" + name + "' already exists");
            }
            entity.setName(name);
        }
        if (rawData != null) {
            entity.setData(layoutDataValidator.validateAndNormalize(rawData));
        }
        if (autoSave != null) {
            entity.setAutoSave(autoSave);
        }

        ChartLayoutEntity saved = layoutRepository.saveAndFlush(entity);
        layoutsSavedCounter.increment();
        return toView(saved);
    }

    @Transactional
    public ChartLayoutView copyLayout(UUID sourceLayoutId, String optionalName) {
        UUID userId = currentUser.id();
        ChartLayoutEntity source = layoutAccessService.requireOwnedLayout(userId, sourceLayoutId);
        enforceLayoutLimit(userId);

        String targetName = resolveCopyName(userId, source.getName(), optionalName);
        Map<String, Object> copiedData = deepCopyMap(source.getData());

        ChartLayoutEntity saved = layoutRepository.saveAndFlush(ChartLayoutEntity.builder()
                .userId(userId)
                .name(targetName)
                .data(copiedData)
                .autoSave(source.isAutoSave())
                .build());

        drawingService.copyDrawingsToLayout(source.getId(), userId, saved.getId());
        layoutsSavedCounter.increment();
        return toView(saved);
    }

    @Transactional
    public void deleteLayout(UUID layoutId) {
        UUID userId = currentUser.id();
        ChartLayoutEntity entity = layoutAccessService.requireOwnedLayout(userId, layoutId);
        layoutRepository.delete(entity);
        layoutRepository.flush();
    }

    @Transactional
    public UUID getLastOpenedLayoutId() {
        UUID userId = currentUser.id();
        UUID lastOpened = layoutAccessService.getLastOpenedLayoutId(userId);
        if (lastOpened != null) {
            return lastOpened;
        }
        ChartLayoutEntity defaultLayout = layoutAccessService.ensureDefaultLayout(userId);
        return defaultLayout.getId();
    }

    @Transactional
    public UUID setLastOpenedLayoutId(UUID layoutId) {
        UUID userId = currentUser.id();
        return layoutAccessService.setLastOpenedLayout(userId, layoutId);
    }

    void enforceLayoutLimit(UUID userId) {
        int maxLayouts = Math.max(1, properties.getLayouts().getMaxPerUser());
        long count = layoutRepository.countByUserId(userId);
        if (count >= maxLayouts) {
            throw KestrelException.badRequest(
                    "LAYOUT_LIMIT_EXCEEDED",
                    "Maximum of " + maxLayouts + " layouts per user reached"
            );
        }
    }

    String resolveCopyName(UUID userId, String sourceName, String optionalName) {
        if (optionalName != null && !optionalName.isBlank()) {
            String trimmed = normalizeAndValidateName(optionalName);
            if (layoutRepository.existsByUserIdAndNameIgnoreCase(userId, trimmed)) {
                throw KestrelException.conflict("LAYOUT_NAME_EXISTS", "A layout named '" + trimmed + "' already exists");
            }
            return trimmed;
        }
        String suffix = " (copy)";
        String base = sourceName == null ? "Layout" : sourceName.trim();
        String candidate = truncateWithSuffix(base, suffix);
        if (!layoutRepository.existsByUserIdAndNameIgnoreCase(userId, candidate)) {
            return candidate;
        }
        for (int n = 2; n <= 1000; n++) {
            String numbered = truncateWithSuffix(base, " (copy " + n + ")");
            if (!layoutRepository.existsByUserIdAndNameIgnoreCase(userId, numbered)) {
                return numbered;
            }
        }
        return truncateWithSuffix(base, " " + UUID.randomUUID().toString().substring(0, 8));
    }

    String normalizeAndValidateName(String rawName) {
        if (rawName == null) {
            throw KestrelException.badRequest("INVALID_LAYOUT_NAME", "Layout name is required");
        }
        String trimmed = rawName.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_NAME_LENGTH) {
            throw KestrelException.badRequest(
                    "INVALID_LAYOUT_NAME",
                    "Layout name must be between 1 and " + MAX_NAME_LENGTH + " characters"
            );
        }
        for (int i = 0; i < trimmed.length(); i++) {
            if (Character.isISOControl(trimmed.charAt(i))) {
                throw KestrelException.badRequest("INVALID_LAYOUT_NAME", "Layout name must not contain control characters");
            }
        }
        return trimmed;
    }

    private static String truncateWithSuffix(String base, String suffix) {
        int maxBase = Math.max(1, MAX_NAME_LENGTH - suffix.length());
        String cut = base.length() > maxBase ? base.substring(0, maxBase).trim() : base;
        return cut + suffix;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> deepCopyMap(Map<String, Object> input) {
        if (input == null) {
            return new LinkedHashMap<>();
        }
        Map<String, Object> copy = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            copy.put(entry.getKey(), deepCopyValue(entry.getValue()));
        }
        return copy;
    }

    @SuppressWarnings("unchecked")
    private static Object deepCopyValue(Object val) {
        if (val instanceof Map<?, ?> map) {
            return deepCopyMap((Map<String, Object>) map);
        }
        if (val instanceof List<?> list) {
            return list.stream().map(ChartLayoutService::deepCopyValue).toList();
        }
        return val;
    }

    ChartLayoutView toView(ChartLayoutEntity entity) {
        return new ChartLayoutView(
                entity.getId(),
                entity.getName(),
                entity.getData() == null ? Map.of() : entity.getData(),
                entity.getVersion() == null ? 0L : entity.getVersion(),
                entity.isAutoSave(),
                entity.getCreatedAt(),
                entity.getUpdatedAt()
        );
    }
}
