package com.kestrel.common.security;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Scenario 13: Expired and invalid Kestrel JWT authentication diagnostics and secret-safe logging.
 */
class JwtAuthenticationFilterTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void expiredJwtSetsTokenExpiredReasonReturnsConsistent401JsonAndNeverLogsRawToken() throws Exception {
        Instant issuedAt = Instant.parse("2026-12-04T10:00:00Z");
        JwtTokenService issuer = new JwtTokenService(SECRET, "kestrel-backend", 900, Clock.fixed(issuedAt, ZoneOffset.UTC));
        JwtTokenService verifier = new JwtTokenService(SECRET, "kestrel-backend", 900, Clock.fixed(issuedAt.plusSeconds(905), ZoneOffset.UTC));

        String expiredJwt = issuer.generateAccessToken(UUID.randomUUID(), "trader@kestrel.test", "USER");

        UserActiveChecker checker = mock(UserActiveChecker.class);
        JwtAuthenticationFilter filter = new JwtAuthenticationFilter(verifier, checker);
        RestAuthenticationEntryPoint entryPoint = new RestAuthenticationEntryPoint(new ObjectMapper().findAndRegisterModules());

        Logger filterLogger = (Logger) LoggerFactory.getLogger(JwtAuthenticationFilter.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        filterLogger.addAppender(appender);

        try {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/symbols");
            req.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + expiredJwt);
            MockHttpServletResponse res = new MockHttpServletResponse();
            FilterChain chain = mock(FilterChain.class);

            filter.doFilter(req, res, chain);
            verify(chain).doFilter(req, res);

            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThat(req.getAttribute(JwtAuthenticationFilter.AUTH_FAILURE_REASON_ATTR))
                    .isEqualTo(JwtAuthenticationFilter.REASON_TOKEN_EXPIRED);

            entryPoint.commence(req, res, new InsufficientAuthenticationException("Unauthorized"));
            assertThat(res.getStatus()).isEqualTo(401);
            assertThat(res.getHeader(RestAuthenticationEntryPoint.AUTH_REASON_HEADER)).isEqualTo("TOKEN_EXPIRED");
            assertThat(res.getHeader(HttpHeaders.WWW_AUTHENTICATE)).contains("expired");

            JsonNode body = new ObjectMapper().readTree(res.getContentAsString());
            assertThat(body.get("code").asText()).isEqualTo("UNAUTHORIZED");
            assertThat(body.get("message").asText()).contains("expired");

            // Raw JWT token must never appear in logs
            assertThat(appender.list)
                    .noneSatisfy(ev -> assertThat(ev.getFormattedMessage()).contains(expiredJwt));
        } finally {
            filterLogger.detachAppender(appender);
        }
    }

    @Test
    void tamperedJwtSetsTokenInvalidReasonAndValidJwtAuthenticatesUser() throws Exception {
        Clock clock = Clock.fixed(Instant.parse("2026-12-04T10:00:00Z"), ZoneOffset.UTC);
        JwtTokenService service = new JwtTokenService(SECRET, "kestrel-backend", 900, clock);
        UUID userId = UUID.randomUUID();
        String validJwt = service.generateAccessToken(userId, "trader@kestrel.test", "USER");
        String tamperedJwt = validJwt.substring(0, validJwt.length() - 6) + "XXXXXX";

        UserActiveChecker checker = mock(UserActiveChecker.class);
        when(checker.isUserEnabled(userId)).thenReturn(true);
        JwtAuthenticationFilter filter = new JwtAuthenticationFilter(service, checker);

        // Tampered JWT -> TOKEN_INVALID
        MockHttpServletRequest badReq = new MockHttpServletRequest("GET", "/api/v1/users/me");
        badReq.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + tamperedJwt);
        filter.doFilter(badReq, new MockHttpServletResponse(), mock(FilterChain.class));
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        assertThat(badReq.getAttribute(JwtAuthenticationFilter.AUTH_FAILURE_REASON_ATTR))
                .isEqualTo(JwtAuthenticationFilter.REASON_TOKEN_INVALID);

        // Valid JWT -> authenticated
        MockHttpServletRequest okReq = new MockHttpServletRequest("GET", "/api/v1/users/me");
        okReq.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + validJwt);
        filter.doFilter(okReq, new MockHttpServletResponse(), mock(FilterChain.class));
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNotNull();
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isEqualTo(new AuthenticatedUser(userId, "trader@kestrel.test", "USER"));
    }
}
