package com.kestrel.portfolio;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.kestrel.calendar.api.EconomicEventResponse;
import com.kestrel.calendar.application.EconomicEventView;
import com.kestrel.calendar.domain.EventSurprise;
import com.kestrel.calendar.domain.ImpactLevel;
import com.kestrel.news.api.NewsArticleResponse;
import com.kestrel.news.application.NewsArticleView;
import com.kestrel.news.domain.NewsSentiment;
import com.kestrel.portfolio.api.PortfolioHoldingResponse;
import com.kestrel.portfolio.api.PortfolioTransactionResponse;
import com.kestrel.portfolio.application.PortfolioHoldingView;
import com.kestrel.portfolio.application.PortfolioTransactionView;
import com.kestrel.portfolio.domain.AccountType;
import com.kestrel.portfolio.domain.TransactionSide;
import com.kestrel.portfolio.domain.TransactionStatus;
import com.kestrel.screener.api.ScreenerPresetResponse;
import com.kestrel.screener.application.ScreenerPresetView;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Verifies exact JSON field names and enum labels against frontend fixtures from
 * {@code src/types/market.ts} and {@code src/data/mockMarketData.ts}.
 */
class Step9FrontendContractJsonTest {

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Test
    void screenerPresetMatchesFrontendFixture() throws Exception {
        UUID id = UUID.randomUUID();
        ScreenerPresetResponse response = ScreenerPresetResponse.from(new ScreenerPresetView(
                id, "Crypto Strong Buy", "Crypto", "", "", "50", "", "Strong Buy", "", ""));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));
        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("name").asText()).isEqualTo("Crypto Strong Buy");
        assertThat(json.get("category").asText()).isEqualTo("Crypto");
        assertThat(json.get("minChangePct").asText()).isEmpty();
        assertThat(json.get("maxChangePct").asText()).isEmpty();
        assertThat(json.get("minRsi").asText()).isEqualTo("50");
        assertThat(json.get("maxRsi").asText()).isEmpty();
        assertThat(json.get("maFilter").asText()).isEqualTo("Strong Buy");
        assertThat(json.get("minPrice").asText()).isEmpty();
        assertThat(json.get("maxPrice").asText()).isEmpty();
    }

    @Test
    void newsArticleMatchesFrontendFixture() throws Exception {
        UUID id = UUID.randomUUID();
        NewsArticleResponse response = NewsArticleResponse.from(new NewsArticleView(
                id,
                "Bitcoin Approaches $95,000 Handle",
                "Ethereum and Solana post 3%+ gains.",
                List.of("Paragraph 1", "Paragraph 2"),
                "Crypto",
                "Digital Asset Desk",
                "Elena Rostova",
                Instant.parse("2026-11-25T08:00:00Z"),
                "3 min read",
                List.of("BTC/USD", "ETH/USD", "SOL/USD"),
                "https://cdn.kestrel.test/btc.jpg",
                NewsSentiment.BULLISH
        ));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));
        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("title").asText()).isEqualTo("Bitcoin Approaches $95,000 Handle");
        assertThat(json.get("content").isArray()).isTrue();
        assertThat(json.get("content")).hasSize(2);
        assertThat(json.get("category").asText()).isEqualTo("Crypto");
        assertThat(json.get("publishedAt").asText()).isEqualTo("2026-11-25T08:00:00Z");
        assertThat(json.get("readTime").asText()).isEqualTo("3 min read");
        assertThat(json.get("relatedSymbols").get(0).asText()).isEqualTo("BTC/USD");
        assertThat(json.get("imageUrl").asText()).isEqualTo("https://cdn.kestrel.test/btc.jpg");
        assertThat(json.get("sentiment").asText()).isEqualTo("Bullish");
    }

    @Test
    void economicEventMatchesFrontendFixture() throws Exception {
        UUID id = UUID.randomUUID();
        EconomicEventResponse response = EconomicEventResponse.from(new EconomicEventView(
                id,
                "2026-11-25",
                "13:30 UTC",
                "United States",
                "USD",
                "Core PCE Price Index (MoM)",
                ImpactLevel.HIGH,
                "0.2%",
                "0.3%",
                "0.3%",
                EventSurprise.INLINE,
                "Federal Reserve preferred gauge of consumer inflation."
        ));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));
        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("date").asText()).isEqualTo("2026-11-25");
        assertThat(json.get("time").asText()).isEqualTo("13:30 UTC");
        assertThat(json.get("country").asText()).isEqualTo("United States");
        assertThat(json.get("currency").asText()).isEqualTo("USD");
        assertThat(json.get("event").asText()).isEqualTo("Core PCE Price Index (MoM)");
        assertThat(json.get("impact").asText()).isEqualTo("High");
        assertThat(json.get("previous").asText()).isEqualTo("0.2%");
        assertThat(json.get("forecast").asText()).isEqualTo("0.3%");
        assertThat(json.get("actual").asText()).isEqualTo("0.3%");
        assertThat(json.get("surprise").asText()).isEqualTo("inline");
        assertThat(json.get("description").asText()).isNotEmpty();
    }

    @Test
    void portfolioHoldingAndTransactionMatchFrontendFixtures() throws Exception {
        UUID holdingId = UUID.randomUUID();
        PortfolioHoldingResponse holding = PortfolioHoldingResponse.from(new PortfolioHoldingView(
                holdingId,
                "BTC/USD",
                AccountType.REAL,
                new BigDecimal("0.35"),
                new BigDecimal("74200.00"),
                new BigDecimal("10.00")
        ));
        JsonNode hJson = mapper.readTree(mapper.writeValueAsString(holding));
        assertThat(hJson.get("id").asText()).isEqualTo(holdingId.toString());
        assertThat(hJson.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(hJson.get("accountType").asText()).isEqualTo("Real");
        assertThat(hJson.get("quantity").isNumber()).isTrue();
        assertThat(hJson.get("quantity").asDouble()).isEqualTo(0.35);
        assertThat(hJson.get("avgEntryPrice").asDouble()).isEqualTo(74200.0);
        assertThat(hJson.get("allocationTargetPct").asDouble()).isEqualTo(10.0);

        UUID txId = UUID.randomUUID();
        PortfolioTransactionResponse tx = PortfolioTransactionResponse.from(new PortfolioTransactionView(
                txId,
                Instant.parse("2026-11-22T10:18:00Z"),
                AccountType.SIMULATED,
                "SOL/USD",
                TransactionSide.BUY,
                new BigDecimal("80"),
                new BigDecimal("221.5"),
                new BigDecimal("17720.00"),
                new BigDecimal("8.86"),
                TransactionStatus.EXECUTED
        ));
        JsonNode tJson = mapper.readTree(mapper.writeValueAsString(tx));
        assertThat(tJson.get("id").asText()).isEqualTo(txId.toString());
        assertThat(tJson.get("timestamp").asText()).isEqualTo("2026-11-22T10:18:00Z");
        assertThat(tJson.get("accountType").asText()).isEqualTo("Simulated");
        assertThat(tJson.get("symbol").asText()).isEqualTo("SOL/USD");
        assertThat(tJson.get("side").asText()).isEqualTo("Buy");
        assertThat(tJson.get("quantity").asDouble()).isEqualTo(80.0);
        assertThat(tJson.get("price").asDouble()).isEqualTo(221.5);
        assertThat(tJson.get("totalUsd").asDouble()).isEqualTo(17720.0);
        assertThat(tJson.get("feeUsd").asDouble()).isEqualTo(8.86);
        assertThat(tJson.get("status").asText()).isEqualTo("Executed");
    }
}
