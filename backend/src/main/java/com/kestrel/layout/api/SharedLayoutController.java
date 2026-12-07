package com.kestrel.layout.api;

import com.kestrel.common.exception.KestrelException;
import com.kestrel.common.util.Timeframe;
import com.kestrel.layout.application.ChartLayoutView;
import com.kestrel.layout.application.LayoutShareService;
import com.kestrel.layout.application.SharedLayoutSnapshotView;
import com.kestrel.marketdata.application.CandleView;
import com.kestrel.marketdata.application.InstrumentView;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;

@RestController
@RequestMapping("/api/v1/shared/layouts")
@RequiredArgsConstructor
@Tag(name = "Shared Layouts", description = "Public read-only shared chart layouts and authenticated save-copy")
public class SharedLayoutController {

    private final LayoutShareService layoutShareService;

    @GetMapping("/{token}")
    @Operation(summary = "Fetch a public read-only shared layout snapshot (no owner identity; Cache-Control: no-store)")
    public ResponseEntity<SharedLayoutSnapshotResponse> getSharedLayout(@PathVariable("token") String token) {
        SharedLayoutSnapshotView snapshot = layoutShareService.getPublicSnapshot(token);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("X-Robots-Tag", "noindex")
                .body(SharedLayoutSnapshotResponse.from(snapshot));
    }

    @GetMapping("/{token}/quotes")
    @Operation(summary = "Fetch public instrument metadata/quotes for symbols included in a valid shared layout")
    public ResponseEntity<List<InstrumentView>> getSharedQuotes(@PathVariable("token") String token) {
        List<InstrumentView> quotes = layoutShareService.getPublicQuotes(token);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("X-Robots-Tag", "noindex")
                .body(quotes);
    }

    @GetMapping("/{token}/candles")
    @Operation(summary = "Fetch public OHLCV candles for a symbol included in a valid shared layout")
    public ResponseEntity<List<CandleView>> getSharedCandles(
            @PathVariable("token") String token,
            @RequestParam("symbol") String symbol,
            @RequestParam(value = "timeframe", defaultValue = "1h") String rawTimeframe,
            @RequestParam(value = "from", required = false) Long fromEpochSeconds,
            @RequestParam(value = "to", required = false) Long toEpochSeconds,
            @RequestParam(value = "limit", defaultValue = "300") int limit) {
        Timeframe tf;
        try {
            tf = Timeframe.fromCode(rawTimeframe);
        } catch (IllegalArgumentException ex) {
            throw KestrelException.badRequest("INVALID_TIMEFRAME", "Unsupported timeframe: " + rawTimeframe);
        }
        Instant from = fromEpochSeconds != null ? Instant.ofEpochSecond(fromEpochSeconds) : null;
        Instant to = toEpochSeconds != null ? Instant.ofEpochSecond(toEpochSeconds) : null;
        List<CandleView> candles = layoutShareService.getPublicCandles(token, symbol, tf, from, to, limit);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("X-Robots-Tag", "noindex")
                .body(candles);
    }

    @PostMapping("/{token}/save-copy")
    @Operation(summary = "Save a copy of a shared layout and its drawings into the authenticated caller's account")
    public ResponseEntity<ChartLayoutResponse> saveCopy(
            @PathVariable("token") String token,
            @Valid @RequestBody(required = false) CopyLayoutRequest request) {
        String optionalName = request != null ? request.name() : null;
        ChartLayoutView created = layoutShareService.saveCopyFromShare(token, optionalName);
        return ResponseEntity.status(HttpStatus.CREATED)
                .eTag("\"" + created.version() + "\"")
                .body(ChartLayoutResponse.from(created));
    }
}
