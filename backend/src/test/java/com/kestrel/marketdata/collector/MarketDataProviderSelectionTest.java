package com.kestrel.marketdata.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.config.KestrelProperties;
import com.kestrel.marketdata.domain.SymbolRepository;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class MarketDataProviderSelectionTest {

    private final ApplicationContextRunner contextRunner = new ApplicationContextRunner()
            .withUserConfiguration(
                    ProviderTestDepsConfig.class,
                    SimulatedMarketDataProvider.class,
                    BinanceMarketDataProvider.class,
                    BiquoteClient.class,
                    BiquoteMarketDataProvider.class,
                    TwelveDataClient.class,
                    LiveMarketDataProvider.class
            );

    @Configuration
    @EnableConfigurationProperties(KestrelProperties.class)
    static class ProviderTestDepsConfig {
        @Bean
        SymbolRepository symbolRepository() {
            return mock(SymbolRepository.class);
        }

        @Bean
        ObjectMapper objectMapper() {
            return new ObjectMapper().findAndRegisterModules();
        }
    }

    @Test
    void simulatedProviderIsEnabledByDefaultAndBinanceIsOff() {
        contextRunner.run(ctx -> {
            assertThat(ctx).hasSingleBean(SimulatedMarketDataProvider.class);
            assertThat(ctx).doesNotHaveBean(BinanceMarketDataProvider.class);
            assertThat(ctx.getBean(MarketDataProvider.class).name()).isEqualTo("simulated");
        });
    }

    @Test
    void binanceProviderActivatesOnlyWhenExplicitlyConfigured() {
        contextRunner
                .withPropertyValues("kestrel.marketdata.provider=binance")
                .run(ctx -> {
                    assertThat(ctx).hasSingleBean(BinanceMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(SimulatedMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(LiveMarketDataProvider.class);
                    assertThat(ctx.getBean(MarketDataProvider.class).name()).isEqualTo("binance");
                });
    }

    @Test
    void liveProviderActivatesWhenExplicitlyConfigured() {
        contextRunner
                .withPropertyValues("kestrel.marketdata.provider=live")
                .run(ctx -> {
                    assertThat(ctx).hasSingleBean(LiveMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(SimulatedMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(BinanceMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(BiquoteMarketDataProvider.class);
                    assertThat(ctx.getBean(MarketDataProvider.class).name()).isEqualTo("live");
                    assertThat(ctx.getBean(LiveMarketDataProvider.class).getBiquoteDelegate()).isNotNull();
                });
    }

    @Test
    void biquoteProviderActivatesStandaloneWhenExplicitlyConfigured() {
        contextRunner
                .withPropertyValues("kestrel.marketdata.provider=biquote")
                .run(ctx -> {
                    assertThat(ctx).hasSingleBean(BiquoteMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(SimulatedMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(BinanceMarketDataProvider.class);
                    assertThat(ctx).doesNotHaveBean(LiveMarketDataProvider.class);
                    assertThat(ctx.getBean(MarketDataProvider.class).name()).isEqualTo("biquote");
                });
    }
}
