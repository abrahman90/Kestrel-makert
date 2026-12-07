package com.kestrel.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.exception.ApiErrorResponse;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Enforces configured request payload size caps before JSON deserialization to guard
 * against memory exhaustion from oversized request bodies.
 */
@Component
@RequiredArgsConstructor
public class RequestBodySizeLimitFilter extends OncePerRequestFilter {

    private static final String BULK_DRAWINGS_PATH = "/api/v1/drawings/bulk";
    private static final String LAYOUTS_PATH = "/api/v1/layouts";
    private static final String LAYOUTS_PATH_PREFIX = "/api/v1/layouts/";
    private static final String AVATAR_UPLOAD_PATH = "/api/v1/users/me/avatar";
    private static final String CHART_ANALYTICS_PATH = "/api/v1/analytics/chart-metrics";
    private static final int STATUS_CONTENT_TOO_LARGE = 413;

    private final KestrelProperties properties;
    private final ObjectMapper objectMapper;

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {

        long contentLength = request.getContentLengthLong();
        if (contentLength > 0) {
            long maxAllowed = resolveMaxAllowed(request.getRequestURI());

            if (contentLength > maxAllowed) {
                response.setStatus(STATUS_CONTENT_TOO_LARGE);
                response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                objectMapper.writeValue(
                        response.getWriter(),
                        ApiErrorResponse.of(
                                STATUS_CONTENT_TOO_LARGE,
                                "PAYLOAD_TOO_LARGE",
                                "Request body exceeds maximum allowed size of " + maxAllowed + " bytes"
                        )
                );
                return;
            }
        }

        filterChain.doFilter(request, response);
    }

    private long resolveMaxAllowed(String uri) {
        if (AVATAR_UPLOAD_PATH.equals(uri)) {
            return properties.getRequestLimits().getMaxAvatarBodyBytes();
        }
        if (BULK_DRAWINGS_PATH.equals(uri)) {
            return properties.getRequestLimits().getMaxBulkBodyBytes();
        }
        if (CHART_ANALYTICS_PATH.equals(uri)) {
            return properties.getRequestLimits().getMaxAnalyticsBodyBytes();
        }
        if (LAYOUTS_PATH.equals(uri) || (uri != null && uri.startsWith(LAYOUTS_PATH_PREFIX))) {
            return properties.getRequestLimits().getMaxLayoutBodyBytes();
        }
        return properties.getRequestLimits().getMaxDefaultBodyBytes();
    }
}
