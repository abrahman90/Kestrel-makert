package com.kestrel.admin.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateService;

public record UpdateAdminSystemTemplateRequest(
        String name,
        DrawingTemplateConfigDto config,
        Boolean isDefaultForTool
) {
    public DrawingTemplateService.UpdateTemplateCommand toCommand() {
        return new DrawingTemplateService.UpdateTemplateCommand(name, config);
    }
}
