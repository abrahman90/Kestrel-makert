package com.kestrel.layout;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.drawing.domain.DrawingEntity;
import com.kestrel.drawing.domain.DrawingPoint;
import com.kestrel.drawing.domain.DrawingRepository;
import com.kestrel.marketdata.application.MarketDataQueryService;
import com.kestrel.marketdata.application.SymbolRef;
import com.kestrel.user.application.UserAccountService;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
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
        "kestrel.rate-limit.shared-layout-requests-per-minute=5",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=false"
})
class Step12LayoutsSharesAvatarsIT {

    @TempDir
    static Path avatarTempDir;

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_step12_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @DynamicPropertySource
    static void registerAvatarStorage(DynamicPropertyRegistry registry) {
        registry.add("kestrel.avatars.storage-path", () -> avatarTempDir.toString());
    }

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private RateLimitFilter rateLimitFilter;
    @Autowired
    private DrawingRepository drawingRepository;
    @Autowired
    private MarketDataQueryService marketDataQueryService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserAccountService userAccountService;

    @Autowired
    private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;

    @BeforeEach
    void resetRateLimits() {
        rateLimitFilter.clearBuckets();
    }

    private record AuthSession(UUID userId, String accessToken) {
    }

    private AuthSession registerUser(String prefix) throws Exception {
        String email = prefix + "-" + UUID.randomUUID().toString().substring(0, 8) + "@kestrel.local";
        var created = userAccountService.createUserAccount(
                email, passwordEncoder.encode("StrongPass123!"), prefix + " User", "Trader", "USER");
        MvcResult res = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", "StrongPass123!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthSession(created.id(), json.get("accessToken").asText());
    }

    private static byte[] samplePngBytes() throws Exception {
        BufferedImage img = new BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, 320, 180);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    @Test
    void layoutCrudOwnershipOptimisticLockCopyCascadeAndLegacyDrawingMigration() throws Exception {
        AuthSession alice = registerUser("alice");
        AuthSession bob = registerUser("bob");

        // Seed a legacy drawing with layout_id = NULL directly in DB
        SymbolRef nvda = marketDataQueryService.requireSymbol("NVDA");
        DrawingEntity legacy = drawingRepository.saveAndFlush(DrawingEntity.builder()
                .userId(alice.userId())
                .layoutId(null)
                .symbolId(nvda.id())
                .toolType("horizontal")
                .category("lines")
                .name("Legacy Line")
                .points(List.of(new DrawingPoint(1764000000L, new BigDecimal("140.00"), 10)))
                .style(Map.of("color", "#2962FF", "lineWidth", 1.5, "lineStyle", "solid", "opacity", 1.0))
                .build());

        // First GET /layouts lazily creates Default and attaches legacy drawing once (idempotent)
        MvcResult listRes = mockMvc.perform(get("/api/v1/layouts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").value("Default"))
                .andReturn();
        UUID defaultLayoutId = UUID.fromString(
                objectMapper.readTree(listRes.getResponse().getContentAsString()).get(0).get("id").asText());

        DrawingEntity migrated = drawingRepository.findById(legacy.getId()).orElseThrow();
        assertThat(migrated.getLayoutId()).isEqualTo(defaultLayoutId);

        // Request without layoutId still works and returns the migrated drawing
        mockMvc.perform(get("/api/v1/drawings").param("symbol", "NVDA")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").value("Legacy Line"));

        // Create a second layout and test PUT/GET last-opened
        MvcResult createRes = mockMvc.perform(post("/api/v1/layouts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "London FX",
                                "data", Map.of("schemaVersion", 1, "pairs", List.of("NVDA"), "activePair", "NVDA")
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.version").value(0))
                .andReturn();
        UUID secondLayoutId = UUID.fromString(
                objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText());

        mockMvc.perform(put("/api/v1/layouts/last-opened")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("layoutId", secondLayoutId))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.layoutId").value(secondLayoutId.toString()));

        // Bob cannot read Alice's layout -> 404
        mockMvc.perform(get("/api/v1/layouts/" + secondLayoutId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken()))
                .andExpect(status().isNotFound());

        // Stale version returns 409 with currentVersion in body
        mockMvc.perform(patch("/api/v1/layouts/" + secondLayoutId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "London FX v2", "version", 0))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));

        mockMvc.perform(patch("/api/v1/layouts/" + secondLayoutId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("name", "Stale", "version", 0))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.currentVersion").value(1));

        // Copy default layout duplicates its drawings; deleting copy cascades drawings
        MvcResult copyRes = mockMvc.perform(post("/api/v1/layouts/" + defaultLayoutId + "/copy")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Default (copy)"))
                .andReturn();
        UUID copyId = UUID.fromString(
                objectMapper.readTree(copyRes.getResponse().getContentAsString()).get("id").asText());

        assertThat(drawingRepository.findByLayoutIdOrderByCreatedAtAsc(copyId)).hasSize(1);

        mockMvc.perform(delete("/api/v1/layouts/" + copyId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isNoContent());
        assertThat(drawingRepository.findByLayoutIdOrderByCreatedAtAsc(copyId)).isEmpty();
    }

    @Test
    void shareLinkPublicSnapshotHeadersSaveCopyAuthAndAvatarEndpoints() throws Exception {
        AuthSession alice = registerUser("share-alice");
        AuthSession bob = registerUser("share-bob");

        MvcResult createRes = mockMvc.perform(post("/api/v1/layouts")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "name", "Public Desk",
                                "data", Map.of("schemaVersion", 1, "pairs", List.of("NVDA"))
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID layoutId = UUID.fromString(
                objectMapper.readTree(createRes.getResponse().getContentAsString()).get("id").asText());

        // Create share link
        MvcResult shareRes = mockMvc.perform(post("/api/v1/layouts/" + layoutId + "/shares")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("snapshot", true))))
                .andExpect(status().isCreated())
                .andReturn();
        String token = objectMapper.readTree(shareRes.getResponse().getContentAsString()).get("token").asText();

        // Public GET without auth succeeds with Cache-Control: no-store and X-Robots-Tag: noindex
        mockMvc.perform(get("/api/v1/shared/layouts/" + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string("X-Robots-Tag", "noindex"))
                .andExpect(jsonPath("$.name").value("Public Desk"))
                .andExpect(jsonPath("$.email").doesNotExist())
                .andExpect(jsonPath("$.userId").doesNotExist());

        // save-copy requires authentication (401 without token)
        mockMvc.perform(post("/api/v1/shared/layouts/" + token + "/save-copy"))
                .andExpect(status().isUnauthorized());

        // Bob can save-copy into his own account
        mockMvc.perform(post("/api/v1/shared/layouts/" + token + "/save-copy")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("Public Desk (copy)"));

        // Avatar upload -> GET own -> Bob gets 403 -> Admin gets 200 -> delete -> 404
        MockMultipartFile file = new MockMultipartFile("file", "photo.png", "image/png", samplePngBytes());
        mockMvc.perform(multipart("/api/v1/users/me/avatar")
                        .file(file)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value("/api/v1/users/" + alice.userId() + "/avatar"))
                .andExpect(jsonPath("$.avatarVersion").value(1));

        mockMvc.perform(get("/api/v1/users/" + alice.userId() + "/avatar")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "image/png"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().exists(HttpHeaders.ETAG));

        mockMvc.perform(get("/api/v1/users/" + alice.userId() + "/avatar")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + bob.accessToken()))
                .andExpect(status().isForbidden());

        // Promote Bob to ADMIN and verify admin can fetch Alice's avatar
        UserEntity bobEntity = userRepository.findById(bob.userId()).orElseThrow();
        bobEntity.setRole(UserRole.ADMIN);
        userRepository.saveAndFlush(bobEntity);
        // Re-login Bob to get ADMIN JWT claim
        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", bobEntity.getEmail(),
                                "password", "StrongPass123!"
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        String adminToken = objectMapper.readTree(loginRes.getResponse().getContentAsString()).get("accessToken").asText();

        mockMvc.perform(get("/api/v1/users/" + alice.userId() + "/avatar")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "image/png"));

        // Reject SVG upload disguised as .png
        MockMultipartFile svgFake = new MockMultipartFile(
                "file", "fake.png", "image/png",
                "<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes(StandardCharsets.UTF_8));
        mockMvc.perform(multipart("/api/v1/users/me/avatar")
                        .file(svgFake)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isBadRequest());

        // Delete avatar -> GET returns 404
        mockMvc.perform(delete("/api/v1/users/me/avatar")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isNoContent());
        mockMvc.perform(get("/api/v1/users/" + alice.userId() + "/avatar")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + alice.accessToken()))
                .andExpect(status().isNotFound());
    }
}
