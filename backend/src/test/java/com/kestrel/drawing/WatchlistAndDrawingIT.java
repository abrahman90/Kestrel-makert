package com.kestrel.drawing;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.drawing.domain.DrawingTemplateEntity;
import com.kestrel.drawing.domain.DrawingTemplateRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@Testcontainers
@TestPropertySource(properties = {
        "spring.autoconfigure.exclude="
                + "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration,"
                + "org.springframework.boot.data.redis.autoconfigure.DataRedisRepositoriesAutoConfiguration,"
                + "org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration",
        "kestrel.security.jwt.secret=test-jwt-secret-key-at-least-32-bytes-long-for-hs256!",
        "kestrel.rate-limit.auth-requests-per-minute=100",
        "kestrel.request-limits.max-default-body-bytes=16384",
        "kestrel.request-limits.max-bulk-body-bytes=1048576",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=false"
})
class WatchlistAndDrawingIT {

    private static final UUID SYS_STD_TRENDLINE_ID =
            UUID.fromString("10000000-0000-0000-0000-000000000001");
    private static final UUID SYS_GOLD_TRENDLINE_ID =
            UUID.fromString("10000000-0000-0000-0000-000000000002");

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_step7_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RateLimitFilter rateLimitFilter;

    @Autowired
    private DrawingTemplateRepository templateRepository;

    @Autowired
    private com.kestrel.user.application.UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @BeforeEach
    void resetRateLimits() {
        rateLimitFilter.clearBuckets();
    }

    @Test
    void watchlistCrudOrderedReplaceUnknownSymbolErrorAndOwnershipIsolation() throws Exception {
        String tokenA = registerAndGetToken("wl-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("wl-b-" + UUID.randomUUID() + "@kestrel.test");

        // Create watchlist
        MvcResult createRes = mockMvc.perform(post("/api/v1/watchlists")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "Core Macro",
                                "symbols", List.of("BTC/USD", "EUR/USD")
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Core Macro"))
                .andExpect(jsonPath("$.symbols[0]").value("BTC/USD"))
                .andExpect(jsonPath("$.symbols[1]").value("EUR/USD"))
                .andReturn();

        String wlId = objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText();

        // Duplicate name (case-insensitive) -> 409
        mockMvc.perform(post("/api/v1/watchlists")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "core macro"))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("WATCHLIST_NAME_EXISTS"));

        // Replace items with unknown symbols -> 400 listing bad symbols in details
        mockMvc.perform(put("/api/v1/watchlists/" + wlId + "/items")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbols", List.of("BTC/USD", "FAKE/USD", "BOGUS")
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UNKNOWN_SYMBOLS"))
                .andExpect(jsonPath("$.details[0]").value("FAKE/USD"))
                .andExpect(jsonPath("$.details[1]").value("BOGUS"));

        // Replace items with valid ordered symbols
        mockMvc.perform(put("/api/v1/watchlists/" + wlId + "/items")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbols", List.of("NVDA", "XAU/USD", "EUR/USD")
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.symbols[0]").value("NVDA"))
                .andExpect(jsonPath("$.symbols[1]").value("XAU/USD"))
                .andExpect(jsonPath("$.symbols[2]").value("EUR/USD"));

        // Ownership isolation: User B gets 404 (NOT 403) and sees empty list
        mockMvc.perform(get("/api/v1/watchlists")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        mockMvc.perform(patch("/api/v1/watchlists/" + wlId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Stolen"))))
                .andExpect(status().isNotFound());

        mockMvc.perform(put("/api/v1/watchlists/" + wlId + "/items")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("symbols", List.of("BTC/USD")))))
                .andExpect(status().isNotFound());

        mockMvc.perform(delete("/api/v1/watchlists/" + wlId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // User A renames & deletes
        mockMvc.perform(patch("/api/v1/watchlists/" + wlId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Renamed Desk"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Renamed Desk"));

        mockMvc.perform(delete("/api/v1/watchlists/" + wlId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNoContent());
    }

    @Test
    void drawingCrudOptimisticLockingBase64RejectionOwnership404AndBodySizeLimit() throws Exception {
        String tokenA = registerAndGetToken("drw-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("drw-b-" + UUID.randomUUID() + "@kestrel.test");

        // Missing epoch-second time in point -> 400
        mockMvc.perform(post("/api/v1/drawings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "BTC/USD",
                                "tool", "horizontal",
                                "points", List.of(Map.of("index", 10, "price", 94000.0))
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_DRAWING_POINTS"));

        // Base64 image payload rejected -> 400
        mockMvc.perform(post("/api/v1/drawings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "BTC/USD",
                                "tool", "image",
                                "points", List.of(Map.of("time", 1764000000L, "price", 94000.0)),
                                "text", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BASE64_IMAGE_NOT_ALLOWED"));

        // Valid image URL accepted
        mockMvc.perform(post("/api/v1/drawings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "BTC/USD",
                                "tool", "image",
                                "points", List.of(Map.of("time", 1764000000L, "price", 94000.0)),
                                "text", "https://cdn.kestrel.test/charts/setup.png"
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.text").value("https://cdn.kestrel.test/charts/setup.png"));

        // Create trendline -> version 0 + ETag "0"
        MvcResult createRes = mockMvc.perform(post("/api/v1/drawings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "symbol", "EUR/USD",
                                "tool", "trendline",
                                "name", "Support Line",
                                "points", List.of(
                                        Map.of("time", 1764000000L, "price", 1.0840),
                                        Map.of("time", 1764007200L, "price", 1.0890)
                                ),
                                "color", "#2962FF",
                                "lineWidth", 2.0,
                                "lineStyle", "solid",
                                "opacity", 1.0
                        ))))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.category").value("lines"))
                .andReturn();

        String drawingId = objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText();

        // Update with matching If-Match: "0" -> succeeds and increments version to 1
        mockMvc.perform(patch("/api/v1/drawings/" + drawingId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Updated Support"))))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.name").value("Updated Support"));

        // Concurrent/stale PATCH with old If-Match: "0" -> 409 OPTIMISTIC_LOCK_CONFLICT
        mockMvc.perform(patch("/api/v1/drawings/" + drawingId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header(HttpHeaders.IF_MATCH, "\"0\"")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Stale Write"))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("OPTIMISTIC_LOCK_CONFLICT"));

        // Concurrent/stale PATCH with old body version -> 409 OPTIMISTIC_LOCK_CONFLICT
        mockMvc.perform(patch("/api/v1/drawings/" + drawingId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Stale Body Write", "version", 0))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("OPTIMISTIC_LOCK_CONFLICT"));

        // Ownership isolation: User B gets 404 (not 403)
        mockMvc.perform(patch("/api/v1/drawings/" + drawingId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Hijack"))))
                .andExpect(status().isNotFound());

        mockMvc.perform(delete("/api/v1/drawings/" + drawingId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/v1/drawings").param("symbol", "EUR/USD")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // Oversized request body (> 16 KB configured for test) -> 413 PAYLOAD_TOO_LARGE
        String hugePayload = "{\"symbol\":\"EUR/USD\",\"tool\":\"text\",\"text\":\"" + "a".repeat(20_000) + "\"}";
        mockMvc.perform(post("/api/v1/drawings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(hugePayload))
                .andExpect(status().is(413))
                .andExpect(jsonPath("$.code").value("PAYLOAD_TOO_LARGE"));
    }

    @Test
    void bulkDrawingsIsAtomicAndRollsBackEntireBatchOnSingleItemFailure() throws Exception {
        String tokenA = registerAndGetToken("bulk-" + UUID.randomUUID() + "@kestrel.test");

        // Batch containing 1 valid drawing and 1 invalid drawing (wrong point count for trendline) -> rolls back all
        mockMvc.perform(post("/api/v1/drawings/bulk")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "create", List.of(
                                        Map.of(
                                                "symbol", "NVDA",
                                                "tool", "horizontal",
                                                "name", "Should Roll Back",
                                                "points", List.of(Map.of("time", 1764000000L, "price", 142.5))
                                        ),
                                        Map.of(
                                                "symbol", "NVDA",
                                                "tool", "trendline",
                                                "name", "Invalid 1-Point Trendline",
                                                "points", List.of(Map.of("time", 1764000000L, "price", 142.5))
                                        )
                                )
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_POINT_COUNT"));

        // Confirm rollback: 0 drawings persisted for NVDA
        mockMvc.perform(get("/api/v1/drawings").param("symbol", "NVDA")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // Valid bulk create
        MvcResult bulkOk = mockMvc.perform(post("/api/v1/drawings/bulk")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "create", List.of(
                                        Map.of(
                                                "symbol", "NVDA",
                                                "tool", "horizontal",
                                                "name", "Level 1",
                                                "points", List.of(Map.of("time", 1764000000L, "price", 140.0))
                                        ),
                                        Map.of(
                                                "symbol", "NVDA",
                                                "tool", "horizontal",
                                                "name", "Level 2",
                                                "points", List.of(Map.of("time", 1764003600L, "price", 145.0))
                                        )
                                )
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.created.length()").value(2))
                .andReturn();

        String firstId = objectMapper.readTree(bulkOk.getResponse().getContentAsString())
                .get("created").get(0).get("id").asText();

        // Bulk delete with 1 valid ID and 1 missing ID -> 404 and rolls back the valid delete too!
        mockMvc.perform(post("/api/v1/drawings/bulk")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "deleteIds", List.of(firstId, UUID.randomUUID().toString())
                        ))))
                .andExpect(status().isNotFound());

        // Confirm both drawings still exist after rollback
        mockMvc.perform(get("/api/v1/drawings").param("symbol", "NVDA")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2));
    }

    @Test
    void drawingTemplatesPerUserDefaultDoesNotMutateSystemRowsAndEnforcesOwnership() throws Exception {
        String tokenA = registerAndGetToken("tpl-a-" + UUID.randomUUID() + "@kestrel.test");
        String tokenB = registerAndGetToken("tpl-b-" + UUID.randomUUID() + "@kestrel.test");

        // User A sees all 8 seeded system templates
        mockMvc.perform(get("/api/v1/drawing-templates")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(8));

        // User A cannot PATCH or DELETE a system template -> 403
        mockMvc.perform(patch("/api/v1/drawing-templates/" + SYS_STD_TRENDLINE_ID)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Mutated System"))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("SYSTEM_TEMPLATE_READ_ONLY"));

        mockMvc.perform(delete("/api/v1/drawing-templates/" + SYS_STD_TRENDLINE_ID)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isForbidden());

        // User A creates a custom trendline template
        MvcResult createTplRes = mockMvc.perform(post("/api/v1/drawing-templates")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "Alice Purple Line",
                                "tool", "trendline",
                                "config", Map.of(
                                        "color", "#AB47BC",
                                        "lineWidth", 2.5,
                                        "lineStyle", "dotted",
                                        "opacity", 0.9
                                )
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.isSystemDefault").value(false))
                .andExpect(jsonPath("$.isDefaultForTool").value(false))
                .andReturn();

        String aliceTplId = objectMapper.readTree(createTplRes.getResponse().getContentAsString()).get("id").asText();

        // User B gets 404 (NOT 403) when trying to touch User A's private template
        mockMvc.perform(patch("/api/v1/drawing-templates/" + aliceTplId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Probe"))))
                .andExpect(status().isNotFound());

        mockMvc.perform(post("/api/v1/drawing-templates/" + aliceTplId + "/set-default")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isNotFound());

        // User A sets "Gold Resistance Line" (system template) as their default for trendline
        mockMvc.perform(post("/api/v1/drawing-templates/" + SYS_GOLD_TRENDLINE_ID + "/set-default")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(SYS_GOLD_TRENDLINE_ID.toString()))
                .andExpect(jsonPath("$.isDefaultForTool").value(true));

        // User A now sees Gold as default and Standard as NOT default
        MvcResult userATrendlines = mockMvc.perform(get("/api/v1/drawing-templates").param("tool", "trendline")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode aList = objectMapper.readTree(userATrendlines.getResponse().getContentAsString());
        assertThat(findById(aList, SYS_GOLD_TRENDLINE_ID).get("isDefaultForTool").asBoolean()).isTrue();
        assertThat(findById(aList, SYS_STD_TRENDLINE_ID).get("isDefaultForTool").asBoolean()).isFalse();

        // User B STILL sees Standard as default and Gold as NOT default (per-user isolation!)
        MvcResult userBTrendlines = mockMvc.perform(get("/api/v1/drawing-templates").param("tool", "trendline")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode bList = objectMapper.readTree(userBTrendlines.getResponse().getContentAsString());
        assertThat(findById(bList, SYS_STD_TRENDLINE_ID).get("isDefaultForTool").asBoolean()).isTrue();
        assertThat(findById(bList, SYS_GOLD_TRENDLINE_ID).get("isDefaultForTool").asBoolean()).isFalse();

        // Verify shared system rows in drawing_templates were NEVER mutated in Postgres
        DrawingTemplateEntity stdEntity = templateRepository.findById(SYS_STD_TRENDLINE_ID).orElseThrow();
        DrawingTemplateEntity goldEntity = templateRepository.findById(SYS_GOLD_TRENDLINE_ID).orElseThrow();
        assertThat(stdEntity.isDefaultForTool()).isTrue();
        assertThat(goldEntity.isDefaultForTool()).isFalse();

        // User A switches default to their custom template, then deletes it -> cleanly falls back to system default
        mockMvc.perform(post("/api/v1/drawing-templates/" + aliceTplId + "/set-default")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isDefaultForTool").value(true));

        mockMvc.perform(delete("/api/v1/drawing-templates/" + aliceTplId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isNoContent());

        MvcResult afterDelete = mockMvc.perform(get("/api/v1/drawing-templates").param("tool", "trendline")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode afterDeleteList = objectMapper.readTree(afterDelete.getResponse().getContentAsString());
        assertThat(findById(afterDeleteList, SYS_STD_TRENDLINE_ID).get("isDefaultForTool").asBoolean()).isTrue();
    }

    private JsonNode findById(JsonNode arrayNode, UUID id) {
        String target = id.toString();
        for (JsonNode node : arrayNode) {
            if (target.equals(node.get("id").asText())) {
                return node;
            }
        }
        throw new AssertionError("Template ID not found in response: " + target);
    }

    private String registerAndGetToken(String email) throws Exception {
        userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123"), "Step7 Tester", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("accessToken").asText();
    }
}
