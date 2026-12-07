package com.kestrel.common.security;

import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class JwtTokenServiceTest {

    private static final String VALID_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
    private static final String ISSUER = "kestrel-backend";

    @Test
    void failsStartupWhenSecretIsMissingOrTooShort() {
        assertThatThrownBy(() -> new JwtTokenService(null, ISSUER, 900, Clock.systemUTC()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("JWT_SECRET");

        assertThatThrownBy(() -> new JwtTokenService("   ", ISSUER, 900, Clock.systemUTC()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("JWT_SECRET");

        assertThatThrownBy(() -> new JwtTokenService("short-secret-under-32-bytes", ISSUER, 900, Clock.systemUTC()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("32 bytes");
    }

    @Test
    void generatesAndValidatesAccessToken() {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-11-27T12:00:00Z"), ZoneOffset.UTC);
        JwtTokenService service = new JwtTokenService(VALID_SECRET, ISSUER, 900, fixedClock);

        UUID userId = UUID.randomUUID();
        String token = service.generateAccessToken(userId, "trader@kestrel.test", "USER");

        AuthenticatedUser parsed = service.parseAndValidate(token);
        assertThat(parsed.id()).isEqualTo(userId);
        assertThat(parsed.email()).isEqualTo("trader@kestrel.test");
        assertThat(parsed.role()).isEqualTo("USER");
        assertThat(parsed.isAdmin()).isFalse();
    }

    @Test
    void rejectsExpiredToken() {
        Instant issuedAt = Instant.parse("2026-11-27T12:00:00Z");
        JwtTokenService issuerService = new JwtTokenService(
                VALID_SECRET, ISSUER, 900, Clock.fixed(issuedAt, ZoneOffset.UTC));
        String token = issuerService.generateAccessToken(UUID.randomUUID(), "trader@kestrel.test", "USER");

        // 15 minutes + 1 second later
        JwtTokenService verifierService = new JwtTokenService(
                VALID_SECRET, ISSUER, 900, Clock.fixed(issuedAt.plusSeconds(901), ZoneOffset.UTC));

        assertThatThrownBy(() -> verifierService.parseAndValidate(token))
                .isInstanceOf(ExpiredJwtException.class);
    }

    @Test
    void rejectsTamperedTokenAndWrongSigningSecret() {
        Clock clock = Clock.fixed(Instant.parse("2026-11-27T12:00:00Z"), ZoneOffset.UTC);
        JwtTokenService service = new JwtTokenService(VALID_SECRET, ISSUER, 900, clock);

        String validToken = service.generateAccessToken(UUID.randomUUID(), "trader@kestrel.test", "USER");
        String tampered = validToken.substring(0, validToken.length() - 4) + "AAAA";

        assertThatThrownBy(() -> service.parseAndValidate(tampered))
                .isInstanceOf(JwtException.class);

        JwtTokenService otherSecretService = new JwtTokenService(
                "fedcba9876543210fedcba9876543210fedcba9876543210", ISSUER, 900, clock);
        assertThatThrownBy(() -> otherSecretService.parseAndValidate(validToken))
                .isInstanceOf(JwtException.class);
    }
}
