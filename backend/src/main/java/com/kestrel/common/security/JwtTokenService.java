package com.kestrel.common.security;

import com.kestrel.common.config.KestrelProperties;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;

@Service
public class JwtTokenService {

    private static final int MIN_SECRET_BYTES = 32;

    private final SecretKey signingKey;
    private final String issuer;
    private final long accessTokenTtlSeconds;
    private final long allowedClockSkewSeconds;
    private final Clock clock;

    @Autowired
    public JwtTokenService(KestrelProperties properties) {
        this(
                properties.getSecurity().getJwt().getSecret(),
                properties.getSecurity().getJwt().getIssuer(),
                properties.getSecurity().getJwt().getAccessTokenTtlSeconds(),
                Math.max(0L, properties.getSecurity().getJwt().getAllowedClockSkewSeconds()),
                Clock.systemUTC()
        );
    }

    JwtTokenService(String secret, String issuer, long accessTokenTtlSeconds, Clock clock) {
        this(secret, issuer, accessTokenTtlSeconds, 0L, clock);
    }

    JwtTokenService(
            String secret,
            String issuer,
            long accessTokenTtlSeconds,
            long allowedClockSkewSeconds,
            Clock clock) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("JWT_SECRET must be configured and non-blank");
        }
        byte[] keyBytes = secret.getBytes(StandardCharsets.UTF_8);
        if (keyBytes.length < MIN_SECRET_BYTES) {
            throw new IllegalStateException(
                    "JWT_SECRET must be at least " + MIN_SECRET_BYTES + " bytes (256 bits) long");
        }
        this.signingKey = Keys.hmacShaKeyFor(keyBytes);
        this.issuer = issuer;
        this.accessTokenTtlSeconds = accessTokenTtlSeconds;
        this.allowedClockSkewSeconds = Math.max(0L, allowedClockSkewSeconds);
        this.clock = clock;
    }

    public String generateAccessToken(UUID userId, String email, String role) {
        Instant now = clock.instant();
        Instant expiresAt = now.plusSeconds(accessTokenTtlSeconds);
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .issuer(issuer)
                .subject(userId.toString())
                .claim("email", email)
                .claim("role", role)
                .issuedAt(Date.from(now))
                .expiration(Date.from(expiresAt))
                .signWith(signingKey, Jwts.SIG.HS256)
                .compact();
    }

    public AuthenticatedUser parseAndValidate(String token) {
        Claims claims = Jwts.parser()
                .verifyWith(signingKey)
                .requireIssuer(issuer)
                .clock(() -> Date.from(clock.instant()))
                .clockSkewSeconds(allowedClockSkewSeconds)
                .build()
                .parseSignedClaims(token)
                .getPayload();

        UUID userId = UUID.fromString(claims.getSubject());
        String email = claims.get("email", String.class);
        String role = claims.get("role", String.class);
        if (email == null || role == null) {
            throw new IllegalArgumentException("JWT missing required claims");
        }
        return new AuthenticatedUser(userId, email, role);
    }

    public long getAccessTokenTtlSeconds() {
        return accessTokenTtlSeconds;
    }

    public long getAllowedClockSkewSeconds() {
        return allowedClockSkewSeconds;
    }
}
