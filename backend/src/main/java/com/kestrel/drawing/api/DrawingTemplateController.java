package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingTemplateService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/drawing-templates")
@RequiredArgsConstructor
@Tag(name = "Drawing Templates", description = "System and user-owned drawing style presets with per-user defaults")
public class DrawingTemplateController {

    private final DrawingTemplateService templateService;

    @GetMapping
    @Operation(summary = "List visible drawing templates (system + owned) with per-user default flags")
    public List<DrawingTemplateResponse> list(@RequestParam(value = "tool", required = false) String tool) {
        return templateService.listVisible(tool).stream()
                .map(DrawingTemplateResponse::from)
                .toList();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a user-owned drawing template")
    public DrawingTemplateResponse create(@Valid @RequestBody CreateDrawingTemplateRequest request) {
        return DrawingTemplateResponse.from(templateService.create(request.toCommand()));
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Update a user-owned drawing template (system templates are read-only)")
    public DrawingTemplateResponse update(
            @PathVariable("id") UUID id,
            @Valid @RequestBody UpdateDrawingTemplateRequest request) {
        return DrawingTemplateResponse.from(templateService.update(id, request.toCommand()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete a user-owned drawing template")
    public void delete(@PathVariable("id") UUID id) {
        templateService.delete(id);
    }

    @PostMapping("/{id}/set-default")
    @Operation(summary = "Set a system or owned template as the current user's default for its tool")
    public DrawingTemplateResponse setDefault(@PathVariable("id") UUID id) {
        return DrawingTemplateResponse.from(templateService.setDefault(id));
    }
}
