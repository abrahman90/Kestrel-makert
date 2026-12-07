package com.kestrel.calendar.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

@Entity
@Table(name = "economic_events")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class EconomicEventEntity {

    private static final DateTimeFormatter UTC_TIME_FMT = DateTimeFormatter.ofPattern("HH:mm 'UTC'");

    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "event_date", nullable = false)
    private LocalDate eventDate;

    @Column(name = "event_time", nullable = false, length = 32)
    private String eventTime;

    @Column(name = "scheduled_at", nullable = false)
    private Instant scheduledAt;

    @Column(name = "country", nullable = false, length = 80)
    private String country;

    @Column(name = "currency", nullable = false, length = 16)
    private String currency;

    @Column(name = "event", nullable = false, length = 200)
    private String event;

    @Enumerated(EnumType.STRING)
    @Column(name = "impact", nullable = false, length = 16)
    private ImpactLevel impact;

    @Column(name = "previous", nullable = false, length = 40)
    @Builder.Default
    private String previous = "";

    @Column(name = "forecast", nullable = false, length = 40)
    @Builder.Default
    private String forecast = "";

    @Column(name = "actual", nullable = false, length = 40)
    @Builder.Default
    private String actual = "—";

    @Enumerated(EnumType.STRING)
    @Column(name = "surprise", length = 16)
    private EventSurprise surprise;

    @Column(name = "description", nullable = false, columnDefinition = "text")
    @Builder.Default
    private String description = "";

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void prePersist() {
        if (id == null) {
            id = UUID.randomUUID();
        }
        if (createdAt == null) {
            createdAt = Instant.now();
        }
        if (scheduledAt == null) {
            LocalDate baseDate = eventDate != null ? eventDate : LocalDate.now(ZoneOffset.UTC);
            scheduledAt = baseDate.atStartOfDay(ZoneOffset.UTC).toInstant();
        }
        if (eventDate == null) {
            eventDate = scheduledAt.atZone(ZoneOffset.UTC).toLocalDate();
        }
        if (eventTime == null || eventTime.isBlank()) {
            eventTime = scheduledAt.atZone(ZoneOffset.UTC).format(UTC_TIME_FMT);
        }
    }
}
