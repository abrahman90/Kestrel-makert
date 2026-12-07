package com.kestrel.drawing.application;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import org.springframework.stereotype.Component;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Application-level drawing tool allow-list synchronized with {@code src/data/drawingToolsCatalog.ts}.
 * Because {@code drawings.tool_type} has NO database CHECK constraint, adding a new tool requires
 * zero Flyway migrations: either add an entry below or list it in {@code kestrel.drawings.extra-allowed-tools}.
 */
@Component
public class DrawingToolCatalog {

    public enum PointRule {
        EXACT_1(1, 1),
        EXACT_2(2, 2),
        EXACT_3(3, 3),
        FREEHAND(2, -1),
        POLY(2, -1);

        private final int minPoints;
        private final int fixedMaxPoints;

        PointRule(int minPoints, int fixedMaxPoints) {
            this.minPoints = minPoints;
            this.fixedMaxPoints = fixedMaxPoints;
        }

        public int minPoints() {
            return minPoints;
        }

        public int maxPoints(int configuredPolyMax) {
            return fixedMaxPoints > 0 ? fixedMaxPoints : configuredPolyMax;
        }
    }

    public record ToolSpec(String id, String category, PointRule pointRule) {
    }

    private static final Map<String, ToolSpec> BUILT_IN_TOOLS;

    static {
        Map<String, ToolSpec> m = new LinkedHashMap<>();
        // Category A: Lines (9)
        reg(m, "trendline", "lines", PointRule.EXACT_2);
        reg(m, "ray", "lines", PointRule.EXACT_2);
        reg(m, "info_line", "lines", PointRule.EXACT_2);
        reg(m, "extended_line", "lines", PointRule.EXACT_2);
        reg(m, "trend_angle", "lines", PointRule.EXACT_2);
        reg(m, "horizontal", "lines", PointRule.EXACT_1);
        reg(m, "horizontal_ray", "lines", PointRule.EXACT_1);
        reg(m, "vertical", "lines", PointRule.EXACT_1);
        reg(m, "cross_line", "lines", PointRule.EXACT_1);

        // Category B: Channels (4)
        reg(m, "parallel_channel", "channels", PointRule.EXACT_3);
        reg(m, "regression_trend", "channels", PointRule.EXACT_2);
        reg(m, "flat_top_bottom", "channels", PointRule.EXACT_3);
        reg(m, "disjoint_channel", "channels", PointRule.EXACT_3);

        // Category C: Pitchforks (3)
        reg(m, "pitchfork", "pitchforks", PointRule.EXACT_3);
        reg(m, "schiff_pitchfork", "pitchforks", PointRule.EXACT_3);
        reg(m, "modified_schiff_pitchfork", "pitchforks", PointRule.EXACT_3);

        // Category D: Fibonacci Tools (10)
        reg(m, "fibonacci", "fibonacci", PointRule.EXACT_2);
        reg(m, "fib_extension", "fibonacci", PointRule.EXACT_3);
        reg(m, "fib_channel", "fibonacci", PointRule.EXACT_3);
        reg(m, "fib_time_zone", "fibonacci", PointRule.EXACT_2);
        reg(m, "fib_speed_resistance", "fibonacci", PointRule.EXACT_2);
        reg(m, "trend_fib_time", "fibonacci", PointRule.EXACT_3);
        reg(m, "fib_circles", "fibonacci", PointRule.EXACT_2);
        reg(m, "fib_spirals", "fibonacci", PointRule.EXACT_2);
        reg(m, "fib_wedge", "fibonacci", PointRule.EXACT_2);
        reg(m, "fib_fan", "fibonacci", PointRule.EXACT_2);

        // Category E: Gann Tools (3)
        reg(m, "gann_box", "gann", PointRule.EXACT_2);
        reg(m, "gann_square", "gann", PointRule.EXACT_2);
        reg(m, "gann_square_fixed", "gann", PointRule.EXACT_2);

        // Category F: Forecasting & Measurement (6)
        reg(m, "long_position", "forecasting", PointRule.EXACT_2);
        reg(m, "short_position", "forecasting", PointRule.EXACT_2);
        reg(m, "bar_pattern", "forecasting", PointRule.EXACT_2);
        reg(m, "ghost_feed", "forecasting", PointRule.EXACT_2);
        reg(m, "projection", "forecasting", PointRule.EXACT_3);
        reg(m, "date_price_range", "forecasting", PointRule.EXACT_2);

        // Category G: Volume-Based Tools (3)
        reg(m, "anchored_vwap", "volume", PointRule.EXACT_1);
        reg(m, "fixed_range_vp", "volume", PointRule.EXACT_2);
        reg(m, "anchored_vp", "volume", PointRule.EXACT_1);

        // Category H: Measurement Tools (3)
        reg(m, "price_range", "measurement", PointRule.EXACT_2);
        reg(m, "date_range", "measurement", PointRule.EXACT_2);
        reg(m, "measure", "measurement", PointRule.EXACT_2);

        // Category I: Geometric Shapes (14)
        reg(m, "brush", "shapes", PointRule.FREEHAND);
        reg(m, "highlighter", "shapes", PointRule.FREEHAND);
        reg(m, "arrow_marker", "shapes", PointRule.EXACT_2);
        reg(m, "arrow", "shapes", PointRule.EXACT_2);
        reg(m, "arrow_up", "shapes", PointRule.EXACT_1);
        reg(m, "arrow_down", "shapes", PointRule.EXACT_1);
        reg(m, "rectangle", "shapes", PointRule.EXACT_2);
        reg(m, "rotated_rectangle", "shapes", PointRule.EXACT_3);
        reg(m, "path", "shapes", PointRule.POLY);
        reg(m, "circle", "shapes", PointRule.EXACT_2);
        reg(m, "ellipse", "shapes", PointRule.EXACT_2);
        reg(m, "polyline", "shapes", PointRule.POLY);
        reg(m, "triangle", "shapes", PointRule.EXACT_3);
        reg(m, "arc", "shapes", PointRule.EXACT_3);

        // Category J: Annotation & Text Tools (11)
        reg(m, "text", "annotations", PointRule.EXACT_1);
        reg(m, "note", "annotations", PointRule.EXACT_1);
        reg(m, "price_note", "annotations", PointRule.EXACT_2);
        reg(m, "pin", "annotations", PointRule.EXACT_1);
        reg(m, "table", "annotations", PointRule.EXACT_1);
        reg(m, "callout", "annotations", PointRule.EXACT_2);
        reg(m, "comment", "annotations", PointRule.EXACT_1);
        reg(m, "price_label", "annotations", PointRule.EXACT_1);
        reg(m, "signpost", "annotations", PointRule.EXACT_1);
        reg(m, "flag_mark", "annotations", PointRule.EXACT_1);
        reg(m, "image", "annotations", PointRule.EXACT_1);

        BUILT_IN_TOOLS = Collections.unmodifiableMap(m);
    }

    private final KestrelProperties properties;

    public DrawingToolCatalog(KestrelProperties properties) {
        this.properties = properties;
    }

    private static void reg(Map<String, ToolSpec> map, String id, String category, PointRule rule) {
        map.put(id, new ToolSpec(id, category, rule));
    }

    public Optional<ToolSpec> findTool(String toolId) {
        if (toolId == null || toolId.isBlank() || "cursor".equals(toolId)) {
            return Optional.empty();
        }
        ToolSpec builtIn = BUILT_IN_TOOLS.get(toolId);
        if (builtIn != null) {
            return Optional.of(builtIn);
        }
        List<String> extras = properties.getDrawings().getExtraAllowedTools();
        if (extras != null && extras.contains(toolId)) {
            return Optional.of(new ToolSpec(toolId, "annotations", PointRule.POLY));
        }
        return Optional.empty();
    }

    public ToolSpec requireTool(String toolId) {
        return findTool(toolId)
                .orElseThrow(() -> KestrelException.badRequest(
                        "INVALID_DRAWING_TOOL", "Unsupported drawing tool: " + toolId));
    }

    public String categoryFor(String toolId) {
        return findTool(toolId).map(ToolSpec::category).orElse("lines");
    }

    public int builtInToolCount() {
        return BUILT_IN_TOOLS.size();
    }
}
