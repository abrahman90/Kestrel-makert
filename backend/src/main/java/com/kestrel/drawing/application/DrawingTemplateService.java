package com.kestrel.drawing.application;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.CurrentUser;
import com.kestrel.drawing.domain.DrawingTemplateEntity;
import com.kestrel.drawing.domain.DrawingTemplateRepository;
import com.kestrel.drawing.domain.UserTemplateDefaultEntity;
import com.kestrel.drawing.domain.UserTemplateDefaultId;
import com.kestrel.drawing.domain.UserTemplateDefaultRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class DrawingTemplateService {

    private static final String DEFAULT_COLOR = "#2962FF";
    private static final double DEFAULT_LINE_WIDTH = 1.5;
    private static final String DEFAULT_LINE_STYLE = "solid";
    private static final double DEFAULT_OPACITY = 1.0;

    private final DrawingTemplateRepository templateRepository;
    private final UserTemplateDefaultRepository userTemplateDefaultRepository;
    private final DrawingToolCatalog toolCatalog;
    private final DrawingValidationService validationService;
    private final CurrentUser currentUser;

    public record CreateTemplateCommand(
            String name,
            String tool,
            DrawingTemplateConfigDto config
    ) {
    }

    public record UpdateTemplateCommand(
            String name,
            DrawingTemplateConfigDto config
    ) {
    }

    @Transactional(readOnly = true)
    public List<DrawingTemplateView> listVisible(String optionalTool) {
        UUID userId = currentUser.id();
        List<DrawingTemplateEntity> templates;
        if (optionalTool != null && !optionalTool.isBlank()) {
            DrawingToolCatalog.ToolSpec spec = toolCatalog.requireTool(optionalTool.trim());
            templates = templateRepository.findVisibleForUserByTool(userId, spec.id());
        } else {
            templates = templateRepository.findAllVisibleForUser(userId);
        }

        Map<String, UUID> userDefaultsByTool = new HashMap<>();
        for (UserTemplateDefaultEntity def : userTemplateDefaultRepository.findByIdUserId(userId)) {
            userDefaultsByTool.put(def.getId().getToolType(), def.getTemplateId());
        }

        List<DrawingTemplateView> views = new ArrayList<>(templates.size());
        for (DrawingTemplateEntity entity : templates) {
            boolean isDefault = resolveIsDefaultForUser(entity, userDefaultsByTool);
            views.add(toView(entity, isDefault));
        }
        return views;
    }

    @Transactional
    public DrawingTemplateView create(CreateTemplateCommand cmd) {
        UUID userId = currentUser.id();
        DrawingToolCatalog.ToolSpec spec = validationService.validateTool(cmd.tool());
        String name = sanitizeTemplateName(cmd.name());

        if (templateRepository.existsByUserIdAndToolTypeAndNameIgnoreCase(userId, spec.id(), name)) {
            throw KestrelException.conflict(
                    "TEMPLATE_NAME_EXISTS",
                    "A drawing template named '" + name + "' already exists for tool '" + spec.id() + "'");
        }

        Map<String, Object> styleMap = validateAndSerializeConfig(cmd.config());
        validationService.validateJsonSize(styleMap);

        DrawingTemplateEntity entity = DrawingTemplateEntity.builder()
                .userId(userId)
                .toolType(spec.id())
                .category(spec.category())
                .name(name)
                .style(styleMap)
                .systemDefault(false)
                .defaultForTool(false)
                .build();

        DrawingTemplateEntity saved = templateRepository.saveAndFlush(entity);
        return toView(saved, false);
    }

    @Transactional
    public DrawingTemplateView update(UUID templateId, UpdateTemplateCommand cmd) {
        UUID userId = currentUser.id();
        DrawingTemplateEntity entity = requireMutableOwnedTemplate(templateId, userId);

        if (cmd.name() != null) {
            String name = sanitizeTemplateName(cmd.name());
            if (!entity.getName().equalsIgnoreCase(name)
                    && templateRepository.existsByUserIdAndToolTypeAndNameIgnoreCase(
                            userId, entity.getToolType(), name)) {
                throw KestrelException.conflict(
                        "TEMPLATE_NAME_EXISTS",
                        "A drawing template named '" + name + "' already exists for tool '" + entity.getToolType() + "'");
            }
            entity.setName(name);
        }

        if (cmd.config() != null) {
            Map<String, Object> styleMap = validateAndSerializeConfig(cmd.config());
            validationService.validateJsonSize(styleMap);
            entity.setStyle(styleMap);
        }

        DrawingTemplateEntity saved = templateRepository.saveAndFlush(entity);
        Optional<UserTemplateDefaultEntity> userDefault = userTemplateDefaultRepository
                .findByIdUserIdAndIdToolType(userId, saved.getToolType());
        boolean isDefault = userDefault.isPresent() && saved.getId().equals(userDefault.get().getTemplateId());
        return toView(saved, isDefault);
    }

    @Transactional
    public void delete(UUID templateId) {
        UUID userId = currentUser.id();
        DrawingTemplateEntity entity = requireMutableOwnedTemplate(templateId, userId);
        userTemplateDefaultRepository.deleteByTemplateId(entity.getId());
        userTemplateDefaultRepository.flush();
        templateRepository.delete(entity);
    }

    /**
     * Marks a system or user-owned template as the current user's default for its tool.
     * Writes strictly to {@code user_template_defaults} and NEVER modifies shared system rows
     * in {@code drawing_templates}.
     */
    @Transactional
    public DrawingTemplateView setDefault(UUID templateId) {
        UUID userId = currentUser.id();
        DrawingTemplateEntity entity = templateRepository.findById(templateId)
                .orElseThrow(() -> KestrelException.notFound("TEMPLATE_NOT_FOUND", "Drawing template not found"));

        boolean visibleToUser = entity.isSystemDefault() || userId.equals(entity.getUserId());
        if (!visibleToUser) {
            // Return 404 (not 403) so another user's private template IDs cannot be probed
            throw KestrelException.notFound("TEMPLATE_NOT_FOUND", "Drawing template not found");
        }

        UserTemplateDefaultId id = new UserTemplateDefaultId(userId, entity.getToolType());
        UserTemplateDefaultEntity mapping = userTemplateDefaultRepository.findById(id)
                .orElseGet(() -> UserTemplateDefaultEntity.builder().id(id).build());
        mapping.setTemplateId(entity.getId());
        userTemplateDefaultRepository.saveAndFlush(mapping);

        return toView(entity, true);
    }

    @Transactional(readOnly = true)
    public List<DrawingTemplateView> listSystemTemplates() {
        return templateRepository.findBySystemDefaultTrueOrderByCreatedAtAsc().stream()
                .map(t -> toView(t, t.isDefaultForTool()))
                .toList();
    }

    @Transactional
    public DrawingTemplateView createSystemTemplate(CreateTemplateCommand cmd, boolean defaultForTool) {
        DrawingToolCatalog.ToolSpec spec = validationService.validateTool(cmd.tool());
        String name = sanitizeTemplateName(cmd.name());

        if (templateRepository.existsByUserIdIsNullAndToolTypeAndNameIgnoreCase(spec.id(), name)) {
            throw KestrelException.conflict(
                    "TEMPLATE_NAME_EXISTS",
                    "A system drawing template named '" + name + "' already exists for tool '" + spec.id() + "'");
        }

        Map<String, Object> styleMap = validateAndSerializeConfig(cmd.config());
        validationService.validateJsonSize(styleMap);

        DrawingTemplateEntity saved = templateRepository.saveAndFlush(DrawingTemplateEntity.builder()
                .userId(null)
                .toolType(spec.id())
                .category(spec.category())
                .name(name)
                .style(styleMap)
                .systemDefault(true)
                .defaultForTool(defaultForTool)
                .build());
        return toView(saved, saved.isDefaultForTool());
    }

    @Transactional
    public DrawingTemplateView updateSystemTemplate(UUID templateId, UpdateTemplateCommand cmd, Boolean defaultForTool) {
        DrawingTemplateEntity entity = templateRepository.findByIdAndSystemDefaultTrue(templateId)
                .orElseThrow(() -> KestrelException.notFound("TEMPLATE_NOT_FOUND", "System drawing template not found"));

        if (cmd.name() != null) {
            String name = sanitizeTemplateName(cmd.name());
            if (!entity.getName().equalsIgnoreCase(name)
                    && templateRepository.existsByUserIdIsNullAndToolTypeAndNameIgnoreCase(entity.getToolType(), name)) {
                throw KestrelException.conflict(
                        "TEMPLATE_NAME_EXISTS",
                        "A system drawing template named '" + name + "' already exists for tool '" + entity.getToolType() + "'");
            }
            entity.setName(name);
        }
        if (cmd.config() != null) {
            Map<String, Object> styleMap = validateAndSerializeConfig(cmd.config());
            validationService.validateJsonSize(styleMap);
            entity.setStyle(styleMap);
        }
        if (defaultForTool != null) {
            entity.setDefaultForTool(defaultForTool);
        }

        DrawingTemplateEntity saved = templateRepository.saveAndFlush(entity);
        return toView(saved, saved.isDefaultForTool());
    }

    @Transactional
    public void deleteSystemTemplate(UUID templateId) {
        DrawingTemplateEntity entity = templateRepository.findByIdAndSystemDefaultTrue(templateId)
                .orElseThrow(() -> KestrelException.notFound("TEMPLATE_NOT_FOUND", "System drawing template not found"));
        // Clean up any per-user default pointers targeting this system template before deleting it
        userTemplateDefaultRepository.deleteByTemplateId(entity.getId());
        userTemplateDefaultRepository.flush();
        templateRepository.delete(entity);
    }

    private DrawingTemplateEntity requireMutableOwnedTemplate(UUID templateId, UUID userId) {
        DrawingTemplateEntity entity = templateRepository.findById(templateId)
                .orElseThrow(() -> KestrelException.notFound("TEMPLATE_NOT_FOUND", "Drawing template not found"));

        if (entity.isSystemDefault() || entity.getUserId() == null) {
            throw KestrelException.forbidden(
                    "SYSTEM_TEMPLATE_READ_ONLY",
                    "System drawing templates are shared and read-only");
        }
        if (!userId.equals(entity.getUserId())) {
            // Return 404 (not 403) so another user's private template IDs cannot be probed
            throw KestrelException.notFound("TEMPLATE_NOT_FOUND", "Drawing template not found");
        }
        return entity;
    }

    private boolean resolveIsDefaultForUser(DrawingTemplateEntity entity, Map<String, UUID> userDefaultsByTool) {
        UUID overrideId = userDefaultsByTool.get(entity.getToolType());
        if (overrideId != null) {
            return entity.getId().equals(overrideId);
        }
        return entity.isSystemDefault() && entity.isDefaultForTool();
    }

    private String sanitizeTemplateName(String rawName) {
        String cleaned = validationService.sanitizeSingleLine(rawName, 150, null);
        if (cleaned == null) {
            throw KestrelException.badRequest("INVALID_TEMPLATE_NAME", "Template name is required");
        }
        return cleaned;
    }

    private Map<String, Object> validateAndSerializeConfig(DrawingTemplateConfigDto config) {
        if (config == null) {
            throw KestrelException.badRequest("INVALID_TEMPLATE_CONFIG", "Template config is required");
        }
        String color = config.color() != null ? config.color().trim() : DEFAULT_COLOR;
        double lineWidth = config.lineWidth() != null ? config.lineWidth() : DEFAULT_LINE_WIDTH;
        String lineStyle = config.lineStyle() != null ? config.lineStyle().trim() : DEFAULT_LINE_STYLE;
        double opacity = config.opacity() != null ? config.opacity() : DEFAULT_OPACITY;

        validationService.validateStyleFields(
                color, lineWidth, lineStyle, opacity, config.fillOpacity(), config.fontSize(), config.textAlign());
        validateColorLength(config.fillColor(), "fillColor");
        validateColorLength(config.textColor(), "textColor");
        validateColorLength(config.backgroundColor(), "backgroundColor");
        validateColorLength(config.borderColor(), "borderColor");

        List<String> visibleIntervals = validationService.validateVisibleIntervals(config.visibleIntervals());

        Map<String, Object> map = new LinkedHashMap<>();
        map.put("color", color);
        DrawingService.putIfNonNull(map, "fillColor", DrawingService.trimOrNull(config.fillColor()));
        DrawingService.putIfNonNull(map, "fillOpacity", config.fillOpacity());
        DrawingService.putIfNonNull(map, "textColor", DrawingService.trimOrNull(config.textColor()));
        map.put("lineWidth", lineWidth);
        map.put("lineStyle", lineStyle);
        map.put("opacity", opacity);
        DrawingService.putIfNonNull(map, "fontFamily", validationService.sanitizeSingleLine(config.fontFamily(), 64, null));
        DrawingService.putIfNonNull(map, "fontSize", config.fontSize());
        DrawingService.putIfNonNull(map, "textAlign", DrawingService.trimOrNull(config.textAlign()));
        DrawingService.putIfNonNull(map, "backgroundColor", DrawingService.trimOrNull(config.backgroundColor()));
        DrawingService.putIfNonNull(map, "borderColor", DrawingService.trimOrNull(config.borderColor()));
        DrawingService.putIfNonNull(map, "extendLeft", config.extendLeft());
        DrawingService.putIfNonNull(map, "extendRight", config.extendRight());
        DrawingService.putIfNonNull(map, "showLabels", config.showLabels());

        if (config.fibLevels() != null) {
            map.put("fibLevels", DrawingService.serializeFibLevels(DrawingService.validateFibLevels(config.fibLevels())));
        }
        if (visibleIntervals != null) {
            map.put("visibleIntervals", visibleIntervals);
        }
        if (config.positionStyle() != null) {
            PositionStyleDto ps = config.positionStyle();
            validateColorLength(ps.profitColor(), "positionStyle.profitColor");
            validateColorLength(ps.lossColor(), "positionStyle.lossColor");
            validateColorLength(ps.entryColor(), "positionStyle.entryColor");
            if (ps.positionSize() != null && (!Double.isFinite(ps.positionSize()) || ps.positionSize() <= 0)) {
                throw KestrelException.badRequest("INVALID_STYLE", "positionStyle.positionSize must be positive");
            }
            Map<String, Object> psMap = new LinkedHashMap<>();
            psMap.put("profitColor", ps.profitColor() == null ? "#089981" : ps.profitColor().trim());
            psMap.put("lossColor", ps.lossColor() == null ? "#F23645" : ps.lossColor().trim());
            psMap.put("entryColor", ps.entryColor() == null ? "#2962FF" : ps.entryColor().trim());
            DrawingService.putIfNonNull(psMap, "positionSize", ps.positionSize());
            map.put("positionStyle", psMap);
        }
        return map;
    }

    private void validateColorLength(String value, String field) {
        if (value != null && value.trim().length() > 32) {
            throw KestrelException.badRequest("INVALID_STYLE", field + " exceeds maximum length");
        }
    }

    private DrawingTemplateView toView(DrawingTemplateEntity entity, boolean isDefaultForTool) {
        Map<String, Object> style = entity.getStyle() == null ? Map.of() : entity.getStyle();
        DrawingTemplateConfigDto config = new DrawingTemplateConfigDto(
                DrawingService.getString(style, "color", DEFAULT_COLOR),
                DrawingService.getString(style, "fillColor", null),
                DrawingService.getDouble(style, "fillOpacity", null),
                DrawingService.getString(style, "textColor", null),
                DrawingService.getDouble(style, "lineWidth", DEFAULT_LINE_WIDTH),
                DrawingService.getString(style, "lineStyle", DEFAULT_LINE_STYLE),
                DrawingService.getDouble(style, "opacity", DEFAULT_OPACITY),
                DrawingService.getString(style, "fontFamily", null),
                DrawingService.getInteger(style, "fontSize"),
                DrawingService.getString(style, "textAlign", null),
                DrawingService.getString(style, "backgroundColor", null),
                DrawingService.getString(style, "borderColor", null),
                DrawingService.getBoolean(style, "extendLeft"),
                DrawingService.getBoolean(style, "extendRight"),
                DrawingService.getBoolean(style, "showLabels"),
                DrawingService.extractFibLevels(style.get("fibLevels")),
                extractStringList(style.get("visibleIntervals")),
                extractPositionStyle(style.get("positionStyle"))
        );

        String category = entity.getCategory() != null && !entity.getCategory().isBlank()
                ? entity.getCategory()
                : toolCatalog.categoryFor(entity.getToolType());

        return new DrawingTemplateView(
                entity.getId(),
                entity.getName(),
                entity.getToolType(),
                category,
                entity.isSystemDefault(),
                isDefaultForTool,
                entity.getCreatedAt(),
                entity.getUpdatedAt(),
                config
        );
    }

    private static List<String> extractStringList(Object raw) {
        if (!(raw instanceof List<?> list)) {
            return null;
        }
        List<String> out = new ArrayList<>(list.size());
        for (Object o : list) {
            if (o != null) {
                out.add(String.valueOf(o));
            }
        }
        return out;
    }

    private static PositionStyleDto extractPositionStyle(Object raw) {
        if (!(raw instanceof Map<?, ?> map)) {
            return null;
        }
        return new PositionStyleDto(
                map.get("profitColor") == null ? "#089981" : String.valueOf(map.get("profitColor")),
                map.get("lossColor") == null ? "#F23645" : String.valueOf(map.get("lossColor")),
                map.get("entryColor") == null ? "#2962FF" : String.valueOf(map.get("entryColor")),
                DrawingService.toDouble(map.get("positionSize"))
        );
    }
}
