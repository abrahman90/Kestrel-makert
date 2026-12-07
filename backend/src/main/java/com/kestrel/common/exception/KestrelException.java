package com.kestrel.common.exception;

import lombok.Getter;
import org.springframework.http.HttpStatus;

import java.util.List;

@Getter
public class KestrelException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final List<String> details;
    private final Long currentVersion;

    public KestrelException(HttpStatus status, String code, String message) {
        this(status, code, message, List.of(), null);
    }

    public KestrelException(HttpStatus status, String code, String message, List<String> details) {
        this(status, code, message, details, null);
    }

    public KestrelException(HttpStatus status, String code, String message, List<String> details, Long currentVersion) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details == null ? List.of() : details;
        this.currentVersion = currentVersion;
    }

    public static KestrelException notFound(String code, String message) {
        return new KestrelException(HttpStatus.NOT_FOUND, code, message);
    }

    public static KestrelException badRequest(String code, String message) {
        return new KestrelException(HttpStatus.BAD_REQUEST, code, message);
    }

    public static KestrelException badRequest(String code, String message, List<String> details) {
        return new KestrelException(HttpStatus.BAD_REQUEST, code, message, details);
    }

    public static KestrelException conflict(String code, String message) {
        return new KestrelException(HttpStatus.CONFLICT, code, message);
    }

    public static KestrelException versionConflict(String code, String message, long currentVersion) {
        return new KestrelException(HttpStatus.CONFLICT, code, message, List.of(), currentVersion);
    }

    public static KestrelException payloadTooLarge(String code, String message) {
        return new KestrelException(HttpStatus.CONTENT_TOO_LARGE, code, message);
    }

    public static KestrelException unauthorized(String code, String message) {
        return new KestrelException(HttpStatus.UNAUTHORIZED, code, message);
    }

    public static KestrelException forbidden(String code, String message) {
        return new KestrelException(HttpStatus.FORBIDDEN, code, message);
    }

    public static KestrelException tooManyRequests(String message) {
        return new KestrelException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMIT_EXCEEDED", message);
    }

    public static KestrelException serviceUnavailable(String code, String message) {
        return new KestrelException(HttpStatus.SERVICE_UNAVAILABLE, code, message);
    }
}
