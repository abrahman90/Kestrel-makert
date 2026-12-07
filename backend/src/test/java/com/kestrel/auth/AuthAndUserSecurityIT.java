package com.kestrel.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.security.AuthenticatedUser;
import com.kestrel.common.security.RateLimitFilter;
import com.kestrel.common.util.Timeframe;
import com.kestrel.user.application.UserAccountService;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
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
        "kestrel.security.jwt.access-token-ttl-seconds=900",
        "kestrel.security.jwt.refresh-token-ttl-seconds=604800",
        "kestrel.rate-limit.auth-requests-per-minute=5",
        "kestrel.admin.bootstrap-email=admin.bootstrap@kestrel.test",
        "kestrel.admin.bootstrap-password=StrongAdminPass123!",
        "kestrel.notifications.mail-enabled=true",
        "kestrel.marketdata.collector-enabled=false",
        "kestrel.marketdata.backfill-on-startup=false",
        "kestrel.marketdata.kafka.enabled=false",
        "kestrel.websocket.redis-pubsub-enabled=false"
})
class AuthAndUserSecurityIT {

    private static final String TEST_JWT_SECRET =
            "test-jwt-secret-key-at-least-32-bytes-long-for-hs256!";

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_auth_it")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @TestConfiguration
    static class AdminProbeTestConfig {
        static final List<MimeMessage> CAPTURED_MESSAGES = new CopyOnWriteArrayList<>();

        @Bean
        AdminProbeController adminProbeController() {
            return new AdminProbeController();
        }

        @Bean
        JavaMailSender javaMailSender() {
            JavaMailSenderImpl sender = new JavaMailSenderImpl() {
                @Override
                public void send(MimeMessage mimeMessage) {
                    CAPTURED_MESSAGES.add(mimeMessage);
                }
            };
            sender.setHost("smtp.gmail.com");
            sender.setPort(587);
            sender.setUsername("kestrel.it@gmail.com");
            sender.setPassword("testapppassword16");
            Properties p = new Properties();
            p.setProperty("mail.smtp.auth", "true");
            p.setProperty("mail.smtp.starttls.enable", "true");
            p.setProperty("mail.smtp.starttls.required", "true");
            p.setProperty("mail.smtp.ssl.enable", "false");
            sender.setJavaMailProperties(p);
            return sender;
        }
    }

    @RestController
    static class AdminProbeController {
        @GetMapping("/api/v1/admin/test-probe")
        Map<String, String> probe() {
            return Map.of("status", "ok");
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RateLimitFilter rateLimitFilter;

    @Autowired
    private UserAccountService userAccountService;

    @BeforeEach
    void resetRateLimits() {
        rateLimitFilter.clearBuckets();
        SecurityContextHolder.clearContext();
    }

    @Test
    void registerLoginRefreshAndLogoutFlowWorksAndNormalizesEmail() throws Exception {
        String mixedCaseEmail = "Alice." + UUID.randomUUID() + "@Example.COM";

        // Weak password rejected
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "password", "short",
                                "confirmPassword", "short",
                                "fullName", "Alice Trader"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        // Over-64-char password rejected (BCrypt 72-byte truncation safeguard)
        String tooLongPassword = "Aa1" + "x".repeat(62); // 65 chars
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "password", tooLongPassword,
                                "confirmPassword", tooLongPassword,
                                "fullName", "Alice Trader"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        rateLimitFilter.clearBuckets();

        // Register creates PENDING_VERIFICATION account, hashes OTP, sends real email, and returns NO tokens yet
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "password", "StrongPass123",
                                "confirmPassword", "StrongPass123",
                                "fullName", "Alice Trader",
                                "roleTitle", "Quant"
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PENDING_VERIFICATION"))
                .andExpect(jsonPath("$.email").value(mixedCaseEmail.toLowerCase()))
                .andExpect(jsonPath("$.accessToken").doesNotExist())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"));

        // Password login blocked before verification
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "password", "StrongPass123"
                        ))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("EMAIL_NOT_VERIFIED"));

        // Complete email verification with OTP extracted from captured MimeMessage
        String otp = extractLatestOtp();
        MvcResult registerRes = mockMvc.perform(post("/api/v1/auth/registration/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "code", otp
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.expiresIn").value(900))
                .andExpect(jsonPath("$.user.email").value(mixedCaseEmail.toLowerCase()))
                .andExpect(jsonPath("$.user.accountStatus").value("ACTIVE"))
                .andExpect(jsonPath("$.user.emailVerified").value(true))
                .andReturn();

        JsonNode regJson = objectMapper.readTree(registerRes.getResponse().getContentAsString());
        String refreshToken1 = regJson.get("refreshToken").asText();

        // Generic error for wrong password AND non-existent user (no enumeration)
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", mixedCaseEmail,
                                "password", "WrongPassword123"
                        ))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"))
                .andExpect(jsonPath("$.message").value("Invalid email or password"));

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "nobody@example.com",
                                "password", "WrongPassword123"
                        ))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"))
                .andExpect(jsonPath("$.message").value("Invalid email or password"));

        // Rotate refresh token
        MvcResult refreshRes = mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", refreshToken1))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accessToken").isNotEmpty())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty())
                .andReturn();

        String refreshToken2 = objectMapper.readTree(refreshRes.getResponse().getContentAsString())
                .get("refreshToken").asText();
        assertThat(refreshToken2).isNotEqualTo(refreshToken1);

        // Logout revokes token family
        mockMvc.perform(post("/api/v1/auth/logout")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", refreshToken2))))
                .andExpect(status().isNoContent());

        rateLimitFilter.clearBuckets();

        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", refreshToken2))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void refreshTokenReuseRevokesEntireTokenFamily() throws Exception {
        String email = "reuse." + UUID.randomUUID() + "@kestrel.test";
        JsonNode registered = registerUser(email, "StrongPass123", "Reuse Tester");
        String token1 = registered.get("refreshToken").asText();

        // Legitimate rotation: token1 -> token2
        MvcResult rotated = mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", token1))))
                .andExpect(status().isOk())
                .andReturn();
        String token2 = objectMapper.readTree(rotated.getResponse().getContentAsString())
                .get("refreshToken").asText();

        // Attacker replays already-rotated token1 -> 401 and family revoked
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", token1))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("TOKEN_REUSE_DETECTED"));

        // Legitimate holder's token2 in the same family must now ALSO be rejected
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("refreshToken", token2))))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void rejectsExpiredAndTamperedJwtTokensWithConsistentJson() throws Exception {
        String email = "jwt." + UUID.randomUUID() + "@kestrel.test";
        JsonNode registered = registerUser(email, "StrongPass123", "JWT Tester");
        String accessToken = registered.get("accessToken").asText();
        String userId = registered.get("user").get("id").asText();

        // Missing token -> 401 JSON
        mockMvc.perform(get("/api/v1/users/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        // Tampered token -> 401 JSON
        String tampered = accessToken.substring(0, accessToken.length() - 5) + "XXXXX";
        mockMvc.perform(get("/api/v1/users/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tampered))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        // Expired token signed with the real secret -> 401 JSON
        Instant past = Instant.now().minusSeconds(60);
        String expired = Jwts.builder()
                .issuer("kestrel-backend")
                .subject(userId)
                .claim("email", email)
                .claim("role", "USER")
                .issuedAt(Date.from(past.minusSeconds(900)))
                .expiration(Date.from(past))
                .signWith(Keys.hmacShaKeyFor(TEST_JWT_SECRET.getBytes(StandardCharsets.UTF_8)), Jwts.SIG.HS256)
                .compact();

        mockMvc.perform(get("/api/v1/users/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + expired))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
    }

    @Test
    void enforcesAuthRateLimitWith429Json() throws Exception {
        String body = objectMapper.writeValueAsString(Map.of(
                "email", "ratelimit@kestrel.test",
                "password", "StrongPass123"
        ));

        for (int i = 0; i < 5; i++) {
            mockMvc.perform(post("/api/v1/auth/login")
                            .header("X-Forwarded-For", "198.51.100.10")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnauthorized());
        }

        // 6th request within 1 minute exceeds configured limit of 5
        mockMvc.perform(post("/api/v1/auth/login")
                        .header("X-Forwarded-For", "198.51.100.10")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.status").value(429))
                .andExpect(jsonPath("$.code").value("RATE_LIMIT_EXCEEDED"));
    }

    @Test
    void profileAndSettingsEndpointsMatchContractAndPreventCrossUserAccess() throws Exception {
        JsonNode userA = registerUser("usera." + UUID.randomUUID() + "@kestrel.test", "StrongPass123", "User A");
        rateLimitFilter.clearBuckets();
        JsonNode userB = registerUser("userb." + UUID.randomUUID() + "@kestrel.test", "StrongPass123", "User B");

        String tokenA = userA.get("accessToken").asText();
        UUID userAId = UUID.fromString(userA.get("user").get("id").asText());
        UUID userBId = UUID.fromString(userB.get("user").get("id").asText());

        // PATCH /users/me: email change without currentPassword rejected -> 401
        mockMvc.perform(patch("/api/v1/users/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "changed." + UUID.randomUUID() + "@kestrel.test"
                        ))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CURRENT_PASSWORD_REQUIRED"));

        // PATCH /users/me: email change with valid currentPassword succeeds
        String newEmailA = "changed." + UUID.randomUUID() + "@kestrel.test";
        mockMvc.perform(patch("/api/v1/users/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "fullName", "User A Updated",
                                "roleTitle", "Lead Strategist",
                                "email", newEmailA,
                                "currentPassword", "StrongPass123"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.fullName").value("User A Updated"))
                .andExpect(jsonPath("$.roleTitle").value("Lead Strategist"))
                .andExpect(jsonPath("$.email").value(newEmailA));

        // GET /users/me/settings matches UserSettingsState
        mockMvc.perform(get("/api/v1/users/me/settings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.fullName").value("User A Updated"))
                .andExpect(jsonPath("$.baseCurrency").value("USD"))
                .andExpect(jsonPath("$.defaultTimeframe").value("1h"))
                .andExpect(jsonPath("$.twoFactorEnabled").value(false))
                .andExpect(jsonPath("$.connectedAccounts").isArray());

        // PUT /users/me/settings rejects twoFactorEnabled=true
        mockMvc.perform(put("/api/v1/users/me/settings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.ofEntries(
                                Map.entry("timezone", "Europe/London (GMT)"),
                                Map.entry("baseCurrency", "GBP"),
                                Map.entry("defaultTimeframe", "1D"),
                                Map.entry("confirmOrderTicket", false),
                                Map.entry("liveTickSimulation", true),
                                Map.entry("twoFactorEnabled", true),
                                Map.entry("sessionTimeoutMins", 30),
                                Map.entry("notifyInApp", true),
                                Map.entry("notifyEmail", false),
                                Map.entry("notifySound", true),
                                Map.entry("notifyEconomicHigh", true),
                                Map.entry("language", "English (UK)")
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_READ_ONLY"));

        // PUT /users/me/settings succeeds with valid fields
        mockMvc.perform(put("/api/v1/users/me/settings")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.ofEntries(
                                Map.entry("timezone", "Europe/London (GMT)"),
                                Map.entry("baseCurrency", "GBP"),
                                Map.entry("defaultTimeframe", "1M"),
                                Map.entry("confirmOrderTicket", false),
                                Map.entry("liveTickSimulation", true),
                                Map.entry("twoFactorEnabled", false),
                                Map.entry("sessionTimeoutMins", 30),
                                Map.entry("notifyInApp", true),
                                Map.entry("notifyEmail", false),
                                Map.entry("notifySound", true),
                                Map.entry("notifyEconomicHigh", true),
                                Map.entry("language", "English (UK)")
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.baseCurrency").value("GBP"))
                .andExpect(jsonPath("$.defaultTimeframe").value("1M"))
                .andExpect(jsonPath("$.sessionTimeoutMins").value(30));

        // Service-level ownership check: User A cannot read or update User B's settings
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                new AuthenticatedUser(userAId, userA.get("user").get("email").asText(), "USER"),
                null, List.of()));

        assertThatThrownBy(() -> userAccountService.getSettings(userBId))
                .isInstanceOf(KestrelException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);

        assertThatThrownBy(() -> userAccountService.updateSettings(
                userBId, "Tampered", null, null, null,
                "UTC", "USD", Timeframe.H1,
                true, true, false, 60,
                true, true, false, true, "English (US)"))
                .isInstanceOf(KestrelException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void adminEndpointReturns403ForNormalUserAnd200ForBootstrappedAdmin() throws Exception {
        JsonNode normalUser = registerUser("normal." + UUID.randomUUID() + "@kestrel.test", "StrongPass123", "Normal User");
        String userToken = normalUser.get("accessToken").asText();

        mockMvc.perform(get("/api/v1/admin/test-probe")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + userToken))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        rateLimitFilter.clearBuckets();

        MvcResult adminLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", "admin.bootstrap@kestrel.test",
                                "password", "StrongAdminPass123!"
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.role").value("ADMIN"))
                .andReturn();

        String adminToken = objectMapper.readTree(adminLogin.getResponse().getContentAsString())
                .get("accessToken").asText();

        mockMvc.perform(get("/api/v1/admin/test-probe")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"));
    }

    private JsonNode registerUser(String email, String password, String fullName) throws Exception {
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", password,
                                "confirmPassword", password,
                                "fullName", fullName
                        ))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PENDING_VERIFICATION"));
        String otp = extractLatestOtp();
        MvcResult result = mockMvc.perform(post("/api/v1/auth/registration/verify")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "code", otp
                        ))))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString());
    }

    private static String extractLatestOtp() throws Exception {
        MimeMessage msg = AdminProbeTestConfig.CAPTURED_MESSAGES.get(AdminProbeTestConfig.CAPTURED_MESSAGES.size() - 1);
        String body = extractText(msg.getContent());
        Matcher m = Pattern.compile("\\b(\\d{6})\\b").matcher(body);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }

    private static String extractText(Object content) throws Exception {
        if (content instanceof String s) return s;
        if (content instanceof MimeMultipart mp) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < mp.getCount(); i++) {
                sb.append(extractText(mp.getBodyPart(i).getContent())).append('\n');
            }
            return sb.toString();
        }
        return String.valueOf(content);
    }
}
