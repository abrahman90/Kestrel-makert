package com.kestrel.drawing.api;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.drawing.application.DrawingService;
import com.kestrel.drawing.application.DrawingView;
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
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/drawings")
@RequiredArgsConstructor
@Tag(name = "Drawings", description = "Chart drawings anchored by epoch-second timestamps with optimistic locking")
public class DrawingController {

    private final DrawingService drawingService;

    @GetMapping
    @Operation(summary = "List authenticated user's drawings for a symbol (optionally scoped to a layoutId)")
    public List<DrawingResponse> listBySymbol(
            @RequestParam("symbol") String symbol,
            @RequestParam(value = "layoutId", required = false) UUID layoutId) {
        return drawingService.listBySymbol(symbol, layoutId).stream()
                .map(DrawingResponse::from)
                .toList();
    }

    @PostMapping
    @Operation(summary = "Create a new chart drawing")
    public ResponseEntity<DrawingResponse> create(@Valid @RequestBody CreateDrawingRequest request) {
        DrawingView created = drawingService.create(request.toCommand());
        return ResponseEntity.status(HttpStatus.CREATED)
                .eTag(formatETag(created.version()))
                .body(DrawingResponse.from(created));
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Partially update an owned drawing (supports optimistic locking via If-Match or version)")
    public ResponseEntity<DrawingResponse> update(
            @PathVariable("id") UUID id,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody UpdateDrawingRequest request) {
        Long expectedVersion = resolveExpectedVersion(ifMatch, request.version());
        DrawingView updated = drawingService.update(id, request.toCommand(expectedVersion));
        return ResponseEntity.ok()
                .eTag(formatETag(updated.version()))
                .body(DrawingResponse.from(updated));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete an owned drawing")
    public void delete(@PathVariable("id") UUID id) {
        drawingService.delete(id);
    }

    @PostMapping("/bulk")
    @Operation(summary = "Atomically create, update, and delete drawings in a single transaction")
    public BulkDrawingsResponse bulk(@Valid @RequestBody BulkDrawingsRequest request) {
        return BulkDrawingsResponse.from(drawingService.bulk(request.toCommand()));
    }

    private static String formatETag(Long version) {
        long v = version == null ? 0L : version;
        return "\"" + v + "\"";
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
