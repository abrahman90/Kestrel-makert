package com.kestrel.layout.application;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.layout.domain.ChartLayoutEntity;
import com.kestrel.layout.domain.ChartLayoutRepository;
import com.kestrel.layout.domain.UserLayoutStateEntity;
import com.kestrel.layout.domain.UserLayoutStateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Low-level layout lookup, lazy default layout creation, and last-opened tracking.
 * Intentionally has NO dependency on {@code drawing} so {@code DrawingService} can depend
 * on {@code LayoutAccessService} without creating a bean cycle.
 */
@Service
@RequiredArgsConstructor
public class LayoutAccessService {

    public static final String DEFAULT_LAYOUT_NAME = "Default";

    private final ChartLayoutRepository layoutRepository;
    private final UserLayoutStateRepository userLayoutStateRepository;

    @Transactional
    ChartLayoutEntity ensureDefaultLayout(UUID userId) {
        Optional<ChartLayoutEntity> existing = layoutRepository.findFirstByUserIdOrderByCreatedAtAsc(userId);
        if (existing.isPresent()) {
            return existing.get();
        }
        Map<String, Object> defaultData = new LinkedHashMap<>();
        defaultData.put("schemaVersion", 1);
        defaultData.put("pairs", List.of());
        Map<String, Object> defaultSettings = new LinkedHashMap<>();
        defaultSettings.put("chartTheme", "light");
        defaultSettings.put("timezone", "UTC");
        defaultSettings.put("scaleMode", "normal");
        defaultSettings.put("rightOffsetBars", 12);
        defaultData.put("settings", defaultSettings);

        ChartLayoutEntity created = layoutRepository.saveAndFlush(ChartLayoutEntity.builder()
                .userId(userId)
                .name(DEFAULT_LAYOUT_NAME)
                .data(defaultData)
                .autoSave(true)
                .build());

        UserLayoutStateEntity state = userLayoutStateRepository.findById(userId)
                .orElseGet(() -> UserLayoutStateEntity.builder().userId(userId).build());
        if (state.getLastOpenedLayoutId() == null) {
            state.setLastOpenedLayoutId(created.getId());
            userLayoutStateRepository.saveAndFlush(state);
        }
        return created;
    }

    /**
     * Resolves which layout a drawing operation should target:
     * - If {@code requestedLayoutId} is supplied, verifies ownership (404 if absent or owned by another user).
     * - If omitted, returns the user's last-opened layout if it still exists, otherwise lazily ensures the default layout.
     */
    @Transactional
    public UUID resolveActiveLayoutId(UUID userId, UUID requestedLayoutId) {
        if (requestedLayoutId != null) {
            ChartLayoutEntity owned = requireOwnedLayout(userId, requestedLayoutId);
            return owned.getId();
        }
        Optional<UserLayoutStateEntity> stateOpt = userLayoutStateRepository.findById(userId);
        if (stateOpt.isPresent() && stateOpt.get().getLastOpenedLayoutId() != null) {
            UUID lastId = stateOpt.get().getLastOpenedLayoutId();
            if (layoutRepository.findByIdAndUserId(lastId, userId).isPresent()) {
                return lastId;
            }
        }
        return ensureDefaultLayout(userId).getId();
    }

    @Transactional(readOnly = true)
    ChartLayoutEntity requireOwnedLayout(UUID userId, UUID layoutId) {
        return layoutRepository.findByIdAndUserId(layoutId, userId)
                .orElseThrow(() -> KestrelException.notFound("LAYOUT_NOT_FOUND", "Chart layout not found"));
    }

    @Transactional
    public UUID ensureDefaultLayoutId(UUID userId) {
        return ensureDefaultLayout(userId).getId();
    }

    @Transactional(readOnly = true)
    public UUID getLastOpenedLayoutId(UUID userId) {
        return userLayoutStateRepository.findById(userId)
                .map(UserLayoutStateEntity::getLastOpenedLayoutId)
                .filter(id -> layoutRepository.findByIdAndUserId(id, userId).isPresent())
                .orElse(null);
    }

    @Transactional
    public UUID setLastOpenedLayout(UUID userId, UUID layoutId) {
        ChartLayoutEntity owned = requireOwnedLayout(userId, layoutId);
        UserLayoutStateEntity state = userLayoutStateRepository.findById(userId)
                .orElseGet(() -> UserLayoutStateEntity.builder().userId(userId).build());
        state.setLastOpenedLayoutId(owned.getId());
        userLayoutStateRepository.saveAndFlush(state);
        return owned.getId();
    }

    @Transactional(readOnly = true)
    public boolean isDrawingsMigrated(UUID userId) {
        return userLayoutStateRepository.findById(userId)
                .map(UserLayoutStateEntity::isDrawingsMigrated)
                .orElse(false);
    }

    @Transactional
    public void markDrawingsMigrated(UUID userId) {
        UserLayoutStateEntity state = userLayoutStateRepository.findById(userId)
                .orElseGet(() -> UserLayoutStateEntity.builder().userId(userId).build());
        if (!state.isDrawingsMigrated()) {
            state.setDrawingsMigrated(true);
            userLayoutStateRepository.saveAndFlush(state);
        }
    }
}
