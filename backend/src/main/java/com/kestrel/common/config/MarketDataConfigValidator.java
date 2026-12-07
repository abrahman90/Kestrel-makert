package com.kestrel.common.config;

import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Startup configuration validator active across all profiles.
 * Detects missing, placeholder, quote-wrapped, or malformed API keys and logs actionable
 * diagnostics at startup without ever printing raw secret values.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class MarketDataConfigValidator {

    public record ConfigCheckReport(
            boolean twelveDataRequired,
            ApiKeyValidator.ValidationResult twelveDataKey,
            boolean finnhubRequired,
            ApiKeyValidator.ValidationResult finnhubKey,
            List<String> warnings
    ) {
    }

    private final KestrelProperties properties;

    @PostConstruct
    public void validateOnStartup() {
        ConfigCheckReport report = inspect(properties);
        for (String warning : report.warnings()) {
            log.warn("CONFIG_CHECK: {}", warning);
        }
        if (report.twelveDataRequired() && !report.twelveDataKey().valid()) {
            if (properties.getMarketdata().getBiquote().isEnabled()) {
                log.warn("CONFIG_CHECK: Twelve Data live polling disabled — {} ({}). "
                                + "Biquote (Forex/Gold/Indices, keyless) and Binance (Crypto) remain active; "
                                + "set a clean unquoted TWELVE_DATA_API_KEY to also stream equities.",
                        report.twelveDataKey().issueCode(), report.twelveDataKey().diagnostic());
            } else {
                log.error("CONFIG_CHECK: Twelve Data live polling disabled — {} ({}). "
                                + "Set a clean unquoted TWELVE_DATA_API_KEY in environment/.env; Binance crypto streaming remains active.",
                        report.twelveDataKey().issueCode(), report.twelveDataKey().diagnostic());
            }
        } else if (report.twelveDataRequired()) {
            KestrelProperties.TwelveData td = properties.getMarketdata().getTwelveData();
            log.info("CONFIG_CHECK: Twelve Data configured (connectTimeoutMs={} readTimeoutMs={} maxRetries={} maxConcurrency={} authCooldownSec={})",
                    td.getConnectTimeoutMs(), td.getReadTimeoutMs(), td.getMaxRetries(),
                    td.getMaxConcurrentRequests(), td.getAuthFailureCooldownSeconds());
        }

        if (report.finnhubRequired() && !report.finnhubKey().valid()) {
            log.warn("CONFIG_CHECK: Finnhub news sync disabled — {} ({}).",
                    report.finnhubKey().issueCode(), report.finnhubKey().diagnostic());
        } else if (report.finnhubRequired()) {
            KestrelProperties.Finnhub fh = properties.getNews().getFinnhub();
            log.info("CONFIG_CHECK: Finnhub configured (connectTimeoutMs={} readTimeoutMs={} maxRetries={} maxConcurrency={} companyBatch={})",
                    fh.getConnectTimeoutMs(), fh.getReadTimeoutMs(), fh.getMaxRetries(),
                    fh.getMaxConcurrentRequests(), fh.getCompanyNewsBatchPerCycle());
        }
    }

    public static ConfigCheckReport inspect(KestrelProperties props) {
        List<String> warnings = new ArrayList<>();

        String mdProvider = props.getMarketdata().getProvider();
        boolean tdRequired = mdProvider != null && "live".equalsIgnoreCase(mdProvider.trim());
        ApiKeyValidator.ValidationResult tdResult = ApiKeyValidator.validateApiKey(
                "TWELVE_DATA_API_KEY", props.getMarketdata().getTwelveData().getApiKey());
        if (tdRequired && tdResult.valid() && tdResult.hadOuterQuotes()) {
            warnings.add(tdResult.diagnostic());
        }

        String newsProvider = props.getNews().getProvider();
        boolean fhRequired = newsProvider != null && "finnhub".equalsIgnoreCase(newsProvider.trim());
        ApiKeyValidator.ValidationResult fhResult = ApiKeyValidator.validateApiKey(
                "FINNHUB_API_KEY", props.getNews().getFinnhub().getApiKey());
        if (fhRequired && fhResult.valid() && fhResult.hadOuterQuotes()) {
            warnings.add(fhResult.diagnostic());
        }

        String jwtSecret = props.getSecurity().getJwt().getSecret();
        if (ApiKeyValidator.isWrappedInQuotes(jwtSecret)) {
            warnings.add("JWT_SECRET appears wrapped in quotes; ensure all environments load the exact same unquoted secret bytes to avoid invalid JWT signatures");
        }

        KestrelProperties.TwelveData td = props.getMarketdata().getTwelveData();
        if (td.getConnectTimeoutMs() < 1000 || td.getReadTimeoutMs() < 1000) {
            warnings.add("Twelve Data timeouts are below 1000ms; clamping to safe minimum at runtime");
        }
        if (td.getMaxRetries() < 1 || td.getMaxRetries() > 10) {
            warnings.add("Twelve Data maxRetries=" + td.getMaxRetries() + " is outside recommended range [1..10]");
        }

        KestrelProperties.Finnhub fh = props.getNews().getFinnhub();
        if (fh.getConnectTimeoutMs() < 1000 || fh.getReadTimeoutMs() < 1000) {
            warnings.add("Finnhub timeouts are below 1000ms; clamping to safe minimum at runtime");
        }

        if (mdProvider != null) {
            String p = mdProvider.trim().toLowerCase(Locale.ROOT);
            if (!p.equals("simulated") && !p.equals("binance") && !p.equals("biquote") && !p.equals("live")) {
                warnings.add("Unrecognized kestrel.marketdata.provider='" + p + "'");
            }
        }

        return new ConfigCheckReport(tdRequired, tdResult, fhRequired, fhResult, List.copyOf(warnings));
    }
}
