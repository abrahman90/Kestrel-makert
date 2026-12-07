package com.kestrel.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.exception.ApiErrorResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.stereotype.Component;

import java.io.IOException;

@Component
@RequiredArgsConstructor
public class RestAuthenticationEntryPoint implements AuthenticationEntryPoint {

    public static final String AUTH_REASON_HEADER = "X-Kestrel-Auth-Reason";

    private final ObjectMapper objectMapper;

    @Override
    public void commence(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException authException) throws IOException {
        Object attr = request.getAttribute(JwtAuthenticationFilter.AUTH_FAILURE_REASON_ATTR);
        String reason = attr instanceof String s && !s.isBlank() ? s : "MISSING_TOKEN";

        String message;
        String wwwAuth;
        if (JwtAuthenticationFilter.REASON_TOKEN_EXPIRED.equals(reason)) {
            message = "Access token has expired; refresh your session";
            wwwAuth = "Bearer error=\"invalid_token\", error_description=\"The access token expired\"";
        } else if (JwtAuthenticationFilter.REASON_TOKEN_INVALID.equals(reason)) {
            message = "Access token is invalid";
            wwwAuth = "Bearer error=\"invalid_token\", error_description=\"The access token is invalid\"";
        } else if (JwtAuthenticationFilter.REASON_ACCOUNT_DISABLED.equals(reason)) {
            message = "Account is disabled";
            wwwAuth = "Bearer error=\"invalid_token\", error_description=\"Account is disabled\"";
        } else {
            message = "Authentication required";
            wwwAuth = "Bearer realm=\"kestrel\"";
        }

        response.setStatus(HttpStatus.UNAUTHORIZED.value());
        response.setHeader(HttpHeaders.WWW_AUTHENTICATE, wwwAuth);
        response.setHeader(AUTH_REASON_HEADER, reason);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        objectMapper.writeValue(
                response.getWriter(),
                ApiErrorResponse.of(HttpStatus.UNAUTHORIZED.value(), "UNAUTHORIZED", message)
        );
    }
}
