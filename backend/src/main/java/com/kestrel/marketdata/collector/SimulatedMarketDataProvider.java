package com.kestrel.marketdata.collector;

import com.kestrel.common.config.KestrelProperties;
import com.kestrel.common.events.RawTickEvent;
import com.kestrel.common.util.AssetClass;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Default market-data provider generating realistic random-walk ticks seeded from
 * the reference instruments so the platform runs locally with zero paid feeds.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "kestrel.marketdata.provider", havingValue = "simulated", matchIfMissing = true)
public class SimulatedMarketDataProvider implements MarketDataProvider {

    private final SymbolRepository symbolRepository;
    private final KestrelProperties properties;

    private final Map<String, Double> currentPrices = new ConcurrentHashMap<>();
    private final Map<String, InstrumentSeedCatalog.SeedProfile> profiles = new ConcurrentHashMap<>();
    private final AtomicBoolean running = new AtomicBoolean(false);

    private ScheduledExecutorService scheduler;
    private ScheduledFuture<?> tickTask;

    public SimulatedMarketDataProvider(SymbolRepository symbolRepository, KestrelProperties properties) {
        this.symbolRepository = symbolRepository;
        this.properties = properties;
    }

    @Override
    public String name() {
        return "simulated";
    }

    @Override
    public synchronized void start(Consumer<RawTickEvent> tickConsumer) {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        List<SymbolEntity> activeSymbols = symbolRepository.findByActiveTrueOrderByIdAsc();
        for (SymbolEntity sym : activeSymbols) {
            InstrumentSeedCatalog.SeedProfile profile = InstrumentSeedCatalog.find(sym.getSymbol())
                    .orElseGet(() -> InstrumentSeedCatalog.fallbackFor(
                            sym.getSymbol(), sym.getAssetClass(), sym.getPriceScale()));
            profiles.put(sym.getSymbol(), profile);
            currentPrices.putIfAbsent(sym.getSymbol(), profile.price());
        }

        long intervalMs = Math.max(100L, properties.getMarketdata().getSimulated().getTickIntervalMs());
        scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "kestrel-simulated-feed");
            t.setDaemon(true);
            return t;
        });
        tickTask = scheduler.scheduleAtFixedRate(
                () -> emitBatch(tickConsumer),
                intervalMs,
                intervalMs,
                TimeUnit.MILLISECONDS
        );
        log.info("Started SimulatedMarketDataProvider for {} symbols (interval={}ms)", profiles.size(), intervalMs);
    }

    @Override
    public synchronized void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        if (tickTask != null) {
            tickTask.cancel(false);
            tickTask = null;
        }
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        log.info("Stopped SimulatedMarketDataProvider");
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    @Override
    public void addSymbol(SymbolEntity symbol) {
        if (symbol == null || !symbol.isActive()) {
            return;
        }
        InstrumentSeedCatalog.SeedProfile profile = InstrumentSeedCatalog.find(symbol.getSymbol())
                .orElseGet(() -> InstrumentSeedCatalog.fallbackFor(
                        symbol.getSymbol(), symbol.getAssetClass(), symbol.getPriceScale()));
        profiles.put(symbol.getSymbol(), profile);
        currentPrices.putIfAbsent(symbol.getSymbol(), profile.price());
    }

    @Override
    public void removeSymbol(String symbolCode) {
        if (symbolCode == null) {
            return;
        }
        profiles.remove(symbolCode);
        currentPrices.remove(symbolCode);
    }

    private void emitBatch(Consumer<RawTickEvent> tickConsumer) {
        Instant now = Instant.now();
        ThreadLocalRandom rand = ThreadLocalRandom.current();

        for (Map.Entry<String, InstrumentSeedCatalog.SeedProfile> entry : profiles.entrySet()) {
            String symbol = entry.getKey();
            InstrumentSeedCatalog.SeedProfile profile = entry.getValue();
            if (rand.nextDouble() > 0.55) {
                continue;
            }
            double current = currentPrices.getOrDefault(symbol, profile.price());
            double stepPct = stepPctFor(profile.assetClass());
            double delta = current * (rand.nextDouble() - 0.495) * stepPct;
            double minFloor = Math.max(Math.pow(10, -profile.decimals()), profile.price() * 0.25);
            double next = Math.max(minFloor, current + delta);

            BigDecimal roundedPrice = BigDecimal.valueOf(next).setScale(profile.decimals(), RoundingMode.HALF_UP);
            currentPrices.put(symbol, roundedPrice.doubleValue());

            BigDecimal halfSpread = BigDecimal.valueOf(profile.spreadWidth() / 2.0)
                    .setScale(profile.decimals(), RoundingMode.HALF_UP);
            BigDecimal bid = roundedPrice.subtract(halfSpread).max(BigDecimal.valueOf(Math.pow(10, -profile.decimals())));
            BigDecimal ask = roundedPrice.add(halfSpread);
            BigDecimal tickVolume = BigDecimal.valueOf(Math.max(1.0, (profile.volume24h() / 20_000.0) * (0.3 + rand.nextDouble())))
                    .setScale(2, RoundingMode.HALF_UP);

            try {
                tickConsumer.accept(new RawTickEvent(
                        symbol,
                        roundedPrice,
                        bid,
                        ask,
                        tickVolume,
                        now,
                        name()
                ));
            } catch (Exception ex) {
                log.warn("Failed to emit simulated tick for {}: {}", symbol, ex.getMessage());
            }
        }
    }

    private double stepPctFor(AssetClass assetClass) {
        return switch (assetClass) {
            case CRYPTO -> 0.0012;
            case FOREX -> 0.00025;
            case COMMODITY -> 0.0006;
            case INDEX -> 0.00045;
            case STOCK -> 0.00075;
        };
    }
}
