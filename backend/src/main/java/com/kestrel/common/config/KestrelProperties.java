package com.kestrel.common.config;

import com.kestrel.common.util.UserPlan;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Getter
@Setter
@ConfigurationProperties(prefix = "kestrel")
public class KestrelProperties {

    private Security security = new Security();
    private Auth auth = new Auth();
    private Admin admin = new Admin();
    private MarketData marketdata = new MarketData();
    private Redis redis = new Redis();
    private WebSocket websocket = new WebSocket();
    private Watchlists watchlists = new Watchlists();
    private Drawings drawings = new Drawings();
    private Layouts layouts = new Layouts();
    private Avatars avatars = new Avatars();
    private RequestLimits requestLimits = new RequestLimits();
    private Alerts alerts = new Alerts();
    private Notifications notifications = new Notifications();
    private Screener screener = new Screener();
    private News news = new News();
    private Calendar calendar = new Calendar();
    private Portfolio portfolio = new Portfolio();
    private RateLimit rateLimit = new RateLimit();
    private Analytics analytics = new Analytics();
    private Plans plans = new Plans();
    private DevSeed devSeed = new DevSeed();

    @Getter
    @Setter
    public static class Security {
        private Jwt jwt = new Jwt();
        private Cors cors = new Cors();
        private boolean swaggerAdminOnly = false;
        private String googleClientId = "";
    }

    @Getter
    @Setter
    public static class Jwt {
        private String secret;
        private String issuer = "kestrel-backend";
        private long accessTokenTtlSeconds = 900;
        private long refreshTokenTtlSeconds = 604800;
        private long allowedClockSkewSeconds = 0;
    }

    @Getter
    @Setter
    public static class Cors {
        private List<String> allowedOrigins = new ArrayList<>(List.of("http://localhost:3000", "http://localhost:5173"));
    }

    @Getter
    @Setter
    public static class Admin {
        private String bootstrapEmail = "";
        private String bootstrapPassword = "";
        private String bootstrapFullName = "Kestrel Administrator";
    }

    @Getter
    @Setter
    public static class MarketData {
        private String provider = "simulated";
        private boolean allowSimulatedInProd = false;
        private boolean backfillOnStartup = true;
        private boolean collectorEnabled = true;
        private int retentionDays1m = 90;
        private long retentionCleanupIntervalMs = 21_600_000L; // 6 hours
        private Simulated simulated = new Simulated();
        private Validation validation = new Validation();
        private Binance binance = new Binance();
        private Biquote biquote = new Biquote();
        private TwelveData twelveData = new TwelveData();
        private long statsCacheTtlSeconds = 30;
        private Kafka kafka = new Kafka();
        private DeepBackfill deepBackfill = new DeepBackfill();
    }

    @Getter
    @Setter
    public static class DeepBackfill {
        private boolean enabled = true;
        private boolean binanceEnabled = true;
        private boolean twelveDataEnabled = false;
        private boolean biquoteEnabled = false;
        private int targetBars = 5000;
        private int maxRequestsPerMinute = 20;
        private long maxKafkaLag = 5000L;
        private double maxPoolUsageRatio = 0.70;
        private long pauseCheckDelayMs = 2000L;
        private long pageDelayMs = 1500L;
        private int binanceMaxRetries = 3;
        private long binanceRetryBackoffMs = 750L;
    }

    @Getter
    @Setter
    public static class Simulated {
        private long tickIntervalMs = 1200;
        private int backfillCandleCount = 250;
        private double maxSpikePct = 0.15;
    }

    @Getter
    @Setter
    public static class Validation {
        private long outOfOrderToleranceMs = 5000;
        private double maxSpikePct = 0.15;
    }

    @Getter
    @Setter
    public static class Binance {
        private String wsUrl = "wss://stream.binance.com:9443/stream";
        private String restBaseUrl = "https://api.binance.com";
        private int connectTimeoutMs = 15_000;
        private long reconnectDelayMs = 1000;
        private long maxReconnectDelayMs = 30000;
    }

    @Getter
    @Setter
    public static class Biquote {
        private boolean enabled = true;
        private String baseUrl = "https://biquote.io";
        private String hubPath = "/hubs/tick";
        private boolean signalrEnabled = true;
        private long pollIntervalMs = 1500L;
        private int connectTimeoutMs = 10_000;
        private int readTimeoutMs = 10_000;
        private long reconnectDelayMs = 1000L;
        private long maxReconnectDelayMs = 30_000L;
        private int circuitBreakerFailureThreshold = 5;
        private long circuitBreakerOpenSeconds = 30L;
        private long rateLimitCooldownSeconds = 30L;
        private Map<String, String> symbolOverrides = new LinkedHashMap<>();
    }

    @Getter
    @Setter
    public static class TwelveData {
        private String apiKey = "";
        private String baseUrl = "https://api.twelvedata.com";
        private long pollIntervalMs = 65_000;
        private int batchSize = 4;
        private int budgetPerMinute = 7;
        private int budgetPerDay = 750;
        private int connectTimeoutMs = 15_000;
        private int readTimeoutMs = 15_000;
        private int maxRetries = 3;
        private long retryBackoffMs = 500L;
        private int circuitBreakerFailureThreshold = 5;
        private long circuitBreakerOpenSeconds = 60L;
        private long authFailureCooldownSeconds = 300L;
        private long rateLimitCooldownSeconds = 60L;
        private int maxConcurrentRequests = 4;
        private long unsupportedSymbolTtlSeconds = 86_400L;
        private Map<String, String> symbolOverrides = new LinkedHashMap<>();
    }

    @Getter
    @Setter
    public static class Redis {
        private int connectTimeoutMs = 1000;
        private int commandTimeoutMs = 300;
        private int circuitBreakerFailureThreshold = 3;
        private long circuitBreakerOpenSeconds = 15L;
        private long warnLogIntervalSeconds = 30L;
        private long pubsubRecoveryIntervalMs = 5000L;
    }

    @Getter
    @Setter
    public static class Kafka {
        private boolean enabled = true;
        private Topics topics = new Topics();
        private ConsumerGroups consumerGroups = new ConsumerGroups();
        private Concurrency concurrency = new Concurrency();
        private Partitions partitions = new Partitions();
        private RetentionMs retentionMs = new RetentionMs();
    }

    @Getter
    @Setter
    public static class Topics {
        private String ticksRaw = "market.ticks.raw";
        private String ticksRawDlt = "market.ticks.raw.dlt";
        private String ticksNormalized = "market.ticks.normalized";
        private String ticksNormalizedDlt = "market.ticks.normalized.dlt";
        private String candles = "market.candles";
        private String alertsTriggered = "alerts.triggered";
        private String alertsTriggeredDlt = "alerts.triggered.dlt";
        private String notificationsOut = "notifications.out";
    }

    @Getter
    @Setter
    public static class ConsumerGroups {
        private String normalization = "kestrel-md-normalization";
        private String aggregation = "kestrel-md-aggregation";
        private String alerts = "kestrel-alert-evaluator";
        private String notifications = "kestrel-notification-dispatcher";
        private String notificationsEmail = "kestrel-notification-email-dispatcher";
    }

    @Getter
    @Setter
    public static class Concurrency {
        private int normalization = 6;
        private int aggregation = 6;
        private int alerts = 6;
    }

    @Getter
    @Setter
    public static class Partitions {
        private int ticksRaw = 6;
        private int ticksNormalized = 6;
        private int candles = 6;
        private int alertsTriggered = 3;
        private int notificationsOut = 3;
    }

    @Getter
    @Setter
    public static class RetentionMs {
        private long ticksRaw = 86_400_000L;
        private long ticksNormalized = 86_400_000L;
        private long candles = 259_200_000L;
        private long alertsTriggered = 604_800_000L;
        private long notificationsOut = 604_800_000L;
        private long dlt = 604_800_000L;
    }

    @Getter
    @Setter
    public static class WebSocket {
        private long ticketTtlSeconds = 30;
        private int maxSubscriptionsPerSession = 50;
        private int maxConnectionsPerUser = 5;
        private int maxMessageSizeBytes = 4096;
        private int maxMessagesPerSecond = 20;
        private int outgoingQueueCapacity = 256;
        private int sendTimeoutMs = 5000;
        private long heartbeatIntervalMs = 30_000;
        private long idleTimeoutMs = 90_000;
        private long maxSessionDurationSeconds = 3600;
        private boolean requireOriginHeader = true;
        private boolean redisPubsubEnabled = true;
    }

    @Getter
    @Setter
    public static class Watchlists {
        private int maxPerUser = 50;
        private int maxSymbolsPerWatchlist = 200;
    }

    @Getter
    @Setter
    public static class Drawings {
        private int maxPerUserPerSymbol = 5000;
        private int maxBulkItems = 200;
        private int maxPolyPoints = 500;
        private int maxJsonBytes = 65_536;
        private int maxTextLength = 2000;
        private List<String> extraAllowedTools = new ArrayList<>();
    }

    @Getter
    @Setter
    public static class Layouts {
        private int maxPerUser = 100;
        private int maxDataBytes = 262_144; // 256 KB
        private int maxDataDepth = 12;
        private int maxPairsPerLayout = 100;
        private int maxActiveSharesPerLayout = 5;
    }

    @Getter
    @Setter
    public static class Avatars {
        private String storagePath = "./data/avatars";
        private int maxUploadBytes = 2_097_152; // 2 MB
        private int maxDimensionPx = 4000;
        private int outputSizePx = 256;
        private int uploadsPerHourPerUser = 10;
    }

    @Getter
    @Setter
    public static class RequestLimits {
        private long maxDefaultBodyBytes = 131_072L; // 128 KB
        private long maxBulkBodyBytes = 1_048_576L;  // 1 MB
        private long maxLayoutBodyBytes = 327_680L;  // 320 KB (256 KB data + envelope)
        private long maxAvatarBodyBytes = 2_359_296L; // 2.25 MB (2 MB image + multipart overhead)
        private long maxAnalyticsBodyBytes = 32_768L; // 32 KB strict cap for chart telemetry batches
    }

    @Getter
    @Setter
    public static class Alerts {
        private int maxActivePerUser = 100;
        private int maxActivePerSymbol = 20;
        private int maxNoteLength = 200;
        private int maxExpiryDays = 365;
        private double maxTargetPriceRatio = 100.0;
        private long everyCooldownSeconds = 300;
        private long maxTickAgeSeconds = 60;
        private long expirationCheckIntervalMs = 60_000;
        private long indexReloadIntervalMs = 60_000;
    }

    @Getter
    @Setter
    public static class Notifications {
        private boolean mailEnabled = false;
        private String mailFrom = "alerts@kestrel.local";
        private String appPublicUrl = "http://localhost:5173";
        private int emailMaxPerHour = 20;
        private int testEmailMaxPerHour = 3;
        private int emailMaxRetries = 3;
        private long emailRetryBackoffMs = 1000L;
        private int retentionDays = 90;
        private long retentionCleanupIntervalMs = 3_600_000L;
        private int maxPageSize = 100;
        private Webhook webhook = new Webhook();
    }

    @Getter
    @Setter
    public static class Webhook {
        private int connectTimeoutMs = 3000;
        private int readTimeoutMs = 5000;
        private int maxRetries = 3;
        private long retryBackoffMs = 500;
        private int maxUrlLength = 512;
        private int maxResponseBytes = 16_384;
        private int executorPoolSize = 8;
        private int executorQueueCapacity = 256;
        private List<Integer> allowedPorts = new ArrayList<>(List.of(443));
        private boolean allowInsecureHttp = false;
        private boolean allowPrivateAddresses = false;
    }

    @Getter
    @Setter
    public static class Screener {
        private int maxPresetsPerUser = 50;
        private int maxPresetNameLength = 80;
        private int defaultPageSize = 20;
        private int maxPageSize = 100;
    }

    @Getter
    @Setter
    public static class News {
        private String provider = "database";
        private boolean redistributionAllowed = false;
        private int defaultPageSize = 20;
        private int maxPageSize = 100;
        private int maxContentParagraphs = 50;
        private int maxContentChars = 50_000;
        private int summaryMaxLength = 600;
        private int retentionDays = 30;
        private long retentionCleanupIntervalMs = 21_600_000L;
        private int dedupWindowMinutes = 180;
        private int futureSkewSeconds = 300;
        private boolean showImages = true;
        private int imageMaxUrlLength = 1024;
        private List<String> imageAllowedHosts = new ArrayList<>();
        private String attribution = "Market news powered by Finnhub";
        private String disclaimer = "Headlines and summaries are provided for informational purposes only; visit the original publisher for the full article.";
        private Finnhub finnhub = new Finnhub();
    }

    @Getter
    @Setter
    public static class Finnhub {
        private String apiKey = "";
        private String baseUrl = "https://finnhub.io/api/v1";
        private boolean syncEnabled = true;
        private long syncIntervalMs = 300_000L;
        private long syncJitterMaxMs = 15_000L;
        private List<String> categories = new ArrayList<>(List.of("general", "forex", "crypto", "merger"));
        private boolean companyNewsEnabled = true;
        private int companyNewsSymbolCap = 20;
        private int companyNewsLookbackDays = 3;
        private int companyNewsBatchPerCycle = 5;
        private long companyNewsMinRefreshSeconds = 600L;
        // Finnhub official Free tier limit checked 2026-11-29: 60 calls/min (30 calls/sec burst cap).
        // Default 50/min leaves safety headroom for shared Finnhub usage.
        private int budgetPerMinute = 50;
        private int budgetPerDay = 5_000;
        private int connectTimeoutMs = 15_000;
        private int readTimeoutMs = 15_000;
        private int maxRetries = 3;
        private long retryBackoffMs = 500L;
        private int maxConcurrentRequests = 2;
        private int circuitBreakerFailureThreshold = 5;
        private long circuitBreakerOpenSeconds = 300L;
        private long authFailureCooldownSeconds = 300L;
        private boolean keywordSentimentEnabled = false;
    }

    @Getter
    @Setter
    public static class Calendar {
        private String provider = "database";
        private int defaultRangeDays = 7;
        private int maxRangeDays = 90;
        private int defaultPageSize = 20;
        private int maxPageSize = 100;
    }

    @Getter
    @Setter
    public static class Portfolio {
        private long maxQuoteAgeSeconds = 60;
        private BigDecimal feePercent = new BigDecimal("0.001"); // 0.10%
        private BigDecimal minFeeUsd = new BigDecimal("1.00");
        private BigDecimal maxOrderQuantity = new BigDecimal("1000000");
        private BigDecimal maxSingleDepositUsd = new BigDecimal("1000000");
        private BigDecimal maxTotalDepositsUsd = new BigDecimal("10000000");
        private int maxTransactionsPerDay = 200;
        private int defaultPageSize = 20;
        private int maxPageSize = 100;
    }

    @Getter
    @Setter
    public static class RateLimit {
        private int authRequestsPerMinute = 20;
        private int wsTicketRequestsPerMinute = 30;
        private int heavyRequestsPerMinute = 120;
        private int portfolioWriteRequestsPerMinute = 30;
        private int adminRequestsPerMinute = 60;
        private int adminNewsSyncRequestsPerMinute = 6;
        private int sharedLayoutRequestsPerMinute = 30;
        private int analyticsRequestsPerMinute = 30;
        private List<String> trustedProxies = new ArrayList<>(List.of("127.0.0.1", "::1"));
        private int bucketIdleEvictionMinutes = 15;
        private int maxBuckets = 50_000;
    }

    @Getter
    @Setter
    public static class Auth {
        private Otp otp = new Otp();
    }

    @Getter
    @Setter
    public static class Otp {
        private long ttlSeconds = 300;
        private int maxAttempts = 5;
        private long resendCooldownSeconds = 60;
        private int maxSendsPerHour = 10;
    }

    @Getter
    @Setter
    public static class Analytics {
        private int retentionDays = 30;
        private long retentionCleanupIntervalMs = 21_600_000L; // 6 hours
        private int maxEventsPerBatch = 50;
        private int maxDistinctBuildVersions = 50;
    }

    @Getter
    @Setter
    public static class Plans {
        private PlanTierConfig free = new PlanTierConfig(5000);
        private PlanTierConfig pro = new PlanTierConfig(20000);

        public int maxHistoryBarsFor(UserPlan plan) {
            if (plan == UserPlan.PRO) {
                return Math.max(500, pro.getMaxHistoryBars());
            }
            return Math.max(500, free.getMaxHistoryBars());
        }

        public int highestConfiguredHistoryBars() {
            return Math.max(
                    Math.max(500, free.getMaxHistoryBars()),
                    Math.max(500, pro.getMaxHistoryBars()));
        }
    }

    @Getter
    @Setter
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PlanTierConfig {
        private int maxHistoryBars = 5000;
    }

    @Getter
    @Setter
    public static class DevSeed {
        private boolean enabled = false;
        private String demoUserEmail = "";
        private String demoUserPassword = "";
        private String demoAdminEmail = "";
        private String demoAdminPassword = "";
    }
}
