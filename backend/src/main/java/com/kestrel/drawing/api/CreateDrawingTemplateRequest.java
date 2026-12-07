package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record CreateDrawingTemplateRequest(
        @NotBlank(message = "name is required")
        String name,

        @NotBlank(message = "tool is required")
        String tool,

        @NotNull(message = "config is required")
        DrawingTemplateConfigDto config
) {
    public DrawingTemplateService.CreateTemplateCommand toCommand() {
        return new DrawingTemplateService.CreateTemplateCommand(name, tool, config);
    }
}
