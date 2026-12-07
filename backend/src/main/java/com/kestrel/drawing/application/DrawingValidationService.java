package com.kestrel.drawing.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.Timeframe;
import com.kestrel.drawing.domain.DrawingPoint;
import com.kestrel.drawing.domain.DrawingPointValidator;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class DrawingValidationService {

    private static final Set<String> ALLOWED_LINE_STYLES = Set.of("solid", "dashed", "dotted");
    private static final Set<String> ALLOWED_TEXT_ALIGNS = Set.of("left", "center", "right");
    private static final Pattern UPLOAD_ID_PATTERN = Pattern.compile("^[a-zA-Z0-9_-]{8,128}$");
    private static final Pattern BASE64_DATA_URI = Pattern.compile("(?i)^data:[a-z0-9.+-]+/[a-z0-9.+-]+;base64,.*");
    private static final Pattern RAW_BASE64_BLOB = Pattern.compile("^[A-Za-z0-9+/=\\r\\n]{256,}$");

    private static final int MAX_TABLE_ROWS = 50;
    private static final int MAX_TABLE_COLS = 20;
    private static final int MAX_TABLE_CELL_LEN = 200;

    private final DrawingToolCatalog toolCatalog;
    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;

    public DrawingToolCatalog.ToolSpec validateTool(String tool) {
        return toolCatalog.requireTool(tool);
    }

    public List<DrawingPoint> validateAndConvertPoints(DrawingToolCatalog.ToolSpec spec, List<DrawingPointDto> pointDtos) {
        if (pointDtos == null || pointDtos.isEmpty()) {
            throw KestrelException.badRequest("INVALID_DRAWING_POINTS", "Drawing must include at least one point");
        }
        int min = spec.pointRule().minPoints();
        int max = spec.pointRule().maxPoints(Math.max(2, properties.getDrawings().getMaxPolyPoints()));
        if (pointDtos.size() < min || pointDtos.size() > max) {
            throw KestrelException.badRequest(
                    "INVALID_POINT_COUNT",
                    "Tool '" + spec.id() + "' requires between " + min + " and " + max
                            + " points (received " + pointDtos.size() + ")");
        }

        List<DrawingPoint> points = new ArrayList<>(pointDtos.size());
        for (DrawingPointDto dto : pointDtos) {
            if (dto == null) {
                throw KestrelException.badRequest("INVALID_DRAWING_POINTS", "Drawing point must not be null");
            }
            points.add(new DrawingPoint(dto.time(), dto.price(), dto.index()));
        }
        try {
            DrawingPointValidator.validatePoints(points);
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_DRAWING_POINTS", ex.getMessage());
        }
        return points;
    }

    public List<String> validateVisibleIntervals(List<String> intervals) {
        if (intervals == null) {
            return null;
        }
        List<String> validated = new ArrayList<>(intervals.size());
        for (String tf : intervals) {
            try {
                Timeframe parsed = Timeframe.fromCode(tf);
                if (!validated.contains(parsed.getCode())) {
                    validated.add(parsed.getCode());
                }
            } catch (IllegalArgumentException ex) {
                throw KestrelException.badRequest("INVALID_TIMEFRAME", "Invalid visibleInterval: " + tf);
            }
        }
        return validated;
    }

    public void validateStyleFields(
            String color,
            Double lineWidth,
            String lineStyle,
            Double opacity,
            Double fillOpacity,
            Integer fontSize,
            String textAlign) {
        if (color != null && color.length() > 32) {
            throw KestrelException.badRequest("INVALID_STYLE", "color exceeds maximum length");
        }
        if (lineWidth != null && (lineWidth < 0.5 || lineWidth > 20.0)) {
            throw KestrelException.badRequest("INVALID_STYLE", "lineWidth must be between 0.5 and 20");
        }
        if (lineStyle != null && !ALLOWED_LINE_STYLES.contains(lineStyle)) {
            throw KestrelException.badRequest("INVALID_STYLE", "lineStyle must be one of solid, dashed, dotted");
        }
        if (opacity != null && (opacity < 0.1 || opacity > 1.0)) {
            throw KestrelException.badRequest("INVALID_STYLE", "opacity must be between 0.1 and 1.0");
        }
        if (fillOpacity != null && (fillOpacity < 0.0 || fillOpacity > 1.0)) {
            throw KestrelException.badRequest("INVALID_STYLE", "fillOpacity must be between 0.0 and 1.0");
        }
        if (fontSize != null && (fontSize < 6 || fontSize > 96)) {
            throw KestrelException.badRequest("INVALID_STYLE", "fontSize must be between 6 and 96");
        }
        if (textAlign != null && !ALLOWED_TEXT_ALIGNS.contains(textAlign)) {
            throw KestrelException.badRequest("INVALID_STYLE", "textAlign must be one of left, center, right");
        }
    }

    public String sanitizeSingleLine(String value, int maxLen, String defaultValue) {
        if (value == null) {
            return defaultValue;
        }
        String stripped = value.replaceAll("[\\p{Cntrl}]", "").trim();
        if (stripped.isEmpty()) {
            return defaultValue;
        }
        if (stripped.length() > maxLen) {
            throw KestrelException.badRequest("TEXT_TOO_LONG", "Text exceeds maximum length of " + maxLen);
        }
        return stripped;
    }

    public String sanitizeMultilineText(String value) {
        if (value == null) {
            return null;
        }
        // Strip ASCII control characters except newline (\n) and tab (\t)
        String stripped = value.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]", "").trim();
        int maxLen = Math.max(100, properties.getDrawings().getMaxTextLength());
        if (stripped.length() > maxLen) {
            throw KestrelException.badRequest("TEXT_TOO_LONG", "Drawing text exceeds maximum length of " + maxLen);
        }
        return stripped;
    }

    /**
     * For {@code image} drawings, rejects base64 data URIs or raw base64 blobs and allows ONLY
     * an HTTP(S) URL or a safe upload identifier.
     */
    public String validateImageReference(String rawRef) {
        if (rawRef == null || rawRef.isBlank()) {
            throw KestrelException.badRequest(
                    "INVALID_IMAGE_REF", "Image drawings require a valid http(s) URL or upload ID");
        }
        String trimmed = rawRef.replaceAll("[\\p{Cntrl}]", "").trim();
        if (BASE64_DATA_URI.matcher(trimmed).matches()
                || trimmed.toLowerCase(Locale.ROOT).startsWith("data:")
                || RAW_BASE64_BLOB.matcher(trimmed).matches()) {
            throw KestrelException.badRequest(
                    "BASE64_IMAGE_NOT_ALLOWED",
                    "Base64 image payloads are not allowed; supply an image URL or upload ID");
        }
        if (trimmed.length() > 2048) {
            throw KestrelException.badRequest("INVALID_IMAGE_REF", "Image reference exceeds maximum length");
        }
        if (UPLOAD_ID_PATTERN.matcher(trimmed).matches()) {
            return trimmed;
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if (scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))
                    && uri.getHost() != null && !uri.getHost().isBlank()) {
                return trimmed;
            }
        } catch (IllegalArgumentException ignored) {
            // Fall through to rejection
        }
        throw KestrelException.badRequest(
                "INVALID_IMAGE_REF", "Image reference must be a valid http(s) URL or upload ID");
    }

    public List<List<String>> sanitizeTableRows(List<List<String>> rows) {
        if (rows == null) {
            return null;
        }
        if (rows.size() > MAX_TABLE_ROWS) {
            throw KestrelException.badRequest("INVALID_TABLE", "Table exceeds maximum of " + MAX_TABLE_ROWS + " rows");
        }
        List<List<String>> cleaned = new ArrayList<>(rows.size());
        for (List<String> row : rows) {
            if (row == null) {
                cleaned.add(List.of());
                continue;
            }
            if (row.size() > MAX_TABLE_COLS) {
                throw KestrelException.badRequest("INVALID_TABLE", "Table exceeds maximum of " + MAX_TABLE_COLS + " columns");
            }
            List<String> cleanedRow = new ArrayList<>(row.size());
            for (String cell : row) {
                String safe = cell == null ? "" : cell.replaceAll("[\\p{Cntrl}]", "").trim();
                if (safe.length() > MAX_TABLE_CELL_LEN) {
                    throw KestrelException.badRequest(
                            "INVALID_TABLE", "Table cell exceeds maximum length of " + MAX_TABLE_CELL_LEN);
                }
                cleanedRow.add(safe);
            }
            cleaned.add(cleanedRow);
        }
        return cleaned;
    }

    public void validateJsonSize(Object drawingPayload) {
        try {
            byte[] bytes = objectMapper.writeValueAsString(drawingPayload).getBytes(StandardCharsets.UTF_8);
            int maxBytes = Math.max(1024, properties.getDrawings().getMaxJsonBytes());
            if (bytes.length > maxBytes) {
                throw KestrelException.badRequest(
                        "DRAWING_TOO_LARGE",
                        "Drawing JSON size (" + bytes.length + " bytes) exceeds maximum of " + maxBytes + " bytes");
            }
        } catch (KestrelException ex) {
            throw ex;
        } catch (Exception ex) {
            throw KestrelException.badRequest("INVALID_DRAWING_PAYLOAD", "Could not serialize drawing payload");
        }
    }
}
