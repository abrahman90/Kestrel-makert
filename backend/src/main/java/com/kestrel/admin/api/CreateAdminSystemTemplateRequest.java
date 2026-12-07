package com.kestrel.admin.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record CreateAdminSystemTemplateRequest(
        @NotBlank(message = "name is required")
        String name,

        @NotBlank(message = "tool is required")
        String tool,

        @NotNull(message = "config is required")
        DrawingTemplateConfigDto config,

        Boolean isDefaultForTool
) {
    public DrawingTemplateService.CreateTemplateCommand toCommand() {
        return new DrawingTemplateService.CreateTemplateCommand(name, tool, config);
    }
}
