package com.kestrel.streaming.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kestrel.common.util.Timeframe;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class ClientMessageValidatorTest {

    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final Set<String> activeSymbols = Set.of("BTC/USD", "EUR/USD", "NVDA");

    @Test
    void acceptsValidPingSubscribeAndUnsubscribeCommands() {
        var ping = ClientMessageValidator.parseAndValidate("{\"action\":\"ping\"}", objectMapper, activeSymbols::contains);
        assertThat(ping.isValid()).isTrue();
        assertThat(ping.command().action()).isEqualTo(ClientMessageValidator.Action.PING);

        var sub = ClientMessageValidator.parseAndValidate(
                "{\"action\":\"subscribe\",\"symbols\":[\"BTC/USD\",\"EUR/USD\"],\"timeframes\":[\"1m\",\"1M\"]}",
                objectMapper, activeSymbols::contains);
        assertThat(sub.isValid()).isTrue();
        assertThat(sub.command().symbols()).containsExactly("BTC/USD", "EUR/USD");
        assertThat(sub.command().timeframes()).containsExactly(Timeframe.M1, Timeframe.MO1);

        var unsub = ClientMessageValidator.parseAndValidate(
                "{\"action\":\"unsubscribe\",\"symbols\":[\"BTC/USD\"]}",
                objectMapper, activeSymbols::contains);
        assertThat(unsub.isValid()).isTrue();
        assertThat(unsub.command().timeframes()).isEmpty();
    }

    @Test
    void rejectsWrongCaseSymbolsInvalidTimeframesAndMalformedJson() {
        var wrongCaseSymbol = ClientMessageValidator.parseAndValidate(
                "{\"action\":\"subscribe\",\"symbols\":[\"eur/usd\"]}",
                objectMapper, activeSymbols::contains);
        assertThat(wrongCaseSymbol.isValid()).isFalse();
        assertThat(wrongCaseSymbol.errorCode()).isEqualTo("UNKNOWN_SYMBOL");

        var wrongCaseTf = ClientMessageValidator.parseAndValidate(
                "{\"action\":\"subscribe\",\"symbols\":[\"EUR/USD\"],\"timeframes\":[\"1d\"]}",
                objectMapper, activeSymbols::contains);
        assertThat(wrongCaseTf.isValid()).isFalse();
        assertThat(wrongCaseTf.errorCode()).isEqualTo("INVALID_TIMEFRAME");

        var badAction = ClientMessageValidator.parseAndValidate(
                "{\"action\":\"delete\",\"symbols\":[\"EUR/USD\"]}",
                objectMapper, activeSymbols::contains);
        assertThat(badAction.isValid()).isFalse();
        assertThat(badAction.errorCode()).isEqualTo("INVALID_ACTION");

        var badJson = ClientMessageValidator.parseAndValidate("{not-json", objectMapper, activeSymbols::contains);
        assertThat(badJson.isValid()).isFalse();
        assertThat(badJson.errorCode()).isEqualTo("INVALID_JSON");
    }
}
