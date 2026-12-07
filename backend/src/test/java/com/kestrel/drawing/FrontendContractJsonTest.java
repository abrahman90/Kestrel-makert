package com.kestrel.drawing;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.kestrel.drawing.api.CreateDrawingRequest;
import com.kestrel.drawing.api.CreateDrawingTemplateRequest;
import com.kestrel.drawing.api.DrawingResponse;
import com.kestrel.drawing.api.DrawingTemplateResponse;
import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingTemplateConfigDto;
import com.kestrel.drawing.application.DrawingTemplateView;
import com.kestrel.drawing.application.DrawingView;
import com.kestrel.drawing.application.FibLevelDto;
import com.kestrel.drawing.application.PositionDataDto;
import com.kestrel.drawing.application.PositionStyleDto;
import com.kestrel.watchlist.api.WatchlistResponse;
import com.kestrel.watchlist.application.WatchlistView;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Verifies that serialized JSON field names match the TypeScript contracts in
 * {@code src/types/market.ts}: {@code WatchlistGroup}, {@code ChartDrawing},
 * {@code DrawingTemplate}, and {@code DrawingTemplateConfig}.
 */
class FrontendContractJsonTest {

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Test
    void watchlistResponseMatchesWatchlistGroupContract() throws Exception {
        UUID id = UUID.randomUUID();
        WatchlistResponse response = WatchlistResponse.from(
                new WatchlistView(id, "Macro Desk", List.of("EUR/USD", "BTC/USD", "NVDA")));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));
        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("name").asText()).isEqualTo("Macro Desk");
        assertThat(json.get("symbols")).hasSize(3);
        assertThat(json.get("symbols").get(0).asText()).isEqualTo("EUR/USD");
    }

    @Test
    void drawingResponseMatchesChartDrawingContract() throws Exception {
        UUID id = UUID.randomUUID();
        DrawingView view = new DrawingView(
                id,
                "BTC/USD",
                "fibonacci",
                "fibonacci",
                "Golden Pocket",
                "Default",
                List.of(
                        new DrawingPointDto(1764000000L, new BigDecimal("92000.00"), 10),
                        new DrawingPointDto(1764007200L, new BigDecimal("95000.00"), 18)
                ),
                "#F0B90B",
                "#F0B90B",
                0.16,
                "#D1D4DC",
                1.5,
                "solid",
                0.95,
                "Plus Jakarta Sans",
                12,
                "left",
                "#1E222D",
                "#2A2E39",
                false,
                true,
                true,
                List.of("1h", "4h", "1D"),
                false,
                "Key retracement",
                true,
                List.of(new FibLevelDto(0.618, true, "#2962FF")),
                List.of(List.of("Level", "Price"), List.of("0.618", "93146")),
                new PositionDataDto(92500, 96000, 91000, 1764000000L, 1764010000L, 10, 20, 1.5, "#089981", "#F23645", "#2962FF"),
                2L
        );

        JsonNode json = mapper.readTree(mapper.writeValueAsString(DrawingResponse.from(view)));

        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(json.get("tool").asText()).isEqualTo("fibonacci");
        assertThat(json.get("category").asText()).isEqualTo("fibonacci");
        assertThat(json.get("name").asText()).isEqualTo("Golden Pocket");
        assertThat(json.get("groupName").asText()).isEqualTo("Default");
        assertThat(json.get("points").get(0).get("time").asLong()).isEqualTo(1764000000L);
        assertThat(json.get("points").get(0).get("price").asDouble()).isEqualTo(92000.0);
        assertThat(json.get("points").get(0).get("index").asInt()).isEqualTo(10);
        assertThat(json.get("color").asText()).isEqualTo("#F0B90B");
        assertThat(json.get("fillColor").asText()).isEqualTo("#F0B90B");
        assertThat(json.get("fillOpacity").asDouble()).isEqualTo(0.16);
        assertThat(json.get("textColor").asText()).isEqualTo("#D1D4DC");
        assertThat(json.get("lineWidth").asDouble()).isEqualTo(1.5);
        assertThat(json.get("lineStyle").asText()).isEqualTo("solid");
        assertThat(json.get("opacity").asDouble()).isEqualTo(0.95);
        assertThat(json.get("extendLeft").asBoolean()).isFalse();
        assertThat(json.get("extendRight").asBoolean()).isTrue();
        assertThat(json.get("visible").asBoolean()).isTrue();
        assertThat(json.get("visibleIntervals").get(2).asText()).isEqualTo("1D");
        assertThat(json.get("locked").asBoolean()).isFalse();
        assertThat(json.get("showLabels").asBoolean()).isTrue();
        assertThat(json.get("fibLevels").get(0).get("ratio").asDouble()).isEqualTo(0.618);
        assertThat(json.get("tableRows").get(1).get(1).asText()).isEqualTo("93146");
        assertThat(json.get("positionData").get("entryPrice").asDouble()).isEqualTo(92500.0);
        assertThat(json.get("positionData").get("startTime").asLong()).isEqualTo(1764000000L);
        assertThat(json.get("version").asLong()).isEqualTo(2L);
    }

    @Test
    void drawingTemplateResponseMatchesDrawingTemplateContract() throws Exception {
        UUID id = UUID.fromString("10000000-0000-0000-0000-000000000006");
        DrawingTemplateConfigDto cfg = new DrawingTemplateConfigDto(
                "#089981", null, null, null, 1.5, "solid", 0.9,
                null, null, null, null, null, null, null, null, null,
                List.of("1h", "1D"),
                new PositionStyleDto("#089981", "#F23645", "#2962FF", 1.0)
        );
        DrawingTemplateResponse response = DrawingTemplateResponse.from(new DrawingTemplateView(
                id,
                "Institutional Long Setup",
                "long_position",
                "forecasting",
                true,
                true,
                Instant.parse("2026-01-10T00:00:00Z"),
                Instant.parse("2026-01-10T00:00:00Z"),
                cfg
        ));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));
        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("name").asText()).isEqualTo("Institutional Long Setup");
        assertThat(json.get("tool").asText()).isEqualTo("long_position");
        assertThat(json.get("category").asText()).isEqualTo("forecasting");
        assertThat(json.get("isSystemDefault").asBoolean()).isTrue();
        assertThat(json.get("isDefaultForTool").asBoolean()).isTrue();
        assertThat(json.get("createdAt").asText()).isEqualTo("2026-01-10T00:00:00Z");
        assertThat(json.get("updatedAt").asText()).isEqualTo("2026-01-10T00:00:00Z");
        assertThat(json.get("config").get("color").asText()).isEqualTo("#089981");
        assertThat(json.get("config").get("positionStyle").get("profitColor").asText()).isEqualTo("#089981");
        assertThat(json.get("config").get("visibleIntervals").get(0).asText()).isEqualTo("1h");
    }

    @Test
    void deserializesFrontendShapedCreateRequests() throws Exception {
        String drawingJson = """
                {
                  "symbol": "EUR/USD",
                  "tool": "trendline",
                  "name": "Channel Support",
                  "groupName": "FX Setups",
                  "points": [
                    {"time": 1764000000, "price": 1.0842},
                    {"time": 1764007200, "price": 1.0895, "index": 12}
                  ],
                  "color": "#2962FF",
                  "lineWidth": 2,
                  "lineStyle": "dashed",
                  "opacity": 0.9,
                  "extendRight": true,
                  "visible": true,
                  "visibleIntervals": ["15m", "1h", "4h"],
                  "locked": false
                }
                """;
        CreateDrawingRequest req = mapper.readValue(drawingJson, CreateDrawingRequest.class);
        assertThat(req.symbol()).isEqualTo("EUR/USD");
        assertThat(req.points()).hasSize(2);
        assertThat(req.points().get(0).time()).isEqualTo(1764000000L);

        String tplJson = """
                {
                  "name": "Desk Fib Preset",
                  "tool": "fibonacci",
                  "config": {
                    "color": "#F0B90B",
                    "lineWidth": 1.5,
                    "lineStyle": "solid",
                    "opacity": 0.95,
                    "showLabels": true,
                    "fibLevels": [
                      {"ratio": 0.618, "enabled": true, "color": "#2962FF"}
                    ]
                  }
                }
                """;
        CreateDrawingTemplateRequest tplReq = mapper.readValue(tplJson, CreateDrawingTemplateRequest.class);
        assertThat(tplReq.tool()).isEqualTo("fibonacci");
        assertThat(tplReq.config().fibLevels()).hasSize(1);
    }
}
