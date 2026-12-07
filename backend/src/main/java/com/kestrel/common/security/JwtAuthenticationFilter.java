package com.kestrel.common.security;

import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;

@Slf4j
@Component
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    public static final String AUTH_FAILURE_REASON_ATTR = "kestrel.auth.failureReason";
    public static final String REASON_TOKEN_EXPIRED = "TOKEN_EXPIRED";
    public static final String REASON_TOKEN_INVALID = "TOKEN_INVALID";
    public static final String REASON_ACCOUNT_DISABLED = "ACCOUNT_DISABLED";

    private static final String BEARER_PREFIX = "Bearer ";

    private final JwtTokenService jwtTokenService;
    private final UserActiveChecker userActiveChecker;

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        return uri != null && uri.startsWith("/ws/");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {

        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (header != null && header.startsWith(BEARER_PREFIX)) {
            String token = header.substring(BEARER_PREFIX.length()).trim();
            if (!token.isEmpty()) {
                try {
                    AuthenticatedUser user = jwtTokenService.parseAndValidate(token);
                    if (userActiveChecker.isUserEnabled(user.id())) {
                        List<SimpleGrantedAuthority> authorities = List.of(
                                new SimpleGrantedAuthority("ROLE_" + user.role().toUpperCase())
                        );
                        UsernamePasswordAuthenticationToken authentication =
                                new UsernamePasswordAuthenticationToken(user, null, authorities);
                        authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
                        SecurityContextHolder.getContext().setAuthentication(authentication);
                    } else {
                        request.setAttribute(AUTH_FAILURE_REASON_ATTR, REASON_ACCOUNT_DISABLED);
                        log.debug("Rejected JWT for disabled user on path {}", request.getRequestURI());
                        SecurityContextHolder.clearContext();
                    }
                } catch (ExpiredJwtException ex) {
                    // Never log raw tokens
                    request.setAttribute(AUTH_FAILURE_REASON_ATTR, REASON_TOKEN_EXPIRED);
                    log.debug("Rejected expired Kestrel JWT on path {} (client should refresh via /api/v1/auth/refresh)",
                            request.getRequestURI());
                    SecurityContextHolder.clearContext();
                } catch (JwtException | IllegalArgumentException ex) {
                    // Never log raw tokens
                    request.setAttribute(AUTH_FAILURE_REASON_ATTR, REASON_TOKEN_INVALID);
                    log.debug("Rejected invalid Kestrel JWT on path {} (reason={})",
                            request.getRequestURI(), ex.getClass().getSimpleName());
                    SecurityContextHolder.clearContext();
                }
            }
        }

        filterChain.doFilter(request, response);
    }
}
