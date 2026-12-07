package com.kestrel.layout.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.util.Timeframe;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.drawing.application.DrawingView;
import com.kestrel.layout.domain.ChartLayoutEntity;
import com.kestrel.layout.domain.ChartLayoutRepository;
import com.kestrel.layout.domain.LayoutShareEntity;
import com.kestrel.layout.domain.LayoutShareRepository;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.InstrumentView;
import com.kestrel.marketdata.application.MarketDataQueryService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
public class LayoutShareService {

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final int TOKEN_BYTES = 32;
    private static final String SHARE_NOT_FOUND_CODE = "SHARE_NOT_FOUND";
    private static final String SHARE_NOT_FOUND_MSG = "Shared layout link not found";

    private final LayoutShareRepository shareRepository;
    private final ChartLayoutRepository layoutRepository;
    private final LayoutAccessService layoutAccessService;
    private final ChartLayoutService chartLayoutService;
    private final DrawingService drawingService;
    private final MarketDataQueryService marketDataQueryService;
    private final CurrentUser currentUser;
    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;
    private final Counter shareViewsCounter;

    public LayoutShareService(
            LayoutShareRepository shareRepository,
            ChartLayoutRepository layoutRepository,
            LayoutAccessService layoutAccessService,
            ChartLayoutService chartLayoutService,
            DrawingService drawingService,
            MarketDataQueryService marketDataQueryService,
            CurrentUser currentUser,
            KestrelProperties properties,
            ObjectMapper objectMapper,
            MeterRegistry meterRegistry) {
        this.shareRepository = shareRepository;
        this.layoutRepository = layoutRepository;
        this.layoutAccessService = layoutAccessService;
        this.chartLayoutService = chartLayoutService;
        this.drawingService = drawingService;
        this.marketDataQueryService = marketDataQueryService;
        this.currentUser = currentUser;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.shareViewsCounter = Counter.builder("kestrel.layout_shares.views")
                .description("Number of public shared layout snapshot views")
                .register(meterRegistry);
    }

    @Transactional
    public CreatedLayoutShareView createShare(UUID layoutId, Instant expiresAt, boolean snapshot) {
        UUID userId = currentUser.id();
        ChartLayoutEntity layout = layoutAccessService.requireOwnedLayout(userId, layoutId);

        Instant now = Instant.now();
        if (expiresAt != null && !expiresAt.isAfter(now)) {
            throw KestrelException.badRequest("INVALID_SHARE_EXPIRY", "Share expiry must be in the future");
        }

        int maxActive = Math.max(1, properties.getLayouts().getMaxActiveSharesPerLayout());
        long activeCount = shareRepository.countActiveByLayoutId(layout.getId(), now);
        if (activeCount >= maxActive) {
            throw KestrelException.badRequest(
                    "SHARE_LIMIT_EXCEEDED",
                    "Maximum of " + maxActive + " active share links per layout reached"
            );
        }

        String rawToken = generateToken();
        String tokenHash = sha256Hex(rawToken);

        String snapName = null;
        Map<String, Object> snapData = null;
        List<Map<String, Object>> snapDrawings = null;
        if (snapshot) {
            snapName = layout.getName();
            snapData = ChartLayoutService.deepCopyMap(layout.getData());
            List<DrawingView> currentDrawings = drawingService.listDrawingsForLayout(layout.getId());
            snapDrawings = objectMapper.convertValue(
                    currentDrawings,
                    new TypeReference<List<Map<String, Object>>>() {}
            );
        }

        LayoutShareEntity saved = shareRepository.saveAndFlush(LayoutShareEntity.builder()
                .layoutId(layout.getId())
                .tokenHash(tokenHash)
                .snapshotMode(snapshot)
                .snapshotName(snapName)
                .snapshotData(snapData)
                .snapshotDrawings(snapDrawings)
                .expiresAt(expiresAt)
                .build());

        // Audit log intentionally omits the share token
        log.info("AUDIT layout_share_created shareId={} layoutId={} userId={} snapshot={} hasExpiry={}",
                saved.getId(), layout.getId(), userId, snapshot, expiresAt != null);

        return new CreatedLayoutShareView(
                saved.getId(),
                saved.getLayoutId(),
                rawToken,
                "/shared/" + rawToken,
                saved.isSnapshotMode(),
                saved.getCreatedAt(),
                saved.getExpiresAt()
        );
    }

    @Transactional(readOnly = true)
    public List<LayoutShareView> listShares(UUID layoutId) {
        UUID userId = currentUser.id();
        layoutAccessService.requireOwnedLayout(userId, layoutId);
        Instant now = Instant.now();
        return shareRepository.findByLayoutIdOrderByCreatedAtDesc(layoutId).stream()
                .map(s -> new LayoutShareView(
                        s.getId(),
                        s.getLayoutId(),
                        s.isSnapshotMode(),
                        s.getCreatedAt(),
                        s.getExpiresAt(),
                        s.getRevokedAt(),
                        isActive(s, now)
                ))
                .toList();
    }

    @Transactional
    public void revokeShare(UUID layoutId, UUID shareId) {
        UUID userId = currentUser.id();
        layoutAccessService.requireOwnedLayout(userId, layoutId);
        LayoutShareEntity share = shareRepository.findByIdAndLayoutId(shareId, layoutId)
                .orElseThrow(() -> KestrelException.notFound(SHARE_NOT_FOUND_CODE, SHARE_NOT_FOUND_MSG));
        if (share.getRevokedAt() == null) {
            share.setRevokedAt(Instant.now());
            shareRepository.saveAndFlush(share);
        }
        // Audit log intentionally omits any token material
        log.info("AUDIT layout_share_revoked shareId={} layoutId={} userId={}", shareId, layoutId, userId);
    }

    @Transactional(readOnly = true)
    public SharedLayoutSnapshotView getPublicSnapshot(String rawToken) {
        LayoutShareEntity share = resolveValidShareOrThrow404(rawToken);
        shareViewsCounter.increment();
        return buildSnapshot(share);
    }

    @Transactional(readOnly = true)
    public List<InstrumentView> getPublicQuotes(String rawToken) {
        LayoutShareEntity share = resolveValidShareOrThrow404(rawToken);
        SharedLayoutSnapshotView snapshot = buildSnapshot(share);
        List<String> symbols = extractLayoutSymbols(snapshot.data());
        if (symbols.isEmpty()) {
            return List.of();
        }
        return marketDataQueryService.getQuotes(symbols);
    }

    @Transactional(readOnly = true)
    public List<CandleView> getPublicCandles(
            String rawToken,
            String rawSymbol,
            Timeframe timeframe,
            Instant from,
            Instant to,
            int limit) {
        LayoutShareEntity share = resolveValidShareOrThrow404(rawToken);
        SharedLayoutSnapshotView snapshot = buildSnapshot(share);
        List<String> allowed = extractLayoutSymbols(snapshot.data());
        if (rawSymbol == null || rawSymbol.isBlank()) {
            throw KestrelException.badRequest("SYMBOL_REQUIRED", "symbol query parameter is required");
        }
        String normalized = rawSymbol.trim().toUpperCase(Locale.ROOT);
        boolean symbolAllowed = allowed.stream().anyMatch(s -> s.equalsIgnoreCase(normalized));
        if (!symbolAllowed) {
            throw KestrelException.notFound("SYMBOL_NOT_IN_SHARED_LAYOUT", "Symbol is not part of this shared layout");
        }
        int safeLimit = Math.min(Math.max(1, limit), 1000);
        return marketDataQueryService.getCandles(normalized, timeframe, from, to, safeLimit);
    }

    private static List<String> extractLayoutSymbols(Map<String, Object> data) {
        if (data == null) {
            return List.of();
        }
        Set<String> symbols = new LinkedHashSet<>();
        Object pairsObj = data.get("pairs");
        if (pairsObj instanceof Collection<?> col) {
            for (Object item : col) {
                if (item instanceof String s && !s.isBlank()) {
                    symbols.add(s.trim().toUpperCase(Locale.ROOT));
                }
            }
        }
        Object activeObj = data.get("activePair");
        if (activeObj instanceof String s && !s.isBlank()) {
            symbols.add(s.trim().toUpperCase(Locale.ROOT));
        }
        return List.copyOf(symbols);
    }

    @Transactional
    public ChartLayoutView saveCopyFromShare(String rawToken, String optionalName) {
        UUID callerUserId = currentUser.id();
        LayoutShareEntity share = resolveValidShareOrThrow404(rawToken);
        SharedLayoutSnapshotView snapshot = buildSnapshot(share);

        chartLayoutService.enforceLayoutLimit(callerUserId);
        String targetName = chartLayoutService.resolveCopyName(callerUserId, snapshot.name(), optionalName);
        Map<String, Object> copiedData = ChartLayoutService.deepCopyMap(snapshot.data());

        ChartLayoutEntity saved = layoutRepository.saveAndFlush(ChartLayoutEntity.builder()
                .userId(callerUserId)
                .name(targetName)
                .data(copiedData)
                .autoSave(true)
                .build());

        if (share.isSnapshotMode()) {
            drawingService.importSnapshotDrawingsToLayout(snapshot.drawings(), callerUserId, saved.getId());
        } else {
            drawingService.copyDrawingsToLayout(share.getLayoutId(), callerUserId, saved.getId());
        }

        return chartLayoutService.toView(saved);
    }

    private LayoutShareEntity resolveValidShareOrThrow404(String rawToken) {
        if (rawToken == null || rawToken.isBlank() || rawToken.length() > 128) {
            throw KestrelException.notFound(SHARE_NOT_FOUND_CODE, SHARE_NOT_FOUND_MSG);
        }
        String candidateHash = sha256Hex(rawToken.trim());
        LayoutShareEntity share = shareRepository.findByTokenHash(candidateHash)
                .orElseThrow(() -> KestrelException.notFound(SHARE_NOT_FOUND_CODE, SHARE_NOT_FOUND_MSG));

        // Constant-time comparison of stored vs computed hash
        boolean hashMatches = MessageDigest.isEqual(
                candidateHash.getBytes(StandardCharsets.UTF_8),
                share.getTokenHash().getBytes(StandardCharsets.UTF_8)
        );
        if (!hashMatches || !isActive(share, Instant.now())) {
            throw KestrelException.notFound(SHARE_NOT_FOUND_CODE, SHARE_NOT_FOUND_MSG);
        }
        return share;
    }

    private SharedLayoutSnapshotView buildSnapshot(LayoutShareEntity share) {
        if (share.isSnapshotMode()) {
            List<DrawingView> frozenDrawings = share.getSnapshotDrawings() == null
                    ? List.of()
                    : objectMapper.convertValue(
                            share.getSnapshotDrawings(),
                            new TypeReference<List<DrawingView>>() {}
                    );
            // Strip internal layoutId from public drawings view
            List<DrawingView> sanitizedDrawings = frozenDrawings.stream()
                    .map(LayoutShareService::stripLayoutId)
                    .toList();
            return new SharedLayoutSnapshotView(
                    share.getSnapshotName() == null ? "Shared Layout" : share.getSnapshotName(),
                    share.getSnapshotData() == null ? Map.of() : share.getSnapshotData(),
                    sanitizedDrawings,
                    true,
                    share.getCreatedAt()
            );
        }

        ChartLayoutEntity layout = layoutRepository.findById(share.getLayoutId())
                .orElseThrow(() -> KestrelException.notFound(SHARE_NOT_FOUND_CODE, SHARE_NOT_FOUND_MSG));
        List<DrawingView> drawings = drawingService.listDrawingsForLayout(layout.getId()).stream()
                .map(LayoutShareService::stripLayoutId)
                .toList();
        return new SharedLayoutSnapshotView(
                layout.getName(),
                layout.getData() == null ? Map.of() : layout.getData(),
                drawings,
                false,
                layout.getUpdatedAt()
        );
    }

    private static DrawingView stripLayoutId(DrawingView d) {
        return new DrawingView(
                d.id(),
                d.symbol(),
                d.tool(),
                d.category(),
                d.name(),
                d.groupName(),
                d.points(),
                d.color(),
                d.fillColor(),
                d.fillOpacity(),
                d.textColor(),
                d.lineWidth(),
                d.lineStyle(),
                d.opacity(),
                d.fontFamily(),
                d.fontSize(),
                d.textAlign(),
                d.backgroundColor(),
                d.borderColor(),
                d.extendLeft(),
                d.extendRight(),
                d.visible(),
                d.visibleIntervals(),
                d.locked(),
                d.text(),
                d.showLabels(),
                d.fibLevels(),
                d.tableRows(),
                d.positionData(),
                d.version(),
                null
        );
    }

    private static boolean isActive(LayoutShareEntity share, Instant now) {
        if (share.getRevokedAt() != null) {
            return false;
        }
        return share.getExpiresAt() == null || share.getExpiresAt().isAfter(now);
    }

    private static String generateToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        SECURE_RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public static String sha256Hex(String rawToken) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(rawToken.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
