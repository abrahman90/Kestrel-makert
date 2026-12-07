package com.kestrel.layout;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.AuthenticatedUser;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.common.util.AssetClass;
import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.drawing.application.DrawingView;
import com.kestrel.layout.application.ChartLayoutService;
import com.kestrel.layout.application.ChartLayoutSummaryView;
import com.kestrel.layout.application.ChartLayoutView;
import com.kestrel.layout.application.CreatedLayoutShareView;
import com.kestrel.layout.application.LayoutAccessService;
import com.kestrel.layout.application.LayoutDataValidator;
import com.kestrel.layout.application.LayoutShareService;
import com.kestrel.layout.application.LayoutShareView;
import com.kestrel.layout.application.SharedLayoutSnapshotView;
import com.kestrel.layout.domain.ChartLayoutEntity;
import com.kestrel.layout.domain.ChartLayoutRepository;
import com.kestrel.layout.domain.LayoutShareEntity;
import com.kestrel.layout.domain.LayoutShareRepository;
import com.kestrel.layout.domain.UserLayoutStateEntity;
import com.kestrel.layout.domain.UserLayoutStateRepository;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class LayoutAndShareServiceTest {

    @Mock
    private ChartLayoutRepository layoutRepository;
    @Mock
    private UserLayoutStateRepository userLayoutStateRepository;
    @Mock
    private LayoutShareRepository shareRepository;
    @Mock
    private MarketDataQueryService marketDataQueryService;
    @Mock
    private DrawingService drawingService;

    private KestrelProperties properties;
    private ObjectMapper objectMapper;
    private SimpleMeterRegistry meterRegistry;
    private LayoutDataValidator validator;
    private LayoutAccessService accessService;
    private ChartLayoutService layoutService;
    private LayoutShareService shareService;

    private UUID userA;
    private UUID userB;

    @BeforeEach
    void setUp() {
        properties = new KestrelProperties();
        objectMapper = new ObjectMapper().findAndRegisterModules();
        meterRegistry = new SimpleMeterRegistry();
        CurrentUser currentUser = new CurrentUser();
        validator = new LayoutDataValidator(marketDataQueryService, properties, objectMapper);
        accessService = new LayoutAccessService(layoutRepository, userLayoutStateRepository);
        layoutService = new ChartLayoutService(
                layoutRepository, accessService, validator, drawingService, currentUser, properties, meterRegistry);
        shareService = new LayoutShareService(
                shareRepository, layoutRepository, accessService, layoutService,
                drawingService, marketDataQueryService, currentUser, properties, objectMapper, meterRegistry);

        userA = UUID.randomUUID();
        userB = UUID.randomUUID();
        authenticateAs(userA, "alice@kestrel.local", "USER");
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private void authenticateAs(UUID userId, String email, String role) {
        AuthenticatedUser principal = new AuthenticatedUser(userId, email, role);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(
                        principal, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    @Test
    void validatorRejectsUnknownSymbolsWithList() {
        when(marketDataQueryService.findActiveSymbolsByCodes(anyCollection()))
                .thenReturn(Map.of("NVDA", new SymbolRef(
                        1L, "NVDA", "NVIDIA Corp", "NASDAQ", AssetClass.STOCK, "Semiconductors", 2, true)));

        Map<String, Object> data = Map.of(
                "schemaVersion", 1,
                "pairs", List.of("NVDA", "FAKE/USD", "NOPE")
        );

        assertThatThrownBy(() -> validator.validateAndNormalize(data))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(ke.getCode()).isEqualTo("UNKNOWN_SYMBOLS");
                    assertThat(ke.getDetails()).containsExactly("FAKE/USD", "NOPE");
                });
    }

    @Test
    void validatorRejectsBadTimeframeBadTimezoneDisallowedKeysAndOversizedData() {
        Map<String, Object> badTf = Map.of("timeframes", Map.of("NVDA", "2h"));
        assertThatThrownBy(() -> validator.validateAndNormalize(badTf))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("LAYOUT_INVALID_TIMEFRAME");

        Map<String, Object> badTz = Map.of("settings", Map.of("timezone", "Mars/Olympus"));
        assertThatThrownBy(() -> validator.validateAndNormalize(badTz))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("LAYOUT_INVALID_TIMEZONE");

        Map<String, Object> badKey = Map.of("evilScript", "alert(1)");
        assertThatThrownBy(() -> validator.validateAndNormalize(badKey))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("LAYOUT_INVALID_KEYS");

        properties.getLayouts().setMaxDataBytes(1024);
        Map<String, Object> hugeData = Map.of("ui", Map.of("blob", "x".repeat(2000)));
        assertThatThrownBy(() -> validator.validateAndNormalize(hugeData))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("LAYOUT_DATA_TOO_LARGE");

        // Valid 'UTC', 'exchange', and IANA timezones pass cleanly
        properties.getLayouts().setMaxDataBytes(262_144);
        assertThat(validator.validateAndNormalize(Map.of("settings", Map.of("timezone", "UTC")))).isNotEmpty();
        assertThat(validator.validateAndNormalize(Map.of("settings", Map.of("timezone", "exchange")))).isNotEmpty();
        assertThat(validator.validateAndNormalize(Map.of("settings", Map.of("timezone", "America/New_York")))).isNotEmpty();
    }

    @Test
    void listLayoutsCreatesDefaultLazilyAndMigratesUnassignedDrawingsOnce() {
        UUID defaultId = UUID.randomUUID();
        ChartLayoutEntity defaultEntity = ChartLayoutEntity.builder()
                .id(defaultId)
                .userId(userA)
                .name("Default")
                .data(Map.of("pairs", List.of("NVDA", "BTC/USD")))
                .version(0L)
                .autoSave(true)
                .createdAt(Instant.now())
                .updatedAt(Instant.now())
                .build();

        when(layoutRepository.findFirstByUserIdOrderByCreatedAtAsc(userA)).thenReturn(Optional.empty());
        when(layoutRepository.saveAndFlush(any(ChartLayoutEntity.class))).thenReturn(defaultEntity);
        when(userLayoutStateRepository.findById(userA)).thenReturn(Optional.of(
                UserLayoutStateEntity.builder().userId(userA).lastOpenedLayoutId(defaultId).build()));
        when(layoutRepository.findByIdAndUserId(defaultId, userA)).thenReturn(Optional.of(defaultEntity));
        when(layoutRepository.findByUserIdOrderByUpdatedAtDesc(userA)).thenReturn(List.of(defaultEntity));

        List<ChartLayoutSummaryView> list = layoutService.listLayouts();

        assertThat(list).hasSize(1);
        assertThat(list.get(0).name()).isEqualTo("Default");
        assertThat(list.get(0).pairCount()).isEqualTo(2);
        assertThat(list.get(0).isLastOpened()).isTrue();
        verify(drawingService).attachUnassignedDrawingsToLayout(userA, defaultId);
    }

    @Test
    void updateLayoutReturns409WithCurrentServerVersionOnStaleVersion() {
        UUID layoutId = UUID.randomUUID();
        ChartLayoutEntity entity = ChartLayoutEntity.builder()
                .id(layoutId)
                .userId(userA)
                .name("Swing Setup")
                .data(new LinkedHashMap<>())
                .version(5L)
                .autoSave(true)
                .build();
        when(layoutRepository.findByIdAndUserId(layoutId, userA)).thenReturn(Optional.of(entity));

        assertThatThrownBy(() -> layoutService.updateLayout(layoutId, "Renamed", null, null, 3L))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(ke.getCode()).isEqualTo("LAYOUT_VERSION_CONFLICT");
                    assertThat(ke.getCurrentVersion()).isEqualTo(5L);
                });

        assertThat(meterRegistry.get("kestrel.layouts.conflicts").counter().count()).isEqualTo(1.0);
    }

    @Test
    void accessingAnotherUsersLayoutReturns404() {
        UUID otherLayoutId = UUID.randomUUID();
        when(layoutRepository.findByIdAndUserId(otherLayoutId, userA)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> layoutService.getLayout(otherLayoutId))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> assertThat(((KestrelException) ex).getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void copyLayoutDuplicatesDataAndDrawingsWithDefaultCopyName() {
        UUID sourceId = UUID.randomUUID();
        UUID copiedId = UUID.randomUUID();
        ChartLayoutEntity source = ChartLayoutEntity.builder()
                .id(sourceId)
                .userId(userA)
                .name("London Open")
                .data(Map.of("schemaVersion", 1, "activePair", "GBP/JPY"))
                .version(2L)
                .autoSave(true)
                .build();

        when(layoutRepository.findByIdAndUserId(sourceId, userA)).thenReturn(Optional.of(source));
        when(layoutRepository.countByUserId(userA)).thenReturn(1L);
        when(layoutRepository.existsByUserIdAndNameIgnoreCase(userA, "London Open (copy)")).thenReturn(false);
        when(layoutRepository.saveAndFlush(any(ChartLayoutEntity.class))).thenAnswer(inv -> {
            ChartLayoutEntity e = inv.getArgument(0);
            e.setId(copiedId);
            e.setVersion(0L);
            return e;
        });

        ChartLayoutView copied = layoutService.copyLayout(sourceId, null);

        assertThat(copied.id()).isEqualTo(copiedId);
        assertThat(copied.name()).isEqualTo("London Open (copy)");
        verify(drawingService).copyDrawingsToLayout(sourceId, userA, copiedId);
    }

    @Test
    void sharesReturnTokenOnceHideOwnerDataReturnSame404ForExpiredRevokedUnknownAndFreezeSnapshots() {
        UUID layoutId = UUID.randomUUID();
        ChartLayoutEntity layout = ChartLayoutEntity.builder()
                .id(layoutId)
                .userId(userA)
                .name("FX Desk")
                .data(Map.of("schemaVersion", 1, "chartType", "candles"))
                .version(1L)
                .updatedAt(Instant.now())
                .build();

        DrawingView sampleDrawing = new DrawingView(
                UUID.randomUUID(), "GBP/JPY", "horizontal", "lines", "Support", "Default",
                List.of(new DrawingPointDto(1764000000L, new BigDecimal("209.50"), 10)),
                "#2962FF", null, null, null, 1.5, "solid", 1.0,
                null, null, null, null, null, null, null, true, null, false,
                null, true, null, null, null, 0L, layoutId
        );

        when(layoutRepository.findByIdAndUserId(layoutId, userA)).thenReturn(Optional.of(layout));
        when(shareRepository.countActiveByLayoutId(eq(layoutId), any(Instant.class))).thenReturn(0L);
        when(drawingService.listDrawingsForLayout(layoutId)).thenReturn(List.of(sampleDrawing));
        when(shareRepository.saveAndFlush(any(LayoutShareEntity.class))).thenAnswer(inv -> {
            LayoutShareEntity s = inv.getArgument(0);
            if (s.getId() == null) s.setId(UUID.randomUUID());
            if (s.getCreatedAt() == null) s.setCreatedAt(Instant.now());
            return s;
        });

        // 1. Create frozen snapshot share
        CreatedLayoutShareView created = shareService.createShare(layoutId, Instant.now().plusSeconds(3600), true);
        assertThat(created.token()).isNotBlank();
        assertThat(created.sharePath()).isEqualTo("/shared/" + created.token());
        assertThat(created.snapshot()).isTrue();
        assertThat(created.toString()).doesNotContain(created.token());

        ArgumentCaptor<LayoutShareEntity> savedCap = ArgumentCaptor.forClass(LayoutShareEntity.class);
        verify(shareRepository).saveAndFlush(savedCap.capture());
        LayoutShareEntity storedShare = savedCap.getValue();
        assertThat(storedShare.getTokenHash()).isEqualTo(LayoutShareService.sha256Hex(created.token()));
        assertThat(storedShare.getTokenHash()).isNotEqualTo(created.token());

        // 2. Listing shares returns NO token
        when(shareRepository.findByLayoutIdOrderByCreatedAtDesc(layoutId)).thenReturn(List.of(storedShare));
        List<LayoutShareView> listed = shareService.listShares(layoutId);
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).active()).isTrue();

        // 3. Mutate original layout; snapshot=true remains frozen!
        layout.setName("Mutated Name");
        when(shareRepository.findByTokenHash(storedShare.getTokenHash())).thenReturn(Optional.of(storedShare));
        SharedLayoutSnapshotView publicView = shareService.getPublicSnapshot(created.token());
        assertThat(publicView.name()).isEqualTo("FX Desk");
        assertThat(publicView.snapshot()).isTrue();
        assertThat(publicView.drawings()).hasSize(1);
        assertThat(publicView.drawings().get(0).layoutId()).isNull();

        // 4. Unknown, expired, and revoked all return identical 404 SHARE_NOT_FOUND
        when(shareRepository.findByTokenHash(LayoutShareService.sha256Hex("unknown-token"))).thenReturn(Optional.empty());
        assertThatThrownBy(() -> shareService.getPublicSnapshot("unknown-token"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(ke.getCode()).isEqualTo("SHARE_NOT_FOUND");
                });

        storedShare.setExpiresAt(Instant.now().minusSeconds(10));
        assertThatThrownBy(() -> shareService.getPublicSnapshot(created.token()))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(ke.getCode()).isEqualTo("SHARE_NOT_FOUND");
                });

        storedShare.setExpiresAt(Instant.now().plusSeconds(3600));
        storedShare.setRevokedAt(Instant.now().minusSeconds(1));
        assertThatThrownBy(() -> shareService.getPublicSnapshot(created.token()))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(ke.getCode()).isEqualTo("SHARE_NOT_FOUND");
                });

        // 5. Save-copy respects caller's layout limit
        storedShare.setRevokedAt(null);
        authenticateAs(userB, "bob@kestrel.local", "USER");
        properties.getLayouts().setMaxPerUser(2);
        when(layoutRepository.countByUserId(userB)).thenReturn(2L);
        assertThatThrownBy(() -> shareService.saveCopyFromShare(created.token(), "Bob Copy"))
                .isInstanceOf(KestrelException.class)
                .extracting("code").isEqualTo("LAYOUT_LIMIT_EXCEEDED");
    }
}
