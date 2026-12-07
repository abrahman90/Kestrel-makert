package com.kestrel.marketdata.api;

import com.kestrel.marketdata.application.MarketDataQueryService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Arrays;
import java.util.List;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
@Tag(name = "Market Data", description = "Instrument catalog, live market quotes, and provider status")
public class MarketDataController {

    private final MarketDataQueryService marketDataQueryService;

    @GetMapping("/symbols")
    @Operation(summary = "List active instruments with latest quotes and indicators")
    public List<InstrumentResponse> listSymbols(
            @RequestParam(name = "category", required = false) String category,
            @RequestParam(name = "q", required = false) String query) {
        return marketDataQueryService.listSymbols(category, query).stream()
                .map(InstrumentResponse::from)
                .toList();
    }

    @GetMapping("/quotes")
    @Operation(summary = "Fetch latest quotes for a comma-separated list of symbols (e.g. ?symbols=NVDA,EUR/USD,BTC/USD)")
    public List<InstrumentResponse> getQuotes(@RequestParam(name = "symbols") String symbolsCsv) {
        List<String> symbols = Arrays.stream(symbolsCsv.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
        return marketDataQueryService.getQuotes(symbols).stream()
                .map(InstrumentResponse::from)
                .toList();
    }

    @GetMapping("/market/status")
    @Operation(summary = "Report market data provider status, Redis availability, credit usage, and unsupported symbols")
    public MarketStatusResponse getMarketStatus() {
        return MarketStatusResponse.from(marketDataQueryService.getMarketStatus());
    }
}
