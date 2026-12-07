package com.kestrel.drawing.api;

import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateService;

public record UpdateDrawingTemplateRequest(
        String name,
        DrawingTemplateConfigDto config
) {
    public DrawingTemplateService.UpdateTemplateCommand toCommand() {
        return new DrawingTemplateService.UpdateTemplateCommand(name, config);
    }
}
