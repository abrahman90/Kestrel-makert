package com.kestrel.layout.api;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.layout.application.ChartLayoutService;
import com.kestrel.layout.application.ChartLayoutView;
import com.kestrel.layout.application.CreatedLayoutShareView;
import com.kestrel.layout.application.LayoutShareService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/layouts")
@RequiredArgsConstructor
@Tag(name = "Chart Layouts", description = "Per-user saved chart layouts and read-only share links")
public class ChartLayoutController {

    private final ChartLayoutService chartLayoutService;
    private final LayoutShareService layoutShareService;

    @GetMapping
    @Operation(summary = "List authenticated user's chart layouts (creates default lazily and migrates unassigned drawings once)")
    public List<ChartLayoutSummaryResponse> listLayouts() {
        return chartLayoutService.listLayouts().stream()
                .map(ChartLayoutSummaryResponse::from)
                .toList();
    }

    @GetMapping("/last-opened")
    @Operation(summary = "Get authenticated user's last-opened chart layout id")
    public LastOpenedLayoutDto getLastOpened() {
        return new LastOpenedLayoutDto(chartLayoutService.getLastOpenedLayoutId());
    }

    @PutMapping("/last-opened")
    @Operation(summary = "Set authenticated user's last-opened chart layout id")
    public LastOpenedLayoutDto setLastOpened(@Valid @RequestBody LastOpenedLayoutDto request) {
        return new LastOpenedLayoutDto(chartLayoutService.setLastOpenedLayoutId(request.layoutId()));
    }

    @GetMapping("/{id}")
    @Operation(summary = "Get a single owned chart layout including its full data payload")
    public ResponseEntity<ChartLayoutResponse> getLayout(@PathVariable("id") UUID id) {
        ChartLayoutView view = chartLayoutService.getLayout(id);
        return ResponseEntity.ok()
                .eTag(formatETag(view.version()))
                .body(ChartLayoutResponse.from(view));
    }

    @PostMapping
    @Operation(summary = "Create a new chart layout")
    public ResponseEntity<ChartLayoutResponse> createLayout(@Valid @RequestBody CreateLayoutRequest request) {
        ChartLayoutView created = chartLayoutService.createLayout(
                request.name(),
                request.data(),
                request.autoSave()
        );
        return ResponseEntity.status(HttpStatus.CREATED)
                .eTag(formatETag(created.version()))
                .body(ChartLayoutResponse.from(created));
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Update an owned chart layout (requires current version via If-Match or version field; 409 on conflict)")
    public ResponseEntity<ChartLayoutResponse> updateLayout(
            @PathVariable("id") UUID id,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody UpdateLayoutRequest request) {
        Long expectedVersion = resolveExpectedVersion(ifMatch, request.version());
        ChartLayoutView updated = chartLayoutService.updateLayout(
                id,
                request.name(),
                request.data(),
                request.autoSave(),
                expectedVersion
        );
        return ResponseEntity.ok()
                .eTag(formatETag(updated.version()))
                .body(ChartLayoutResponse.from(updated));
    }

    @PostMapping("/{id}/copy")
    @Operation(summary = "Copy an owned chart layout and duplicate all of its drawings")
    public ResponseEntity<ChartLayoutResponse> copyLayout(
            @PathVariable("id") UUID id,
            @Valid @RequestBody(required = false) CopyLayoutRequest request) {
        String optionalName = request != null ? request.name() : null;
        ChartLayoutView copied = chartLayoutService.copyLayout(id, optionalName);
        return ResponseEntity.status(HttpStatus.CREATED)
                .eTag(formatETag(copied.version()))
                .body(ChartLayoutResponse.from(copied));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete an owned chart layout (cascades its drawings and share links)")
    public void deleteLayout(@PathVariable("id") UUID id) {
        chartLayoutService.deleteLayout(id);
    }

    @PostMapping("/{id}/shares")
    @Operation(summary = "Create a read-only share link for an owned layout (token returned once)")
    public ResponseEntity<CreatedLayoutShareResponse> createShare(
            @PathVariable("id") UUID id,
            @RequestBody(required = false) CreateLayoutShareRequest request) {
        CreatedLayoutShareView created = layoutShareService.createShare(
                id,
                request != null ? request.expiresAt() : null,
                request != null && Boolean.TRUE.equals(request.snapshot())
        );
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(CreatedLayoutShareResponse.from(created));
    }

    @GetMapping("/{id}/shares")
    @Operation(summary = "List share links for an owned layout (without tokens)")
    public List<LayoutShareResponse> listShares(@PathVariable("id") UUID id) {
        return layoutShareService.listShares(id).stream()
                .map(LayoutShareResponse::from)
                .toList();
    }

    @DeleteMapping("/{id}/shares/{shareId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Revoke an active share link for an owned layout")
    public void revokeShare(@PathVariable("id") UUID id, @PathVariable("shareId") UUID shareId) {
        layoutShareService.revokeShare(id, shareId);
    }

    private static String formatETag(long version) {
        return "\"" + version + "\"";
    }

    private static Long resolveExpectedVersion(String ifMatch, Long bodyVersion) {
        if (ifMatch == null || ifMatch.isBlank()) {
            return bodyVersion;
        }
        String trimmed = ifMatch.trim();
        if (trimmed.startsWith("W/")) {
            trimmed = trimmed.substring(2).trim();
        }
        if (trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length() >= 2) {
            trimmed = trimmed.substring(1, trimmed.length() - 1).trim();
        }
        try {
            long parsed = Long.parseLong(trimmed);
            if (parsed < 0) {
                throw KestrelException.badRequest("INVALID_IF_MATCH", "If-Match version must be non-negative");
            }
            return parsed;
        } catch (NumberFormatException ex) {
            throw KestrelException.badRequest("INVALID_IF_MATCH", "Invalid If-Match header format: " + ifMatch);
        }
    }
}
