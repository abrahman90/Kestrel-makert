package com.kestrel.alert.api;

import com.kestrel.alert.application.AlertService;
import com.kestrel.alert.application.AlertView;
import com.kestrel.common.exception.KestrelException;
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
@RequestMapping("/api/v1/alerts")
@RequiredArgsConstructor
@Tag(name = "Alerts", description = "Real-time price alert management with optimistic locking")
public class AlertController {

    private final AlertService alertService;

    @GetMapping
    @Operation(summary = "List authenticated user's price alerts (optionally filtered by status)")
    public List<AlertResponse> list(@RequestParam(value = "status", required = false) String status) {
        return alertService.list(status).stream()
                .map(AlertResponse::from)
                .toList();
    }

    @PostMapping
    @Operation(summary = "Create a new price alert")
    public ResponseEntity<AlertResponse> create(@Valid @RequestBody CreateAlertRequest request) {
        AlertView created = alertService.create(request.toCommand());
        return ResponseEntity.status(HttpStatus.CREATED)
                .eTag(formatETag(created.version()))
                .body(AlertResponse.from(created));
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Update an owned active alert (supports optimistic locking via If-Match or version)")
    public ResponseEntity<AlertResponse> update(
            @PathVariable("id") UUID id,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody UpdateAlertRequest request) {
        Long expectedVersion = resolveExpectedVersion(ifMatch, request.version());
        AlertView updated = alertService.update(id, request.toCommand(expectedVersion));
        return ResponseEntity.ok()
                .eTag(formatETag(updated.version()))
                .body(AlertResponse.from(updated));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Delete an owned alert")
    public void delete(@PathVariable("id") UUID id) {
        alertService.delete(id);
    }

    @PostMapping("/{id}/cancel")
    @Operation(summary = "Cancel an owned active alert")
    public ResponseEntity<AlertResponse> cancel(@PathVariable("id") UUID id) {
        AlertView cancelled = alertService.cancel(id);
        return ResponseEntity.ok()
                .eTag(formatETag(cancelled.version()))
                .body(AlertResponse.from(cancelled));
    }

    @PostMapping("/{id}/reactivate")
    @Operation(summary = "Reactivate a Triggered or Expired alert with a new future expiry")
    public ResponseEntity<AlertResponse> reactivate(
            @PathVariable("id") UUID id,
            @Valid @RequestBody ReactivateAlertRequest request) {
        AlertView reactivated = alertService.reactivate(id, request.expiresAt());
        return ResponseEntity.ok()
                .eTag(formatETag(reactivated.version()))
                .body(AlertResponse.from(reactivated));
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
