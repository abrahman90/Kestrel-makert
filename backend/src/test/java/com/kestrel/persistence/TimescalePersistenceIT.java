package com.kestrel.persistence;

import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertEntity;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertRepository;
import com.kestrel.alert.domain.AlertStatus;
import com.kestrel.calendar.domain.EconomicEventRepository;
import com.kestrel.common.util.Timeframe;
import com.kestrel.drawing.domain.DrawingEntity;
import com.kestrel.drawing.domain.DrawingPoint;
import com.kestrel.drawing.domain.DrawingRepository;
import com.kestrel.drawing.domain.DrawingTemplateEntity;
import com.kestrel.drawing.domain.DrawingTemplateRepository;
import com.kestrel.drawing.domain.UserTemplateDefaultEntity;
import com.kestrel.drawing.domain.UserTemplateDefaultId;
import com.kestrel.drawing.domain.UserTemplateDefaultRepository;
import com.kestrel.marketdata.domain.CandleBatchWriter;
import com.kestrel.marketdata.domain.CandleEntity;
import com.kestrel.marketdata.domain.CandleId;
import com.kestrel.marketdata.domain.CandleReadRepository;
import com.kestrel.marketdata.domain.SymbolEntity;
import com.kestrel.marketdata.domain.SymbolRepository;
import com.kestrel.news.domain.NewsArticleEntity;
import com.kestrel.news.domain.NewsArticleRepository;
import com.kestrel.news.domain.NewsSentiment;
import com.kestrel.screener.domain.ScreenerPresetEntity;
import com.kestrel.screener.domain.ScreenerPresetRepository;
import com.kestrel.user.domain.UserEntity;
import com.kestrel.user.domain.UserRepository;
import com.kestrel.user.domain.UserRole;
import com.kestrel.user.domain.UserSettingsEntity;
import com.kestrel.user.domain.UserSettingsRepository;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DataJpaTest
@Testcontainers
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(CandleBatchWriter.class)
@TestPropertySource(properties = {
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.locations=classpath:db/migration"
})
class TimescalePersistenceIT {

    private static final DockerImageName TIMESCALE_IMAGE =
            DockerImageName.parse("timescale/timescaledb:2.20.2-pg16")
                    .asCompatibleSubstituteFor("postgres");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TIMESCALE_IMAGE)
            .withDatabaseName("kestrel_test")
            .withUsername("kestrel")
            .withPassword("kestrel_test_pw");

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private SymbolRepository symbolRepository;

    @Autowired
    private CandleBatchWriter candleBatchWriter;

    @Autowired
    private CandleReadRepository candleReadRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private UserSettingsRepository userSettingsRepository;

    @Autowired
    private DrawingRepository drawingRepository;

    @Autowired
    private DrawingTemplateRepository drawingTemplateRepository;

    @Autowired
    private UserTemplateDefaultRepository userTemplateDefaultRepository;

    @Autowired
    private AlertRepository alertRepository;

    @Autowired
    private ScreenerPresetRepository screenerPresetRepository;

    @Autowired
    private NewsArticleRepository newsArticleRepository;

    @Autowired
    private EconomicEventRepository economicEventRepository;

    @Test
    void flywaySeedsExactReferenceDataAndExcludesDevSeedInNonDevProfile() {
        assertThat(symbolRepository.count()).isEqualTo(26L);
        assertThat(symbolRepository.findBySymbol("EUR/USD")).isPresent();
        assertThat(symbolRepository.findBySymbol("BTC/USD")).isPresent();
        assertThat(symbolRepository.findBySymbol("NGAS")).isPresent();

        List<DrawingTemplateEntity> systemTemplates = drawingTemplateRepository.findBySystemDefaultTrueOrderByCreatedAtAsc();
        assertThat(systemTemplates).hasSize(8);
        assertThat(systemTemplates).filteredOn(DrawingTemplateEntity::isDefaultForTool).hasSize(7);

        // Dev-only news and calendar fixtures must NOT be present in base/prod Flyway migrations
        assertThat(newsArticleRepository.count()).isZero();
        assertThat(economicEventRepository.count()).isZero();
    }

    @Test
    void persistsAndReloadsDrawingWithJsonbAndTextArrayAndEnforcesPointTime() {
        UserEntity user = createAndSaveUser("drawings@kestrel.test");
        SymbolEntity nvda = symbolRepository.findBySymbol("NVDA").orElseThrow();

        DrawingEntity drawing = DrawingEntity.builder()
                .userId(user.getId())
                .symbolId(nvda.getId())
                .toolType("trendline")
                .category("lines")
                .name("Breakout Trendline")
                .groupName("Macro Levels")
                .visible(true)
                .visibleIntervals(List.of("15m", "1h", "4h", "1D"))
                .points(List.of(
                        new DrawingPoint(1764061200L, new BigDecimal("129.80"), 122),
                        new DrawingPoint(1764064800L, new BigDecimal("139.20"))
                ))
                .style(Map.of("color", "#2962FF", "lineWidth", 2, "lineStyle", "solid", "opacity", 1.0))
                .properties(Map.of("text", "Support trend", "showLabels", true))
                .locked(false)
                .build();

        DrawingEntity saved = drawingRepository.saveAndFlush(drawing);
        entityManager.clear();

        DrawingEntity reloaded = drawingRepository.findById(saved.getId()).orElseThrow();
        assertThat(reloaded.getVisibleIntervals()).containsExactly("15m", "1h", "4h", "1D");
        assertThat(reloaded.getPoints()).hasSize(2);
        assertThat(reloaded.getPoints().get(0).time()).isEqualTo(1764061200L);
        assertThat(reloaded.getPoints().get(0).price()).isEqualByComparingTo("129.80");
        assertThat(reloaded.getPoints().get(0).index()).isEqualTo(122);
        assertThat(reloaded.getPoints().get(1).time()).isEqualTo(1764064800L);
        assertThat(reloaded.getPoints().get(1).index()).isNull();
        assertThat(reloaded.getStyle()).containsEntry("color", "#2962FF");
        assertThat(reloaded.getProperties()).containsEntry("text", "Support trend");

        // Reject drawing with missing epoch time on point
        DrawingEntity invalid = DrawingEntity.builder()
                .userId(user.getId())
                .symbolId(nvda.getId())
                .toolType("horizontal")
                .category("lines")
                .name("Missing Time")
                .points(List.of(new DrawingPoint(null, new BigDecimal("140.00"), 10)))
                .style(Map.of("color", "#089981"))
                .build();

      assertThatThrownBy(() -> drawingRepository.saveAndFlush(invalid))
        .hasRootCauseInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("positive epoch-second time");
    }

    @Test
    void persistsAlertTextArrayScreenerJsonbNewsJsonbAndUserTemplateDefaults() {
        UserEntity user = createAndSaveUser("alerts@kestrel.test");
        SymbolEntity btc = symbolRepository.findBySymbol("BTC/USD").orElseThrow();

        AlertEntity alert = AlertEntity.builder()
                .userId(user.getId())
                .symbolId(btc.getId())
                .condition(AlertCondition.CROSSES_ABOVE)
                .targetPrice(new BigDecimal("95000.00"))
                .priceAtCreation(new BigDecimal("94280.00"))
                .note("Momentum breakout")
                .notificationMethods(List.of("In-App", "Email", "Webhook"))
                .status(AlertStatus.ACTIVE)
                .repeatMode(AlertRepeatMode.ONCE)
                .expiresAt(Instant.now().plus(7, ChronoUnit.DAYS))
                .build();
        AlertEntity savedAlert = alertRepository.saveAndFlush(alert);

        ScreenerPresetEntity preset = ScreenerPresetEntity.builder()
                .userId(user.getId())
                .name("Crypto Breakouts")
                .filters(Map.of("category", "Crypto", "minRsi", "55", "maFilter", "Strong Buy"))
                .build();
        ScreenerPresetEntity savedPreset = screenerPresetRepository.saveAndFlush(preset);

        NewsArticleEntity article = NewsArticleEntity.builder()
                .title("Test Macro Wire")
                .summary("Summary text")
                .content(List.of("Paragraph 1", "Paragraph 2"))
                .category("Macro")
                .source("Kestrel Wire")
                .author("Desk Analyst")
                .publishedAt(Instant.now())
                .readTime("2 min read")
                .sentiment(NewsSentiment.BULLISH)
                .build();
        NewsArticleEntity savedArticle = newsArticleRepository.saveAndFlush(article);

        // User chooses the non-default system template ("Gold Resistance Line") as their personal default
        UUID goldSystemTemplateId = UUID.fromString("10000000-0000-0000-0000-000000000002");
        userTemplateDefaultRepository.saveAndFlush(UserTemplateDefaultEntity.builder()
                .id(new UserTemplateDefaultId(user.getId(), "trendline"))
                .templateId(goldSystemTemplateId)
                .build());

        entityManager.clear();

        AlertEntity reloadedAlert = alertRepository.findById(savedAlert.getId()).orElseThrow();
        assertThat(reloadedAlert.getNotificationMethods()).containsExactly("In-App", "Email", "Webhook");

        ScreenerPresetEntity reloadedPreset = screenerPresetRepository.findById(savedPreset.getId()).orElseThrow();
        assertThat(reloadedPreset.getFilters()).containsEntry("maFilter", "Strong Buy");

        NewsArticleEntity reloadedArticle = newsArticleRepository.findById(savedArticle.getId()).orElseThrow();
        assertThat(reloadedArticle.getContent()).containsExactly("Paragraph 1", "Paragraph 2");

        // Shared system row remains untouched
        DrawingTemplateEntity goldSystemRow = drawingTemplateRepository.findById(goldSystemTemplateId).orElseThrow();
        assertThat(goldSystemRow.isDefaultForTool()).isFalse();
        assertThat(userTemplateDefaultRepository.findByIdUserIdAndIdToolType(user.getId(), "trendline"))
                .get()
                .extracting(UserTemplateDefaultEntity::getTemplateId)
                .isEqualTo(goldSystemTemplateId);
    }

    @Test
    void upsertsCandlesViaJdbcBatchAndReloadsViaJpaEmbeddedIdOnHypertable() {
        Integer hypertableCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM timescaledb_information.hypertables WHERE hypertable_name = 'candles'",
                Integer.class);
        assertThat(hypertableCount).isEqualTo(1);

        SymbolEntity eurUsd = symbolRepository.findBySymbol("EUR/USD").orElseThrow();
        Instant t1 = Instant.parse("2026-11-25T10:00:00Z");
        Instant t2 = Instant.parse("2026-11-25T11:00:00Z");

        candleBatchWriter.upsertBatch(List.of(
                new CandleBatchWriter.CandleRow(
                        eurUsd.getId(), Timeframe.H1, t1,
                        new BigDecimal("1.0500"), new BigDecimal("1.0530"),
                        new BigDecimal("1.0490"), new BigDecimal("1.0520"),
                        new BigDecimal("1250000")),
                new CandleBatchWriter.CandleRow(
                        eurUsd.getId(), Timeframe.H1, t2,
                        new BigDecimal("1.0520"), new BigDecimal("1.0550"),
                        new BigDecimal("1.0510"), new BigDecimal("1.0542"),
                        new BigDecimal("1480000"))
        ));

        // Upsert an updated forming candle for t2 (ON CONFLICT DO UPDATE)
        candleBatchWriter.upsertSingle(new CandleBatchWriter.CandleRow(
                eurUsd.getId(), Timeframe.H1, t2,
                new BigDecimal("1.0520"), new BigDecimal("1.0568"),
                new BigDecimal("1.0510"), new BigDecimal("1.0560"),
                new BigDecimal("1990000")));

        entityManager.clear();

        CandleEntity reloadedT2 = candleReadRepository.findById(new CandleId(eurUsd.getId(), Timeframe.H1, t2))
                .orElseThrow();
        assertThat(reloadedT2.getHigh()).isEqualByComparingTo("1.0568");
        assertThat(reloadedT2.getClose()).isEqualByComparingTo("1.0560");
        assertThat(reloadedT2.getVolume()).isEqualByComparingTo("1990000");

        List<CandleEntity> range = candleReadRepository.findRangeAscending(
                eurUsd.getId(), Timeframe.H1, t1, t2, PageRequest.of(0, 10));
        assertThat(range).hasSize(2);
        assertThat(range.get(0).getId().getOpenTime()).isEqualTo(t1);
        assertThat(range.get(1).getId().getOpenTime()).isEqualTo(t2);
    }

    @Test
    void deletingUserCascadesToOwnedTablesAndAlertDeleteSetsNotificationAlertNull() {
        UserEntity user = createAndSaveUser("cascade@kestrel.test");
        SymbolEntity nvda = symbolRepository.findBySymbol("NVDA").orElseThrow();

        AlertEntity alert = alertRepository.saveAndFlush(AlertEntity.builder()
                .userId(user.getId())
                .symbolId(nvda.getId())
                .condition(AlertCondition.GREATER_THAN)
                .targetPrice(new BigDecimal("150.00"))
                .priceAtCreation(new BigDecimal("141.95"))
                .notificationMethods(List.of("In-App"))
                .status(AlertStatus.ACTIVE)
                .repeatMode(AlertRepeatMode.ONCE)
                .expiresAt(Instant.now().plus(7, ChronoUnit.DAYS))
                .build());

        UUID notifId = UUID.randomUUID();
        jdbcTemplate.update(
                "INSERT INTO notifications (id, user_id, alert_id, channel, message) VALUES (?, ?, ?, 'IN_APP', 'Hit 150')",
                notifId, user.getId(), alert.getId());

        // Deleting alert sets notifications.alert_id to NULL (ON DELETE SET NULL)
        alertRepository.delete(alert);
        alertRepository.flush();
        UUID alertIdAfterDelete = jdbcTemplate.queryForObject(
                "SELECT alert_id FROM notifications WHERE id = ?", UUID.class, notifId);
        assertThat(alertIdAfterDelete).isNull();

        // Deleting user cascades to user_settings and notifications (ON DELETE CASCADE)
        userRepository.delete(user);
        userRepository.flush();
        entityManager.clear();

        assertThat(userSettingsRepository.findById(user.getId())).isEmpty();
        Integer remainingNotifs = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM notifications WHERE id = ?", Integer.class, notifId);
        assertThat(remainingNotifs).isZero();
    }

    private UserEntity createAndSaveUser(String email) {
        UserEntity user = userRepository.saveAndFlush(UserEntity.builder()
                .email(email)
                .passwordHash("$2a$10$dummyhashfortestingonly0123456789012345678901234567")
                .fullName("Test User")
                .roleTitle("Analyst")
                .role(UserRole.USER)
                .enabled(true)
                .build());
        userSettingsRepository.saveAndFlush(UserSettingsEntity.builder()
                .userId(user.getId())
                .build());
        return user;
    }
}
