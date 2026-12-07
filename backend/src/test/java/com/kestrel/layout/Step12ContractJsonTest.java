package com.kestrel.layout;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.kestrel.admin.api.AdminUserResponse;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.ApiErrorResponse;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.drawing.application.DrawingPointDto;
import com.kestrel.drawing.application.DrawingView;
import com.kestrel.layout.api.ChartLayoutResponse;
import com.kestrel.layout.api.ChartLayoutSummaryResponse;
import com.kestrel.layout.api.CreatedLayoutShareResponse;
import com.kestrel.layout.api.LayoutShareResponse;
import com.kestrel.layout.api.SharedLayoutSnapshotResponse;
import com.kestrel.layout.application.ChartLayoutSummaryView;
import com.kestrel.layout.application.ChartLayoutView;
import com.kestrel.layout.application.CreatedLayoutShareView;
import com.kestrel.layout.application.LayoutShareView;
import com.kestrel.layout.application.SharedLayoutSnapshotView;
import com.kestrel.user.api.UserProfileResponse;
import com.kestrel.user.application.UserAccountSnapshot;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * JSON contract fixture tests for Step 12 response shapes (layouts, share links, conflict body, avatars)
 * and shared-layout IP rate limiting.
 */
class Step12ContractJsonTest {

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Test
    void layoutSummaryAndDetailResponsesMatchExpectedJsonContract() throws Exception {
        UUID id = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-03T06:00:00Z");

        ChartLayoutSummaryResponse summary = ChartLayoutSummaryResponse.from(
                new ChartLayoutSummaryView(id, "Macro FX", now, 3, true, 4L, true));
        JsonNode summaryJson = mapper.readTree(mapper.writeValueAsString(summary));
        assertThat(summaryJson.get("id").asText()).isEqualTo(id.toString());
        assertThat(summaryJson.get("name").asText()).isEqualTo("Macro FX");
        assertThat(summaryJson.get("pairCount").asInt()).isEqualTo(3);
        assertThat(summaryJson.get("isLastOpened").asBoolean()).isTrue();
        assertThat(summaryJson.get("version").asLong()).isEqualTo(4L);
        assertThat(summaryJson.get("autoSave").asBoolean()).isTrue();

        ChartLayoutResponse detail = ChartLayoutResponse.from(new ChartLayoutView(
                id, "Macro FX",
                Map.of("schemaVersion", 1, "pairs", List.of("GBP/JPY"), "activePair", "GBP/JPY"),
                4L, true, now, now
        ));
        JsonNode detailJson = mapper.readTree(mapper.writeValueAsString(detail));
        assertThat(detailJson.get("data").get("activePair").asText()).isEqualTo("GBP/JPY");
        assertThat(detailJson.get("version").asLong()).isEqualTo(4L);
    }

    @Test
    void shareResponsesExposeTokenOnlyOnCreationAndPublicSnapshotContainsNoOwnerFields() throws Exception {
        UUID shareId = UUID.randomUUID();
        UUID layoutId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-03T06:00:00Z");

        CreatedLayoutShareResponse created = CreatedLayoutShareResponse.from(new CreatedLayoutShareView(
                shareId, layoutId, "secret-token-abc", "/shared/secret-token-abc", false, now, null));
        JsonNode createdJson = mapper.readTree(mapper.writeValueAsString(created));
        assertThat(createdJson.get("token").asText()).isEqualTo("secret-token-abc");
        assertThat(createdJson.get("sharePath").asText()).isEqualTo("/shared/secret-token-abc");
        assertThat(created.toString()).doesNotContain("secret-token-abc");

        LayoutShareResponse listed = LayoutShareResponse.from(new LayoutShareView(
                shareId, layoutId, false, now, null, null, true));
        JsonNode listedJson = mapper.readTree(mapper.writeValueAsString(listed));
        assertThat(listedJson.has("token")).isFalse();
        assertThat(listedJson.has("tokenHash")).isFalse();
        assertThat(listedJson.get("active").asBoolean()).isTrue();

        DrawingView drawing = new DrawingView(
                UUID.randomUUID(), "NVDA", "trendline", "lines", "Trend", "Default",
                List.of(new DrawingPointDto(1764000000L, new BigDecimal("140.00"), 10)),
                "#2962FF", null, null, null, 1.5, "solid", 1.0,
                null, null, null, null, null, null, null, true, null, false,
                null, true, null, null, null, 1L, null
        );
        SharedLayoutSnapshotResponse pub = SharedLayoutSnapshotResponse.from(new SharedLayoutSnapshotView(
                "Macro FX", Map.of("schemaVersion", 1), List.of(drawing), true, now));
        JsonNode pubJson = mapper.readTree(mapper.writeValueAsString(pub));
        assertThat(pubJson.get("name").asText()).isEqualTo("Macro FX");
        assertThat(pubJson.get("drawings")).hasSize(1);
        assertThat(pubJson.has("userId")).isFalse();
        assertThat(pubJson.has("ownerId")).isFalse();
        assertThat(pubJson.has("email")).isFalse();
        assertThat(pubJson.has("fullName")).isFalse();
        assertThat(pubJson.has("avatarUrl")).isFalse();
    }

    @Test
    void profileAdminAndConflictErrorResponsesMatchContract() throws Exception {
        UUID userId = UUID.randomUUID();
        Instant now = Instant.parse("2026-12-03T06:00:00Z");
        UserAccountSnapshot snap = new UserAccountSnapshot(
                userId, "trader@kestrel.local", "Trader", "Analyst", "USER", true,
                now, "/api/v1/users/" + userId + "/avatar", 3L
        );

        JsonNode profileJson = mapper.readTree(mapper.writeValueAsString(UserProfileResponse.from(snap)));
        assertThat(profileJson.get("avatarUrl").asText()).isEqualTo("/api/v1/users/" + userId + "/avatar");
        assertThat(profileJson.get("avatarVersion").asLong()).isEqualTo(3L);

        JsonNode adminJson = mapper.readTree(mapper.writeValueAsString(AdminUserResponse.from(snap)));
        assertThat(adminJson.get("avatarUrl").asText()).isEqualTo("/api/v1/users/" + userId + "/avatar");
        assertThat(adminJson.get("avatarVersion").asLong()).isEqualTo(3L);

        ApiErrorResponse conflict = ApiErrorResponse.of(
                409, "LAYOUT_VERSION_CONFLICT", "Stale version", List.of(), 7L);
        JsonNode conflictJson = mapper.readTree(mapper.writeValueAsString(conflict));
        assertThat(conflictJson.get("status").asInt()).isEqualTo(409);
        assertThat(conflictJson.get("currentVersion").asLong()).isEqualTo(7L);
    }

    @Test
    void sharedLayoutEndpointRateLimitsPerIpWith429() throws Exception {
        KestrelProperties props = new KestrelProperties();
        props.getRateLimit().setSharedLayoutRequestsPerMinute(2);
        RateLimitFilter filter = new RateLimitFilter(props, mapper);
        FilterChain chain = mock(FilterChain.class);

        for (int i = 0; i < 2; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/shared/layouts/tok123");
            req.setRemoteAddr("203.0.113.10");
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, chain);
            assertThat(res.getStatus()).isEqualTo(200);
        }

        MockHttpServletRequest blockedReq = new MockHttpServletRequest("GET", "/api/v1/shared/layouts/tok123");
        blockedReq.setRemoteAddr("203.0.113.10");
        MockHttpServletResponse blockedRes = new MockHttpServletResponse();
        filter.doFilter(blockedReq, blockedRes, chain);
        assertThat(blockedRes.getStatus()).isEqualTo(429);
        assertThat(blockedRes.getHeader("Retry-After")).isNotBlank();
    }
}
