package com.kestrel.drawing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateService;
import com.kestrel.drawing.application.DrawingTemplateView;
import com.kestrel.drawing.application.DrawingToolCatalog;
import com.kestrel.drawing.application.DrawingValidationService;
import com.kestrel.drawing.domain.DrawingTemplateEntity;
import com.kestrel.drawing.domain.DrawingTemplateRepository;
import com.kestrel.drawing.domain.UserTemplateDefaultEntity;
import com.kestrel.drawing.domain.UserTemplateDefaultId;
import com.kestrel.drawing.domain.UserTemplateDefaultRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DrawingTemplateServiceTest {

    @Mock
    private DrawingTemplateRepository templateRepository;
    @Mock
    private UserTemplateDefaultRepository userTemplateDefaultRepository;
    @Mock
    private CurrentUser currentUser;

    private DrawingTemplateService service;
    private UUID userA;
    private UUID userB;

    @BeforeEach
    void setUp() {
        KestrelProperties properties = new KestrelProperties();
        DrawingToolCatalog catalog = new DrawingToolCatalog(properties);
        DrawingValidationService validationService = new DrawingValidationService(
                catalog, properties, new ObjectMapper().findAndRegisterModules());
        service = new DrawingTemplateService(
                templateRepository, userTemplateDefaultRepository, catalog, validationService, currentUser);
        userA = UUID.randomUUID();
        userB = UUID.randomUUID();
    }

    @Test
    void setDefaultWritesOnlyToUserTemplateDefaultsAndNeverMutatesSystemRow() {
        UUID sysGoldId = UUID.fromString("10000000-0000-0000-0000-000000000002");
        DrawingTemplateEntity sysGold = DrawingTemplateEntity.builder()
                .id(sysGoldId)
                .userId(null)
                .toolType("trendline")
                .category("lines")
                .name("Gold Resistance Line")
                .style(Map.of("color", "#F0B90B", "lineWidth", 3.0, "lineStyle", "dashed", "opacity", 0.95))
                .systemDefault(true)
                .defaultForTool(false)
                .createdAt(Instant.parse("2026-01-12T00:00:00Z"))
                .updatedAt(Instant.parse("2026-01-12T00:00:00Z"))
                .build();

        when(currentUser.id()).thenReturn(userA);
        when(templateRepository.findById(sysGoldId)).thenReturn(Optional.of(sysGold));
        when(userTemplateDefaultRepository.findById(new UserTemplateDefaultId(userA, "trendline")))
                .thenReturn(Optional.empty());
        when(userTemplateDefaultRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));

        DrawingTemplateView view = service.setDefault(sysGoldId);

        assertThat(view.isDefaultForTool()).isTrue();
        assertThat(view.isSystemDefault()).isTrue();
        assertThat(sysGold.isDefaultForTool()).isFalse();

        // System template row in drawing_templates must NEVER be saved/mutated
        verify(templateRepository, never()).save(any());
        verify(templateRepository, never()).saveAndFlush(any());

        ArgumentCaptor<UserTemplateDefaultEntity> captor = ArgumentCaptor.forClass(UserTemplateDefaultEntity.class);
        verify(userTemplateDefaultRepository).saveAndFlush(captor.capture());
        assertThat(captor.getValue().getId().getUserId()).isEqualTo(userA);
        assertThat(captor.getValue().getId().getToolType()).isEqualTo("trendline");
        assertThat(captor.getValue().getTemplateId()).isEqualTo(sysGoldId);
    }

    @Test
    void listVisibleResolvesPerUserDefaultOverrideAndFallsBackToSystemDefault() {
        UUID sysStdId = UUID.fromString("10000000-0000-0000-0000-000000000001");
        UUID sysGoldId = UUID.fromString("10000000-0000-0000-0000-000000000002");

        DrawingTemplateEntity sysStd = DrawingTemplateEntity.builder()
                .id(sysStdId).userId(null).toolType("trendline").category("lines")
                .name("Standard Trendline").style(Map.of("color", "#2962FF"))
                .systemDefault(true).defaultForTool(true)
                .createdAt(Instant.now()).updatedAt(Instant.now()).build();
        DrawingTemplateEntity sysGold = DrawingTemplateEntity.builder()
                .id(sysGoldId).userId(null).toolType("trendline").category("lines")
                .name("Gold Resistance Line").style(Map.of("color", "#F0B90B"))
                .systemDefault(true).defaultForTool(false)
                .createdAt(Instant.now()).updatedAt(Instant.now()).build();

        // User A overrode trendline default to Gold
        when(currentUser.id()).thenReturn(userA);
        when(templateRepository.findVisibleForUserByTool(userA, "trendline")).thenReturn(List.of(sysStd, sysGold));
        when(userTemplateDefaultRepository.findByIdUserId(userA)).thenReturn(List.of(
                UserTemplateDefaultEntity.builder()
                        .id(new UserTemplateDefaultId(userA, "trendline"))
                        .templateId(sysGoldId)
                        .build()));

        List<DrawingTemplateView> userAViews = service.listVisible("trendline");
        assertThat(userAViews).hasSize(2);
        assertThat(userAViews.get(0).isDefaultForTool()).isFalse();
        assertThat(userAViews.get(1).isDefaultForTool()).isTrue();

        // User B has no override -> falls back to system default (Standard Trendline)
        when(currentUser.id()).thenReturn(userB);
        when(templateRepository.findVisibleForUserByTool(userB, "trendline")).thenReturn(List.of(sysStd, sysGold));
        when(userTemplateDefaultRepository.findByIdUserId(userB)).thenReturn(List.of());

        List<DrawingTemplateView> userBViews = service.listVisible("trendline");
        assertThat(userBViews.get(0).isDefaultForTool()).isTrue();
        assertThat(userBViews.get(1).isDefaultForTool()).isFalse();
    }

    @Test
    void systemTemplatesReturn403OnMutateAndOtherUsersTemplatesReturn404() {
        UUID sysId = UUID.randomUUID();
        DrawingTemplateEntity sysTpl = DrawingTemplateEntity.builder()
                .id(sysId).userId(null).toolType("trendline").category("lines")
                .name("Standard Trendline").systemDefault(true).defaultForTool(true).build();

        UUID userBOwnedId = UUID.randomUUID();
        DrawingTemplateEntity userBTpl = DrawingTemplateEntity.builder()
                .id(userBOwnedId).userId(userB).toolType("trendline").category("lines")
                .name("User B Secret").systemDefault(false).defaultForTool(false).build();

        when(currentUser.id()).thenReturn(userA);
        when(templateRepository.findById(sysId)).thenReturn(Optional.of(sysTpl));
        when(templateRepository.findById(userBOwnedId)).thenReturn(Optional.of(userBTpl));

        DrawingTemplateConfigDto dummyConfig = new DrawingTemplateConfigDto(
                "#2962FF", null, null, null, 1.5, "solid", 1.0,
                null, null, null, null, null, null, null, null, null, null, null);

        // System template -> 403
        assertThatThrownBy(() -> service.update(sysId, new DrawingTemplateService.UpdateTemplateCommand("Hack", dummyConfig)))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(ke.getCode()).isEqualTo("SYSTEM_TEMPLATE_READ_ONLY");
                });

        assertThatThrownBy(() -> service.delete(sysId))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getStatus())
                .isEqualTo(HttpStatus.FORBIDDEN);

        // Other user's private template -> 404 (not 403, prevents probing)
        assertThatThrownBy(() -> service.update(userBOwnedId, new DrawingTemplateService.UpdateTemplateCommand("Probe", dummyConfig)))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getStatus())
                .isEqualTo(HttpStatus.NOT_FOUND);

        assertThatThrownBy(() -> service.delete(userBOwnedId))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getStatus())
                .isEqualTo(HttpStatus.NOT_FOUND);

        assertThatThrownBy(() -> service.setDefault(userBOwnedId))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getStatus())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void deletingOwnedTemplateAlsoRemovesUserTemplateDefaultEntry() {
        UUID ownedId = UUID.randomUUID();
        DrawingTemplateEntity owned = DrawingTemplateEntity.builder()
                .id(ownedId).userId(userA).toolType("trendline").category("lines")
                .name("My Custom").systemDefault(false).defaultForTool(false).build();

        when(currentUser.id()).thenReturn(userA);
        when(templateRepository.findById(ownedId)).thenReturn(Optional.of(owned));

        service.delete(ownedId);

        verify(userTemplateDefaultRepository).deleteByTemplateId(ownedId);
        verify(templateRepository).delete(owned);
    }
}
