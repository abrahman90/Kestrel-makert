package com.kestrel.common.exception;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.kestrel.common.logging.CorrelationIdFilter;

import java.time.Instant;
import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record ApiErrorResponse(
        Instant timestamp,
        int status,
        String code,
        String message,
        List<String> details,
        String correlationId,
        Long currentVersion
) {
    public static ApiErrorResponse of(int status, String code, String message, List<String> details) {
        return of(status, code, message, details, null);
    }

    public static ApiErrorResponse of(
            int status,
            String code,
            String message,
            List<String> details,
            Long currentVersion) {
        return new ApiErrorResponse(
                Instant.now(),
                status,
                code,
                message,
                details == null ? List.of() : details,
                CorrelationIdFilter.current(),
                currentVersion
        );
    }

    public static ApiErrorResponse of(int status, String code, String message) {
        return of(status, code, message, List.of(), null);
    }
}
