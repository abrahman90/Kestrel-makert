package com.kestrel.common.exception;

import jakarta.servlet.http.HttpServletRequest;
import org.apache.catalina.connector.ClientAbortException;
import org.junit.jupiter.api.Test;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.io.IOException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class GlobalExceptionHandlerTest {

    @Test
    void treatsClientDisconnectsAsNonFatalAndReturnsNull() {
        GlobalExceptionHandler handler = new GlobalExceptionHandler();
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRequestURI()).thenReturn("/api/v1/candles");

        assertThat(handler.handleClientDisconnect(new ClientAbortException("Broken pipe"), request)).isNull();
        assertThat(handler.handleClientDisconnect(new AsyncRequestNotUsableException("Broken pipe"), request)).isNull();

        Exception wrappedBrokenPipe = new RuntimeException("stream write failed", new IOException("Broken pipe"));
        assertThat(GlobalExceptionHandler.isClientDisconnect(wrappedBrokenPipe)).isTrue();
        assertThat(handler.handleUnhandled(wrappedBrokenPipe, request)).isNull();

        // Real unexpected exceptions still produce HTTP 500
        var resp = handler.handleUnhandled(new IllegalStateException("real bug"), request);
        assertThat(resp).isNotNull();
        assertThat(resp.getStatusCode().value()).isEqualTo(500);
    }
}
