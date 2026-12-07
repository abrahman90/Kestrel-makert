package com.kestrel.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class RateLimitFilterTest {

    @Test
    void ignoresXForwardedForFromUntrustedRemoteAddress() throws Exception {
        KestrelProperties props = new KestrelProperties();
        props.getRateLimit().setAuthRequestsPerMinute(2);
        props.getRateLimit().setTrustedProxies(List.of("127.0.0.1"));

        RateLimitFilter filter = new RateLimitFilter(props, new ObjectMapper().findAndRegisterModules());
        FilterChain chain = mock(FilterChain.class);

        // Untrusted client 203.0.113.50 attempts to bypass limit by rotating X-Forwarded-For
        for (int i = 0; i < 2; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/auth/login");
            req.setRemoteAddr("203.0.113.50");
            req.addHeader("X-Forwarded-For", "198.51.100." + i);
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, chain);
            assertThat(res.getStatus()).isEqualTo(200);
        }

        // 3rd request with a different spoofed header STILL hits the same remoteAddr bucket -> 429
        MockHttpServletRequest req3 = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        req3.setRemoteAddr("203.0.113.50");
        req3.addHeader("X-Forwarded-For", "198.51.100.99");
        MockHttpServletResponse res3 = new MockHttpServletResponse();
        filter.doFilter(req3, res3, chain);
        assertThat(res3.getStatus()).isEqualTo(429);
    }

    @Test
    void trustsXForwardedForFromConfiguredProxyAndEvictsIdleBuckets() throws Exception {
        KestrelProperties props = new KestrelProperties();
        props.getRateLimit().setAuthRequestsPerMinute(2);
        props.getRateLimit().setTrustedProxies(List.of("10.0.0.5"));
        props.getRateLimit().setBucketIdleEvictionMinutes(10);

        AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-11-28T10:00:00Z"));
        Clock mutableClock = new Clock() {
            @Override
            public ZoneOffset getZone() {
                return ZoneOffset.UTC;
            }

            @Override
            public Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public Instant instant() {
                return now.get();
            }
        };

        RateLimitFilter filter = new RateLimitFilter(props, new ObjectMapper().findAndRegisterModules(), mutableClock);
        FilterChain chain = mock(FilterChain.class);

        MockHttpServletRequest reqA = new MockHttpServletRequest("POST", "/api/v1/auth/login");
        reqA.setRemoteAddr("10.0.0.5");
        reqA.addHeader("X-Forwarded-For", "198.51.100.1, 10.0.0.5");
        assertThat(filter.resolveClientIp(reqA)).isEqualTo("198.51.100.1");

        filter.doFilter(reqA, new MockHttpServletResponse(), chain);
        assertThat(filter.activeBucketCount()).isEqualTo(1);

        // Advance 11 minutes -> bucket becomes idle and gets evicted
        now.set(now.get().plusSeconds(11 * 60));
        int evicted = filter.evictIdleBuckets(now.get().toEpochMilli());
        assertThat(evicted).isEqualTo(1);
        assertThat(filter.activeBucketCount()).isZero();
    }
}
