package com.kestrel.user.domain;

import com.kestrel.common.util.Timeframe;
import com.kestrel.common.util.TimeframeConverter;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import lombok.ToString;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "user_settings")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
@ToString(exclude = {"webhookUrl", "webhookSecret"})
public class UserSettingsEntity {

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Column(name = "timezone", nullable = false, length = 100)
    @Builder.Default
    private String timezone = "America/New_York (EST)";

    @Column(name = "base_currency", nullable = false, length = 10)
    @Builder.Default
    private String baseCurrency = "USD";

    @Convert(converter = TimeframeConverter.class)
    @Column(name = "default_timeframe", nullable = false, length = 8)
    @Builder.Default
    private Timeframe defaultTimeframe = Timeframe.H1;

    @Column(name = "confirm_order_ticket", nullable = false)
    @Builder.Default
    private boolean confirmOrderTicket = true;

    @Column(name = "live_tick_simulation", nullable = false)
    @Builder.Default
    private boolean liveTickSimulation = true;

    @Column(name = "notify_in_app", nullable = false)
    @Builder.Default
    private boolean notifyInApp = true;

    @Column(name = "notify_email", nullable = false)
    @Builder.Default
    private boolean notifyEmail = true;

    @Column(name = "notify_sound", nullable = false)
    @Builder.Default
    private boolean notifySound = false;

  
    @JdbcTypeCode(SqlTypes.SMALLINT)
    @Column(name = "alert_sound_volume", nullable = false)
    @Builder.Default
    private int alertSoundVolume = 70;
    
    @Column(name = "notify_economic_high", nullable = false)
    @Builder.Default
    private boolean notifyEconomicHigh = true;

    @Column(name = "session_timeout_mins", nullable = false)
    @Builder.Default
    private int sessionTimeoutMins = 60;

    @Column(name = "two_factor_enabled", nullable = false)
    @Builder.Default
    private boolean twoFactorEnabled = false;

    @Column(name = "language", nullable = false, length = 50)
    @Builder.Default
    private String language = "English (US)";

    @Column(name = "webhook_url", length = 512)
    private String webhookUrl;

    @Column(name = "webhook_secret", length = 128)
    private String webhookSecret;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = Instant.now();
    }
}
