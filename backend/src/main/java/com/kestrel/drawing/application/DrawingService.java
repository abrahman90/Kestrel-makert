package com.kestrel.drawing.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.drawing.domain.DrawingEntity;
import com.kestrel.drawing.domain.DrawingPoint;
import com.kestrel.drawing.domain.DrawingRepository;
import com.kestrel.layout.application.LayoutAccessService;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class DrawingService {

    private static final String DEFAULT_COLOR = "#2962FF";
    private static final double DEFAULT_LINE_WIDTH = 1.5;
    private static final String DEFAULT_LINE_STYLE = "solid";
    private static final double DEFAULT_OPACITY = 1.0;
    private static final int MAX_FIB_LEVELS = 30;

    private final DrawingRepository drawingRepository;
    private final MarketDataQueryService marketDataQueryService;
    private final DrawingValidationService validationService;
    private final LayoutAccessService layoutAccessService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;

    public record CreateDrawingCommand(
            String symbol,
            String tool,
            String name,
            String groupName,
            List<DrawingPointDto> points,
            String color,
            String fillColor,
            Double fillOpacity,
            String textColor,
            Double lineWidth,
            String lineStyle,
            Double opacity,
            String fontFamily,
            Integer fontSize,
            String textAlign,
            String backgroundColor,
            String borderColor,
            Boolean extendLeft,
            Boolean extendRight,
            Boolean visible,
            List<String> visibleIntervals,
            Boolean locked,
            String text,
            String imageUrl,
            Boolean showLabels,
            List<FibLevelDto> fibLevels,
            List<List<String>> tableRows,
            PositionDataDto positionData,
            UUID layoutId
    ) {
    }

    public record UpdateDrawingCommand(
            String name,
            String groupName,
            List<DrawingPointDto> points,
            String color,
            String fillColor,
            Double fillOpacity,
            String textColor,
            Double lineWidth,
            String lineStyle,
            Double opacity,
            String fontFamily,
            Integer fontSize,
            String textAlign,
            String backgroundColor,
            String borderColor,
            Boolean extendLeft,
            Boolean extendRight,
            Boolean visible,
            List<String> visibleIntervals,
            Boolean locked,
            String text,
            String imageUrl,
            Boolean showLabels,
            List<FibLevelDto> fibLevels,
            List<List<String>> tableRows,
            PositionDataDto positionData,
            Long expectedVersion
    ) {
    }

    public record BulkUpdateItem(UUID id, UpdateDrawingCommand patch) {
    }

    public record BulkDrawingsCommand(
            List<CreateDrawingCommand> create,
            List<BulkUpdateItem> update,
            List<UUID> deleteIds,
            UUID layoutId
    ) {
    }

    public record BulkDrawingsResult(
            List<DrawingView> created,
            List<DrawingView> updated,
            List<UUID> deletedIds
    ) {
    }

    @Transactional
    public List<DrawingView> listBySymbol(String rawSymbol) {
        return listBySymbol(rawSymbol, null);
    }

    @Transactional
    public List<DrawingView> listBySymbol(String rawSymbol, UUID requestedLayoutId) {
        UUID userId = currentUser.id();
        SymbolRef sym = marketDataQueryService.requireSymbol(rawSymbol);
        UUID resolvedLayoutId = resolveAndMigrateLayoutId(userId, requestedLayoutId);
        List<DrawingEntity> entities = drawingRepository
                .findByUserIdAndLayoutIdAndSymbolIdOrderByCreatedAtAsc(userId, resolvedLayoutId, sym.id());
        return entities.stream()
                .map(e -> toView(e, sym.symbol()))
                .toList();
    }

    @Transactional
    public DrawingView create(CreateDrawingCommand cmd) {
        UUID userId = currentUser.id();
        SymbolRef sym = requireActiveSymbol(cmd.symbol());
        UUID resolvedLayoutId = resolveAndMigrateLayoutId(userId, cmd.layoutId());
        int maxPerSymbol = Math.max(1, properties.getDrawings().getMaxPerUserPerSymbol());
        long existingCount = drawingRepository.countByUserIdAndLayoutIdAndSymbolId(userId, resolvedLayoutId, sym.id());
        if (existingCount >= maxPerSymbol) {
            throw KestrelException.badRequest(
                    "DRAWING_LIMIT_EXCEEDED",
                    "Maximum of " + maxPerSymbol + " drawings per symbol reached for " + sym.symbol());
        }
        return persistNewDrawing(userId, resolvedLayoutId, sym, cmd);
    }

    @Transactional
    public DrawingView update(UUID drawingId, UpdateDrawingCommand cmd) {
        UUID userId = currentUser.id();
        DrawingEntity entity = requireOwnedDrawing(drawingId, userId);
        Map<Long, SymbolRef> refs = marketDataQueryService.findSymbolsByIds(List.of(entity.getSymbolId()));
        String symbolCode = refs.containsKey(entity.getSymbolId())
                ? refs.get(entity.getSymbolId()).symbol()
                : String.valueOf(entity.getSymbolId());
        return applyAndSaveUpdate(entity, symbolCode, cmd);
    }

    @Transactional
    public void delete(UUID drawingId) {
        UUID userId = currentUser.id();
        DrawingEntity entity = requireOwnedDrawing(drawingId, userId);
        drawingRepository.delete(entity);
    }

    /**
     * Atomically executes deletes, updates, and creates inside a single transaction.
     * Any validation error, unknown symbol, ownership 404, limit overflow, or optimistic-lock
     * conflict rolls back the entire batch.
     */
    @Transactional
    public BulkDrawingsResult bulk(BulkDrawingsCommand cmd) {
        UUID userId = currentUser.id();
        List<CreateDrawingCommand> creates = cmd.create() == null ? List.of() : cmd.create();
        List<BulkUpdateItem> updates = cmd.update() == null ? List.of() : cmd.update();
        List<UUID> deleteIds = cmd.deleteIds() == null ? List.of() : cmd.deleteIds();

        int totalOps = creates.size() + updates.size() + deleteIds.size();
        if (totalOps == 0) {
            throw KestrelException.badRequest("EMPTY_BULK_REQUEST", "Bulk request must include at least one operation");
        }
        int maxBulk = Math.max(1, properties.getDrawings().getMaxBulkItems());
        if (totalOps > maxBulk) {
            throw KestrelException.badRequest(
                    "BULK_LIMIT_EXCEEDED",
                    "Bulk request exceeds maximum of " + maxBulk + " operations (received " + totalOps + ")");
        }

        // 1. Deletes first so subsequent creates in the same batch see accurate remaining quota
        List<UUID> deleted = new ArrayList<>(deleteIds.size());
        for (UUID deleteId : deleteIds) {
            if (deleteId == null) {
                throw KestrelException.badRequest("INVALID_DRAWING_ID", "Delete ID must not be null");
            }
            DrawingEntity entity = requireOwnedDrawing(deleteId, userId);
            drawingRepository.delete(entity);
            deleted.add(deleteId);
        }
        if (!deleted.isEmpty()) {
            drawingRepository.flush();
        }

        // 2. Updates
        List<DrawingView> updatedViews = new ArrayList<>(updates.size());
        if (!updates.isEmpty()) {
            List<DrawingEntity> targetEntities = new ArrayList<>(updates.size());
            List<Long> symbolIds = new ArrayList<>(updates.size());
            for (BulkUpdateItem item : updates) {
                if (item == null || item.id() == null || item.patch() == null) {
                    throw KestrelException.badRequest("INVALID_BULK_UPDATE", "Each bulk update requires id and patch");
                }
                DrawingEntity entity = requireOwnedDrawing(item.id(), userId);
                targetEntities.add(entity);
                symbolIds.add(entity.getSymbolId());
            }
            Map<Long, SymbolRef> symbolRefs = marketDataQueryService.findSymbolsByIds(symbolIds);
            for (int i = 0; i < updates.size(); i++) {
                DrawingEntity entity = targetEntities.get(i);
                SymbolRef ref = symbolRefs.get(entity.getSymbolId());
                String symbolCode = ref != null ? ref.symbol() : String.valueOf(entity.getSymbolId());
                updatedViews.add(applyAndSaveUpdate(entity, symbolCode, updates.get(i).patch()));
            }
        }

        // 3. Creates (tracking per-(layout, symbol) counts across the batch)
        int maxPerSymbol = Math.max(1, properties.getDrawings().getMaxPerUserPerSymbol());
        Map<String, Long> symbolCounts = new HashMap<>();
        List<DrawingView> createdViews = new ArrayList<>(creates.size());
        UUID defaultBulkLayoutId = cmd.layoutId() != null
                ? resolveAndMigrateLayoutId(userId, cmd.layoutId())
                : null;
        for (CreateDrawingCommand createCmd : creates) {
            if (createCmd == null) {
                throw KestrelException.badRequest("INVALID_BULK_CREATE", "Create item must not be null");
            }
            SymbolRef sym = requireActiveSymbol(createCmd.symbol());
            UUID targetLayoutId = createCmd.layoutId() != null
                    ? resolveAndMigrateLayoutId(userId, createCmd.layoutId())
                    : (defaultBulkLayoutId != null
                        ? defaultBulkLayoutId
                        : resolveAndMigrateLayoutId(userId, null));
            String countKey = targetLayoutId + ":" + sym.id();
            long currentCount = symbolCounts.computeIfAbsent(
                    countKey, k -> drawingRepository.countByUserIdAndLayoutIdAndSymbolId(userId, targetLayoutId, sym.id()));
            if (currentCount >= maxPerSymbol) {
                throw KestrelException.badRequest(
                        "DRAWING_LIMIT_EXCEEDED",
                        "Maximum of " + maxPerSymbol + " drawings per symbol reached for " + sym.symbol());
            }
            DrawingView view = persistNewDrawing(userId, targetLayoutId, sym, createCmd);
            symbolCounts.put(countKey, currentCount + 1);
            createdViews.add(view);
        }

        return new BulkDrawingsResult(createdViews, updatedViews, deleted);
    }

    /**
     * Idempotently attaches legacy drawings (layout_id IS NULL) to the user's default layout.
     */
    @Transactional
    public int attachUnassignedDrawingsToLayout(UUID userId, UUID defaultLayoutId) {
        if (layoutAccessService.isDrawingsMigrated(userId)) {
            return 0;
        }
        int attached = drawingRepository.attachUnassignedToLayout(userId, defaultLayoutId);
        layoutAccessService.markDrawingsMigrated(userId);
        return attached;
    }

    /**
     * Lists all drawings belonging to a layout (used by share snapshots and layout copy).
     */
    @Transactional(readOnly = true)
    public List<DrawingView> listDrawingsForLayout(UUID layoutId) {
        List<DrawingEntity> entities = drawingRepository.findByLayoutIdOrderByCreatedAtAsc(layoutId);
        if (entities.isEmpty()) {
            return List.of();
        }
        List<Long> symbolIds = entities.stream().map(DrawingEntity::getSymbolId).distinct().toList();
        Map<Long, SymbolRef> refs = marketDataQueryService.findSymbolsByIds(symbolIds);
        return entities.stream()
                .map(e -> {
                    SymbolRef ref = refs.get(e.getSymbolId());
                    String symbolCode = ref != null ? ref.symbol() : String.valueOf(e.getSymbolId());
                    return toView(e, symbolCode);
                })
                .toList();
    }

    /**
     * Copies all drawings from a source layout to a target layout with newly generated IDs.
     */
    @Transactional
    public void copyDrawingsToLayout(UUID sourceLayoutId, UUID targetUserId, UUID targetLayoutId) {
        List<DrawingEntity> sources = drawingRepository.findByLayoutIdOrderByCreatedAtAsc(sourceLayoutId);
        if (sources.isEmpty()) {
            return;
        }
        List<DrawingEntity> copies = new ArrayList<>(sources.size());
        for (DrawingEntity src : sources) {
            copies.add(DrawingEntity.builder()
                    .userId(targetUserId)
                    .layoutId(targetLayoutId)
                    .symbolId(src.getSymbolId())
                    .toolType(src.getToolType())
                    .category(src.getCategory())
                    .name(src.getName())
                    .groupName(src.getGroupName())
                    .visible(src.isVisible())
                    .visibleIntervals(src.getVisibleIntervals() == null ? null : new ArrayList<>(src.getVisibleIntervals()))
                    .points(src.getPoints() == null ? new ArrayList<>() : new ArrayList<>(src.getPoints()))
                    .style(src.getStyle() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(src.getStyle()))
                    .properties(src.getProperties() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(src.getProperties()))
                    .locked(src.isLocked())
                    .build());
        }
        drawingRepository.saveAllAndFlush(copies);
    }

    /**
     * Imports frozen snapshot drawings into a newly created target layout for save-copy.
     */
    @Transactional
    public void importSnapshotDrawingsToLayout(
            List<DrawingView> snapshotDrawings,
            UUID targetUserId,
            UUID targetLayoutId) {
        if (snapshotDrawings == null || snapshotDrawings.isEmpty()) {
            return;
        }
        List<String> symbols = snapshotDrawings.stream()
                .map(DrawingView::symbol)
                .filter(s -> s != null && !s.isBlank())
                .distinct()
                .toList();
        Map<String, SymbolRef> symbolMap = marketDataQueryService.findActiveSymbolsByCodes(symbols);
        for (DrawingView src : snapshotDrawings) {
            if (src == null || src.symbol() == null) {
                continue;
            }
            SymbolRef sym = symbolMap.get(src.symbol().trim().toUpperCase(Locale.ROOT));
            if (sym == null) {
                continue;
            }
            CreateDrawingCommand cmd = new CreateDrawingCommand(
                    sym.symbol(),
                    src.tool(),
                    src.name(),
                    src.groupName(),
                    src.points(),
                    src.color(),
                    src.fillColor(),
                    src.fillOpacity(),
                    src.textColor(),
                    src.lineWidth(),
                    src.lineStyle(),
                    src.opacity(),
                    src.fontFamily(),
                    src.fontSize(),
                    src.textAlign(),
                    src.backgroundColor(),
                    src.borderColor(),
                    src.extendLeft(),
                    src.extendRight(),
                    src.visible(),
                    src.visibleIntervals(),
                    src.locked(),
                    src.text(),
                    null,
                    src.showLabels(),
                    src.fibLevels(),
                    src.tableRows(),
                    src.positionData(),
                    targetLayoutId
            );
            persistNewDrawing(targetUserId, targetLayoutId, sym, cmd);
        }
    }

    private UUID resolveAndMigrateLayoutId(UUID userId, UUID requestedLayoutId) {
        if (!layoutAccessService.isDrawingsMigrated(userId)) {
            UUID defaultId = layoutAccessService.ensureDefaultLayoutId(userId);
            attachUnassignedDrawingsToLayout(userId, defaultId);
        }
        return layoutAccessService.resolveActiveLayoutId(userId, requestedLayoutId);
    }

    private DrawingView persistNewDrawing(UUID userId, UUID layoutId, SymbolRef sym, CreateDrawingCommand cmd) {
        DrawingToolCatalog.ToolSpec spec = validationService.validateTool(cmd.tool());
        List<DrawingPoint> points = validationService.validateAndConvertPoints(spec, cmd.points());

        String color = cmd.color() != null ? cmd.color().trim() : DEFAULT_COLOR;
        double lineWidth = cmd.lineWidth() != null ? cmd.lineWidth() : DEFAULT_LINE_WIDTH;
        String lineStyle = cmd.lineStyle() != null ? cmd.lineStyle().trim() : DEFAULT_LINE_STYLE;
        double opacity = cmd.opacity() != null ? cmd.opacity() : DEFAULT_OPACITY;

        validationService.validateStyleFields(
                color, lineWidth, lineStyle, opacity, cmd.fillOpacity(), cmd.fontSize(), cmd.textAlign());
        validateOptionalColor(cmd.fillColor(), "fillColor");
        validateOptionalColor(cmd.textColor(), "textColor");
        validateOptionalColor(cmd.backgroundColor(), "backgroundColor");
        validateOptionalColor(cmd.borderColor(), "borderColor");

        String name = validationService.sanitizeSingleLine(cmd.name(), 150, spec.id());
        String groupName = validationService.sanitizeSingleLine(cmd.groupName(), 100, "Default");
        List<String> visibleIntervals = validationService.validateVisibleIntervals(cmd.visibleIntervals());

        Map<String, Object> style = new LinkedHashMap<>();
        style.put("color", color);
        putIfNonNull(style, "fillColor", trimOrNull(cmd.fillColor()));
        putIfNonNull(style, "fillOpacity", cmd.fillOpacity());
        putIfNonNull(style, "textColor", trimOrNull(cmd.textColor()));
        style.put("lineWidth", lineWidth);
        style.put("lineStyle", lineStyle);
        style.put("opacity", opacity);
        putIfNonNull(style, "fontFamily", validationService.sanitizeSingleLine(cmd.fontFamily(), 64, null));
        putIfNonNull(style, "fontSize", cmd.fontSize());
        putIfNonNull(style, "textAlign", trimOrNull(cmd.textAlign()));
        putIfNonNull(style, "backgroundColor", trimOrNull(cmd.backgroundColor()));
        putIfNonNull(style, "borderColor", trimOrNull(cmd.borderColor()));
        putIfNonNull(style, "extendLeft", cmd.extendLeft());
        putIfNonNull(style, "extendRight", cmd.extendRight());

        Map<String, Object> props = new LinkedHashMap<>();
        String validatedText = validateTextOrImage(spec.id(), cmd.text(), cmd.imageUrl(), true);
        putIfNonNull(props, "text", validatedText);
        putIfNonNull(props, "showLabels", cmd.showLabels());
        if (cmd.fibLevels() != null) {
            props.put("fibLevels", serializeFibLevels(validateFibLevels(cmd.fibLevels())));
        }
        if (cmd.tableRows() != null) {
            props.put("tableRows", validationService.sanitizeTableRows(cmd.tableRows()));
        }
        if (cmd.positionData() != null) {
            props.put("positionData", serializePositionData(validatePositionData(cmd.positionData())));
        }

        DrawingEntity entity = DrawingEntity.builder()
                .userId(userId)
                .layoutId(layoutId)
                .symbolId(sym.id())
                .toolType(spec.id())
                .category(spec.category())
                .name(name)
                .groupName(groupName)
                .visible(cmd.visible() == null || cmd.visible())
                .visibleIntervals(visibleIntervals)
                .points(points)
                .style(style)
                .properties(props)
                .locked(Boolean.TRUE.equals(cmd.locked()))
                .build();

        validationService.validateJsonSize(toView(entity, sym.symbol()));
        DrawingEntity saved = drawingRepository.saveAndFlush(entity);
        return toView(saved, sym.symbol());
    }

    private DrawingView applyAndSaveUpdate(DrawingEntity entity, String symbolCode, UpdateDrawingCommand cmd) {
        if (cmd.expectedVersion() != null && !cmd.expectedVersion().equals(entity.getVersion())) {
            throw KestrelException.conflict(
                    "OPTIMISTIC_LOCK_CONFLICT",
                    "Drawing version mismatch (expected " + cmd.expectedVersion()
                            + ", current " + entity.getVersion() + "); reload and retry");
        }

        DrawingToolCatalog.ToolSpec spec = validationService.validateTool(entity.getToolType());

        if (cmd.name() != null) {
            entity.setName(validationService.sanitizeSingleLine(cmd.name(), 150, entity.getName()));
        }
        if (cmd.groupName() != null) {
            entity.setGroupName(validationService.sanitizeSingleLine(cmd.groupName(), 100, entity.getGroupName()));
        }
        if (cmd.points() != null) {
            entity.setPoints(validationService.validateAndConvertPoints(spec, cmd.points()));
        }
        if (cmd.visible() != null) {
            entity.setVisible(cmd.visible());
        }
        if (cmd.visibleIntervals() != null) {
            entity.setVisibleIntervals(validationService.validateVisibleIntervals(cmd.visibleIntervals()));
        }
        if (cmd.locked() != null) {
            entity.setLocked(cmd.locked());
        }

        validationService.validateStyleFields(
                cmd.color(), cmd.lineWidth(), cmd.lineStyle(), cmd.opacity(),
                cmd.fillOpacity(), cmd.fontSize(), cmd.textAlign());
        validateOptionalColor(cmd.fillColor(), "fillColor");
        validateOptionalColor(cmd.textColor(), "textColor");
        validateOptionalColor(cmd.backgroundColor(), "backgroundColor");
        validateOptionalColor(cmd.borderColor(), "borderColor");

        Map<String, Object> style = new LinkedHashMap<>(entity.getStyle() == null ? Map.of() : entity.getStyle());
        putIfNonNull(style, "color", trimOrNull(cmd.color()));
        putIfNonNull(style, "fillColor", trimOrNull(cmd.fillColor()));
        putIfNonNull(style, "fillOpacity", cmd.fillOpacity());
        putIfNonNull(style, "textColor", trimOrNull(cmd.textColor()));
        putIfNonNull(style, "lineWidth", cmd.lineWidth());
        putIfNonNull(style, "lineStyle", trimOrNull(cmd.lineStyle()));
        putIfNonNull(style, "opacity", cmd.opacity());
        if (cmd.fontFamily() != null) {
            putIfNonNull(style, "fontFamily", validationService.sanitizeSingleLine(cmd.fontFamily(), 64, null));
        }
        putIfNonNull(style, "fontSize", cmd.fontSize());
        putIfNonNull(style, "textAlign", trimOrNull(cmd.textAlign()));
        putIfNonNull(style, "backgroundColor", trimOrNull(cmd.backgroundColor()));
        putIfNonNull(style, "borderColor", trimOrNull(cmd.borderColor()));
        putIfNonNull(style, "extendLeft", cmd.extendLeft());
        putIfNonNull(style, "extendRight", cmd.extendRight());
        entity.setStyle(style);

        Map<String, Object> props = new LinkedHashMap<>(entity.getProperties() == null ? Map.of() : entity.getProperties());
        if (cmd.text() != null || cmd.imageUrl() != null) {
            String validatedText = validateTextOrImage(spec.id(), cmd.text(), cmd.imageUrl(), false);
            putIfNonNull(props, "text", validatedText);
        }
        putIfNonNull(props, "showLabels", cmd.showLabels());
        if (cmd.fibLevels() != null) {
            props.put("fibLevels", serializeFibLevels(validateFibLevels(cmd.fibLevels())));
        }
        if (cmd.tableRows() != null) {
            props.put("tableRows", validationService.sanitizeTableRows(cmd.tableRows()));
        }
        if (cmd.positionData() != null) {
            props.put("positionData", serializePositionData(validatePositionData(cmd.positionData())));
        }
        entity.setProperties(props);

        validationService.validateJsonSize(toView(entity, symbolCode));
        DrawingEntity saved = drawingRepository.saveAndFlush(entity);
        return toView(saved, symbolCode);
    }

    /**
     * Returns 404 (never 403) when a drawing does not exist or belongs to another user,
     * preventing ID probing.
     */
    private DrawingEntity requireOwnedDrawing(UUID drawingId, UUID userId) {
        return drawingRepository.findByIdAndUserId(drawingId, userId)
                .orElseThrow(() -> KestrelException.notFound("DRAWING_NOT_FOUND", "Drawing not found"));
    }

    private SymbolRef requireActiveSymbol(String rawSymbol) {
        SymbolRef sym = marketDataQueryService.requireSymbol(rawSymbol);
        if (!sym.active()) {
            throw KestrelException.badRequest("INACTIVE_SYMBOL", "Symbol is inactive: " + sym.symbol());
        }
        return sym;
    }

    private String validateTextOrImage(String tool, String text, String imageUrl, boolean isCreate) {
        if ("image".equals(tool)) {
            String candidate = imageUrl != null ? imageUrl : text;
            if (isCreate || candidate != null) {
                return validationService.validateImageReference(candidate);
            }
            return null;
        }
        if (imageUrl != null && !imageUrl.isBlank()) {
            validationService.validateImageReference(imageUrl);
        }
        if (text != null && text.trim().toLowerCase(Locale.ROOT).startsWith("data:image/")) {
            throw KestrelException.badRequest(
                    "BASE64_IMAGE_NOT_ALLOWED",
                    "Base64 image payloads are not allowed; supply an image URL or upload ID");
        }
        return validationService.sanitizeMultilineText(text);
    }

    private void validateOptionalColor(String color, String fieldName) {
        if (color != null && color.trim().length() > 32) {
            throw KestrelException.badRequest("INVALID_STYLE", fieldName + " exceeds maximum length");
        }
    }

    static List<FibLevelDto> validateFibLevels(List<FibLevelDto> levels) {
        if (levels.size() > MAX_FIB_LEVELS) {
            throw KestrelException.badRequest(
                    "INVALID_FIB_LEVELS", "fibLevels exceeds maximum of " + MAX_FIB_LEVELS + " entries");
        }
        List<FibLevelDto> cleaned = new ArrayList<>(levels.size());
        for (FibLevelDto level : levels) {
            if (level == null || !Double.isFinite(level.ratio())) {
                throw KestrelException.badRequest("INVALID_FIB_LEVELS", "Each fib level must have a finite ratio");
            }
            String color = level.color() == null ? "#787B86" : level.color().trim();
            if (color.isEmpty() || color.length() > 32) {
                throw KestrelException.badRequest("INVALID_FIB_LEVELS", "Invalid fib level color");
            }
            cleaned.add(new FibLevelDto(level.ratio(), level.enabled(), color));
        }
        return cleaned;
    }

    private static PositionDataDto validatePositionData(PositionDataDto pos) {
        if (!Double.isFinite(pos.entryPrice())
                || !Double.isFinite(pos.takeProfit())
                || !Double.isFinite(pos.stopLoss())
                || !Double.isFinite(pos.positionSize())) {
            throw KestrelException.badRequest("INVALID_POSITION_DATA", "Position numeric values must be finite");
        }
        if (pos.startTime() != null && pos.startTime() <= 0) {
            throw KestrelException.badRequest("INVALID_POSITION_DATA", "positionData.startTime must be positive epoch seconds");
        }
        if (pos.endTime() != null && pos.endTime() <= 0) {
            throw KestrelException.badRequest("INVALID_POSITION_DATA", "positionData.endTime must be positive epoch seconds");
        }
        return new PositionDataDto(
                pos.entryPrice(),
                pos.takeProfit(),
                pos.stopLoss(),
                pos.startTime(),
                pos.endTime(),
                pos.startIndex(),
                pos.endIndex(),
                pos.positionSize(),
                sanitizeShortColor(pos.profitColor(), "#089981"),
                sanitizeShortColor(pos.lossColor(), "#F23645"),
                sanitizeShortColor(pos.entryColor(), "#2962FF")
        );
    }

    private static String sanitizeShortColor(String color, String fallback) {
        if (color == null || color.isBlank()) {
            return fallback;
        }
        String trimmed = color.trim();
        if (trimmed.length() > 32) {
            throw KestrelException.badRequest("INVALID_STYLE", "Color value exceeds maximum length");
        }
        return trimmed;
    }

    static List<Map<String, Object>> serializeFibLevels(List<FibLevelDto> levels) {
        List<Map<String, Object>> out = new ArrayList<>(levels.size());
        for (FibLevelDto l : levels) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("ratio", l.ratio());
            item.put("enabled", l.enabled());
            item.put("color", l.color());
            out.add(item);
        }
        return out;
    }

    private static Map<String, Object> serializePositionData(PositionDataDto p) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("entryPrice", p.entryPrice());
        out.put("takeProfit", p.takeProfit());
        out.put("stopLoss", p.stopLoss());
        putIfNonNull(out, "startTime", p.startTime());
        putIfNonNull(out, "endTime", p.endTime());
        putIfNonNull(out, "startIndex", p.startIndex());
        putIfNonNull(out, "endIndex", p.endIndex());
        out.put("positionSize", p.positionSize());
        out.put("profitColor", p.profitColor());
        out.put("lossColor", p.lossColor());
        out.put("entryColor", p.entryColor());
        return out;
    }

    private DrawingView toView(DrawingEntity e, String symbolCode) {
        Map<String, Object> style = e.getStyle() == null ? Map.of() : e.getStyle();
        Map<String, Object> props = e.getProperties() == null ? Map.of() : e.getProperties();

        List<DrawingPointDto> pointDtos = e.getPoints() == null
                ? List.of()
                : e.getPoints().stream()
                .map(p -> new DrawingPointDto(p.time(), p.price(), p.index()))
                .toList();

        return new DrawingView(
                e.getId(),
                symbolCode,
                e.getToolType(),
                e.getCategory(),
                e.getName(),
                e.getGroupName(),
                pointDtos,
                getString(style, "color", DEFAULT_COLOR),
                getString(style, "fillColor", null),
                getDouble(style, "fillOpacity", null),
                getString(style, "textColor", null),
                getDouble(style, "lineWidth", DEFAULT_LINE_WIDTH),
                getString(style, "lineStyle", DEFAULT_LINE_STYLE),
                getDouble(style, "opacity", DEFAULT_OPACITY),
                getString(style, "fontFamily", null),
                getInteger(style, "fontSize"),
                getString(style, "textAlign", null),
                getString(style, "backgroundColor", null),
                getString(style, "borderColor", null),
                getBoolean(style, "extendLeft"),
                getBoolean(style, "extendRight"),
                e.isVisible(),
                e.getVisibleIntervals() == null ? null : List.copyOf(e.getVisibleIntervals()),
                e.isLocked(),
                getString(props, "text", null),
                getBoolean(props, "showLabels"),
                extractFibLevels(props.get("fibLevels")),
                extractTableRows(props.get("tableRows")),
                extractPositionData(props.get("positionData")),
                e.getVersion(),
                e.getLayoutId()
        );
    }

    static List<FibLevelDto> extractFibLevels(Object raw) {
        if (!(raw instanceof List<?> list)) {
            return null;
        }
        List<FibLevelDto> result = new ArrayList<>(list.size());
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                Double ratio = toDouble(map.get("ratio"));
                Boolean enabled = toBoolean(map.get("enabled"));
                String color = map.get("color") == null ? "#787B86" : String.valueOf(map.get("color"));
                if (ratio != null) {
                    result.add(new FibLevelDto(ratio, enabled == null || enabled, color));
                }
            }
        }
        return result;
    }

    private static List<List<String>> extractTableRows(Object raw) {
        if (!(raw instanceof List<?> rows)) {
            return null;
        }
        List<List<String>> result = new ArrayList<>(rows.size());
        for (Object rowObj : rows) {
            if (rowObj instanceof List<?> cols) {
                List<String> row = new ArrayList<>(cols.size());
                for (Object cell : cols) {
                    row.add(cell == null ? "" : String.valueOf(cell));
                }
                result.add(row);
            }
        }
        return result;
    }

    private static PositionDataDto extractPositionData(Object raw) {
        if (!(raw instanceof Map<?, ?> map)) {
            return null;
        }
        Double entryPrice = toDouble(map.get("entryPrice"));
        Double takeProfit = toDouble(map.get("takeProfit"));
        Double stopLoss = toDouble(map.get("stopLoss"));
        Double positionSize = toDouble(map.get("positionSize"));
        if (entryPrice == null || takeProfit == null || stopLoss == null) {
            return null;
        }
        return new PositionDataDto(
                entryPrice,
                takeProfit,
                stopLoss,
                toLong(map.get("startTime")),
                toLong(map.get("endTime")),
                toInteger(map.get("startIndex")),
                toInteger(map.get("endIndex")),
                positionSize != null ? positionSize : 1.0,
                map.get("profitColor") == null ? "#089981" : String.valueOf(map.get("profitColor")),
                map.get("lossColor") == null ? "#F23645" : String.valueOf(map.get("lossColor")),
                map.get("entryColor") == null ? "#2962FF" : String.valueOf(map.get("entryColor"))
        );
    }

    static void putIfNonNull(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }

    static String trimOrNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    static String getString(Map<String, Object> map, String key, String defaultValue) {
        Object val = map.get(key);
        return val == null ? defaultValue : String.valueOf(val);
    }

    static Double getDouble(Map<String, Object> map, String key, Double defaultValue) {
        Double val = toDouble(map.get(key));
        return val != null ? val : defaultValue;
    }

    static Integer getInteger(Map<String, Object> map, String key) {
        return toInteger(map.get(key));
    }

    static Boolean getBoolean(Map<String, Object> map, String key) {
        return toBoolean(map.get(key));
    }

    static Double toDouble(Object obj) {
        if (obj instanceof Number n) {
            return n.doubleValue();
        }
        if (obj instanceof String s) {
            try {
                return Double.parseDouble(s);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    static Integer toInteger(Object obj) {
        if (obj instanceof Number n) {
            return n.intValue();
        }
        if (obj instanceof String s) {
            try {
                return Integer.parseInt(s);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    static Long toLong(Object obj) {
        if (obj instanceof Number n) {
            return n.longValue();
        }
        if (obj instanceof String s) {
            try {
                return Long.parseLong(s);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    static Boolean toBoolean(Object obj) {
        if (obj instanceof Boolean b) {
            return b;
        }
        if (obj instanceof String s) {
            return Boolean.parseBoolean(s);
        }
        return null;
    }
}
