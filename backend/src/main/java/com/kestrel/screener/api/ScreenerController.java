package com.kestrel.screener.api;

import com.kestrel.screener.application.ScreenerService;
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

import java.util.UUID;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
@Tag(name = "Screener", description = "Multi-asset market screener and saved user presets")
public class ScreenerController {

    private final ScreenerService screenerService;

    @PostMapping("/screener/run")
    @Operation(summary = "Run the market screener against cached indicators and live quotes")
    public ScreenerRunResponse run(@RequestBody(required = false) ScreenerRunRequest request) {
        ScreenerRunRequest effective = request != null
                ? request
                : new ScreenerRunRequest("All", "", "", "", "", "All", "", "", "changePercent", "desc", 0, 20);
        return ScreenerRunResponse.from(screenerService.run(effective.toCommand()));
    }

    @GetMapping("/screener-presets")
    @Operation(summary = "List authenticated user's saved screener presets (paginated)")
    public ScreenerPresetPageResponse listPresets(
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ScreenerPresetPageResponse.from(screenerService.listPresets(page, size));
    }

    @PostMapping("/screener-presets")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a saved screener preset")
    public ScreenerPresetResponse createPreset(@Valid @RequestBody CreateScreenerPresetRequest request) {
        return ScreenerPresetResponse.from(screenerService.createPreset(request.toCommand()));
    }

    @PatchMapping("/screener-presets/{id}")
    @Operation(summary = "Update an owned screener preset")
    public ScreenerPresetResponse updatePreset(
            @PathVariable("id") UUID id,
            @Valid @RequestBody UpdateScreenerPresetRequest request) {
        return ScreenerPresetResponse.from(screenerService.updatePreset(id, request.toCommand()));
    }

    @DeleteMapping("/screener-presets/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete an owned screener preset")
    public void deletePreset(@PathVariable("id") UUID id) {
        screenerService.deletePreset(id);
    }
}
