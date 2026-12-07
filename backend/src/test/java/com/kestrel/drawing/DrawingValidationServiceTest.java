package com.kestrel.drawing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingToolCatalog;
import com.kestrel.drawing.application.DrawingValidationService;
import com.kestrel.drawing.domain.DrawingPoint;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class DrawingValidationServiceTest {

    private KestrelProperties properties;
    private DrawingToolCatalog catalog;
    private DrawingValidationService validationService;

    @BeforeEach
    void setUp() {
        properties = new KestrelProperties();
        catalog = new DrawingToolCatalog(properties);
        validationService = new DrawingValidationService(catalog, properties, new ObjectMapper().findAndRegisterModules());
    }

    @Test
    void supportsAll66FrontendToolsAndRejectsCursorOrUnknownTools() {
        assertThat(catalog.builtInToolCount()).isEqualTo(66);

        assertThat(validationService.validateTool("trendline").category()).isEqualTo("lines");
        assertThat(validationService.validateTool("parallel_channel").category()).isEqualTo("channels");
        assertThat(validationService.validateTool("modified_schiff_pitchfork").category()).isEqualTo("pitchforks");
        assertThat(validationService.validateTool("fib_speed_resistance").category()).isEqualTo("fibonacci");
        assertThat(validationService.validateTool("gann_square_fixed").category()).isEqualTo("gann");
        assertThat(validationService.validateTool("long_position").category()).isEqualTo("forecasting");
        assertThat(validationService.validateTool("anchored_vwap").category()).isEqualTo("volume");
        assertThat(validationService.validateTool("measure").category()).isEqualTo("measurement");
        assertThat(validationService.validateTool("rotated_rectangle").category()).isEqualTo("shapes");
        assertThat(validationService.validateTool("image").category()).isEqualTo("annotations");

        assertThatThrownBy(() -> validationService.validateTool("cursor"))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_DRAWING_TOOL");

        assertThatThrownBy(() -> validationService.validateTool("custom_unregistered_tool"))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_DRAWING_TOOL");
    }

    @Test
    void extraAllowedToolsPropertyAllowsNewToolsWithoutMigration() {
        properties.getDrawings().setExtraAllowedTools(List.of("elliott_wave_custom"));

        DrawingToolCatalog.ToolSpec spec = validationService.validateTool("elliott_wave_custom");
        assertThat(spec.id()).isEqualTo("elliott_wave_custom");
        assertThat(spec.pointRule()).isEqualTo(DrawingToolCatalog.PointRule.POLY);
    }

    @Test
    void enforcesPointCountsAndRequiresEpochSecondTime() {
        DrawingToolCatalog.ToolSpec trendline = validationService.validateTool("trendline");
        List<DrawingPoint> valid = validationService.validateAndConvertPoints(trendline, List.of(
                new DrawingPointDto(1764000000L, new BigDecimal("1.0850"), null),
                new DrawingPointDto(1764003600L, new BigDecimal("1.0910"), 42)
        ));
        assertThat(valid).hasSize(2);
        assertThat(valid.get(0).time()).isEqualTo(1764000000L);
        assertThat(valid.get(0).index()).isNull();
        assertThat(valid.get(1).index()).isEqualTo(42);

        // Missing time -> rejected
        assertThatThrownBy(() -> validationService.validateAndConvertPoints(trendline, List.of(
                new DrawingPointDto(null, new BigDecimal("1.0850"), 10),
                new DrawingPointDto(1764003600L, new BigDecimal("1.0910"), 20)
        )))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_DRAWING_POINTS");

        // Wrong point count for trendline (needs exactly 2)
        assertThatThrownBy(() -> validationService.validateAndConvertPoints(trendline, List.of(
                new DrawingPointDto(1764000000L, new BigDecimal("1.0850"), null)
        )))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_POINT_COUNT");

        // Polyline respects maxPolyPoints (500 ok, 501 rejected)
        DrawingToolCatalog.ToolSpec polyline = validationService.validateTool("polyline");
        List<DrawingPointDto> maxPoints = new ArrayList<>();
        for (int i = 0; i < 500; i++) {
            maxPoints.add(new DrawingPointDto(1764000000L + i * 60L, BigDecimal.valueOf(100 + i), null));
        }
        assertThat(validationService.validateAndConvertPoints(polyline, maxPoints)).hasSize(500);

        maxPoints.add(new DrawingPointDto(1764099999L, BigDecimal.valueOf(600), null));
        assertThatThrownBy(() -> validationService.validateAndConvertPoints(polyline, maxPoints))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_POINT_COUNT");
    }

    @Test
    void validatesVisibleIntervalsCaseSensitively() {
        List<String> valid = validationService.validateVisibleIntervals(List.of("1m", "1h", "1D", "1M", "1h"));
        assertThat(valid).containsExactly("1m", "1h", "1D", "1M");

        assertThatThrownBy(() -> validationService.validateVisibleIntervals(List.of("1H")))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_TIMEFRAME");
    }

    @Test
    void rejectsBase64ImagePayloadsAndAllowsUrlsOrUploadIds() {
        assertThat(validationService.validateImageReference("https://cdn.kestrel.test/charts/img1.png"))
                .isEqualTo("https://cdn.kestrel.test/charts/img1.png");
        assertThat(validationService.validateImageReference("upload_9f8e7d6c5b4a"))
                .isEqualTo("upload_9f8e7d6c5b4a");

        assertThatThrownBy(() -> validationService.validateImageReference(
                "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"))
                .isInstanceOf(KestrelException.class)
                .satisfies(ex -> {
                    KestrelException ke = (KestrelException) ex;
                    assertThat(ke.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(ke.getCode()).isEqualTo("BASE64_IMAGE_NOT_ALLOWED");
                });

        String rawBase64 = "A".repeat(300) + "==";
        assertThatThrownBy(() -> validationService.validateImageReference(rawBase64))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("BASE64_IMAGE_NOT_ALLOWED");

        assertThatThrownBy(() -> validationService.validateImageReference("javascript:alert(1)"))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("INVALID_IMAGE_REF");
    }

    @Test
    void sanitizesTextAndEnforcesJsonSizeCap() {
        assertThat(validationService.sanitizeMultilineText("Breakout\u0000\u0007\nTarget 1.10"))
                .isEqualTo("Breakout\nTarget 1.10");

        properties.getDrawings().setMaxJsonBytes(2048);
        Map<String, Object> oversized = Map.of("payload", "x".repeat(3000));
        assertThatThrownBy(() -> validationService.validateJsonSize(oversized))
                .isInstanceOf(KestrelException.class)
                .extracting(ex -> ((KestrelException) ex).getCode())
                .isEqualTo("DRAWING_TOO_LARGE");
    }
}
