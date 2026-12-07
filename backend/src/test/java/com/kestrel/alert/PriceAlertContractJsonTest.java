package com.kestrel.alert;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.kestrel.alert.api.AlertResponse;
import com.kestrel.alert.api.CreateAlertRequest;
import com.kestrel.alert.application.AlertView;
import com.kestrel.alert.domain.AlertCondition;
import com.kestrel.alert.domain.AlertNotificationMethod;
import com.kestrel.alert.domain.AlertRepeatMode;
import com.kestrel.alert.domain.AlertStatus;
import com.kestrel.notification.api.NotificationDto;
import com.kestrel.notification.application.NotificationView;
import com.kestrel.notification.domain.NotificationChannel;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Verifies exact JSON field names and enum strings against {@code PriceAlert} in
 * {@code src/types/market.ts} and {@code NotificationDto}.
 */
class PriceAlertContractJsonTest {

    private final ObjectMapper mapper = new ObjectMapper()
            .findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    @Test
    void alertResponseMatchesFrontendPriceAlertFieldsAndEnumStrings() throws Exception {
        UUID id = UUID.randomUUID();
        Instant createdAt = Instant.parse("2026-11-28T08:00:00Z");
        Instant triggeredAt = Instant.parse("2026-11-28T08:30:00Z");
        Instant expiresAt = Instant.parse("2026-12-28T08:00:00Z");

        AlertResponse response = AlertResponse.from(new AlertView(
                id,
                "BTC/USD",
                AlertCondition.CROSSES_ABOVE,
                new BigDecimal("95000.00"),
                new BigDecimal("94280.00"),
                List.of(AlertNotificationMethod.IN_APP, AlertNotificationMethod.EMAIL, AlertNotificationMethod.WEBHOOK),
                AlertStatus.TRIGGERED,
                AlertRepeatMode.ONCE,
                createdAt,
                triggeredAt,
                expiresAt,
                "Breakout above resistance",
                1L
        ));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(response));

        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("symbol").asText()).isEqualTo("BTC/USD");
        assertThat(json.get("condition").asText()).isEqualTo("Crossing Up");
        assertThat(json.get("targetPrice").asDouble()).isEqualTo(95000.0);
        assertThat(json.get("currentPriceAtCreate").asDouble()).isEqualTo(94280.0);
        assertThat(json.get("notificationMethod").get(0).asText()).isEqualTo("In-App");
        assertThat(json.get("notificationMethod").get(1).asText()).isEqualTo("Email");
        assertThat(json.get("notificationMethod").get(2).asText()).isEqualTo("Webhook");
        assertThat(json.get("status").asText()).isEqualTo("Triggered");
        assertThat(json.get("repeatMode").asText()).isEqualTo("ONCE");
        assertThat(json.get("createdAt").asText()).isEqualTo("2026-11-28T08:00:00Z");
        assertThat(json.get("triggeredAt").asText()).isEqualTo("2026-11-28T08:30:00Z");
        assertThat(json.get("expiresAt").asText()).isEqualTo("2026-12-28T08:00:00Z");
        assertThat(json.get("note").asText()).isEqualTo("Breakout above resistance");
        assertThat(json.get("version").asLong()).isEqualTo(1L);

        // Verify all 5 condition labels and all 4 status labels
        assertThat(AlertCondition.CROSSING.getLabel()).isEqualTo("Crossing");
        assertThat(AlertCondition.CROSSES_ABOVE.getLabel()).isEqualTo("Crossing Up");
        assertThat(AlertCondition.CROSSES_BELOW.getLabel()).isEqualTo("Crossing Down");
        assertThat(AlertCondition.GREATER_THAN.getLabel()).isEqualTo("Greater Than");
        assertThat(AlertCondition.LESS_THAN.getLabel()).isEqualTo("Less Than");

        assertThat(AlertStatus.ACTIVE.getLabel()).isEqualTo("Active");
        assertThat(AlertStatus.TRIGGERED.getLabel()).isEqualTo("Triggered");
        assertThat(AlertStatus.EXPIRED.getLabel()).isEqualTo("Expired");
        assertThat(AlertStatus.CANCELLED.getLabel()).isEqualTo("Cancelled");
    }

    @Test
    void deserializesFrontendShapedCreateAlertPayload() throws Exception {
        String frontendJson = """
                {
                  "symbol": "EUR/USD",
                  "condition": "Crossing Down",
                  "targetPrice": 1.0800,
                  "currentPriceAtCreate": 999.99,
                  "notificationMethod": ["In-App", "Email"],
                  "expiresAt": "2026-12-31T23:59:59Z",
                  "note": "Key daily support"
                }
                """;
        CreateAlertRequest req = mapper.readValue(frontendJson, CreateAlertRequest.class);
        assertThat(req.symbol()).isEqualTo("EUR/USD");
        assertThat(req.condition()).isEqualTo(AlertCondition.CROSSES_BELOW);
        assertThat(req.notificationMethod()).containsExactly(
                AlertNotificationMethod.IN_APP, AlertNotificationMethod.EMAIL);
    }

    @Test
    void notificationDtoMatchesContract() throws Exception {
        UUID id = UUID.randomUUID();
        UUID alertId = UUID.randomUUID();
        Instant sentAt = Instant.parse("2026-11-28T08:30:00Z");

        NotificationDto dto = NotificationDto.from(new NotificationView(
                id, alertId, NotificationChannel.IN_APP, "BTC/USD Crossing Up 95000", sentAt, null, false));
        JsonNode json = mapper.readTree(mapper.writeValueAsString(dto));

        assertThat(json.get("id").asText()).isEqualTo(id.toString());
        assertThat(json.get("alertId").asText()).isEqualTo(alertId.toString());
        assertThat(json.get("channel").asText()).isEqualTo("In-App");
        assertThat(json.get("message").asText()).isEqualTo("BTC/USD Crossing Up 95000");
        assertThat(json.get("sentAt").asText()).isEqualTo("2026-11-28T08:30:00Z");
        assertThat(json.get("readAt").isNull()).isTrue();
        assertThat(json.get("read").asBoolean()).isFalse();
    }
}
