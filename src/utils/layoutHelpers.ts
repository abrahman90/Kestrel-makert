import {
  ChartLayoutData,
  ChartStyle,
  IndicatorConfig,
  LayoutPairState,
  Timeframe,
} from '../types/market';
import { getBrowserTimeZone, isValidIanaTimeZone } from './chartTimezones';
import { DEFAULT_FAVORITE_TIMEFRAMES, isSupportedTimeframe, normalizeFavoriteTimeframes } from './timeframes';
import type { ChartVisualSettings } from '../components/charts/TradingChartCanvas';

export type LayoutSaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export interface LayoutConflictInfo {
  layoutId: string;
  layoutName: string;
  localVersion: number;
  serverVersion: number;
  message: string;
}

export function serializeLayoutTimezone(tz: string | undefined): string {
  if (!tz) return 'UTC';
  const trimmed = tz.trim();
  if (trimmed === 'UTC' || trimmed === 'exchange') return trimmed;
  if (trimmed === 'browser') return getBrowserTimeZone();
  if (isValidIanaTimeZone(trimmed)) return trimmed;
  return 'UTC';
}

export function sanitizeLayoutPairs(pairs: string[], validSymbols?: Set<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of pairs) {
    const sym = raw.trim();
    if (!sym || seen.has(sym)) continue;
    if (validSymbols && validSymbols.size > 0 && !validSymbols.has(sym)) continue;
    seen.add(sym);
    out.push(sym);
    if (out.length >= 100) break;
  }
  return out;
}

export function buildLayoutDataDocument(input: {
  pairs: string[];
  activePair?: string;
  pairStates: Record<string, LayoutPairState>;
  chartType: ChartStyle;
  indicators: IndicatorConfig[];
  visualSettings: ChartVisualSettings;
  ui: {
    rightPanelOpen: boolean;
    rightPanelTab: 'market' | 'objects';
    objectTreeOpen: boolean;
    hideAllDrawings: boolean;
    lockAllDrawings: boolean;
    crosshairEnabled: boolean;
  };
  validSymbols?: Set<string>;
}): ChartLayoutData {
  const pairs = sanitizeLayoutPairs(input.pairs, input.validSymbols);
  const activePair =
    input.activePair && (!input.validSymbols || input.validSymbols.size === 0 || input.validSymbols.has(input.activePair))
      ? input.activePair
      : pairs[0];

  const cleanPairStates: Record<string, LayoutPairState> = {};
  for (const [sym, st] of Object.entries(input.pairStates)) {
    if (!sym || !isSupportedTimeframe(st.timeframe)) continue;
    if (input.validSymbols && input.validSymbols.size > 0 && !input.validSymbols.has(sym)) continue;
    cleanPairStates[sym] = {
      timeframe: st.timeframe,
      ...(st.visibleRange
        ? {
            visibleRange: {
              ...(typeof st.visibleRange.fromTime === 'number' && Number.isFinite(st.visibleRange.fromTime)
                ? { fromTime: Math.round(st.visibleRange.fromTime) }
                : {}),
              ...(typeof st.visibleRange.toTime === 'number' && Number.isFinite(st.visibleRange.toTime)
                ? { toTime: Math.round(st.visibleRange.toTime) }
                : {}),
              ...(typeof st.visibleRange.visibleCount === 'number' && Number.isFinite(st.visibleRange.visibleCount)
                ? { visibleCount: Math.round(st.visibleRange.visibleCount) }
                : {}),
              ...(typeof st.visibleRange.rightOffset === 'number' && Number.isFinite(st.visibleRange.rightOffset)
                ? { rightOffset: Number(st.visibleRange.rightOffset.toFixed(2)) }
                : {}),
            },
          }
        : {}),
    };
  }

  const scaleMode: 'normal' | 'log' | 'percent' = input.visualSettings.percentScale
    ? 'percent'
    : input.visualSettings.logScale
    ? 'log'
    : 'normal';

  const doc: ChartLayoutData = {
    schemaVersion: 1,
    pairs,
    ...(activePair ? { activePair } : {}),
    pairStates: cleanPairStates,
    chartType: input.chartType,
    indicators: input.indicators.map((ind) => ({
      id: ind.id,
      enabled: ind.enabled,
      color: ind.color,
      params: { ...ind.params },
    })),
    settings: {
      chartTheme: input.visualSettings.chartTheme === 'dark' ? 'dark' : 'light',
      timezone: serializeLayoutTimezone(input.visualSettings.timezone),
      scaleMode,
      autoScale: Boolean(input.visualSettings.autoScale),
      rightOffsetBars: Math.max(0, Math.min(40, Math.round(input.visualSettings.rightOffsetBars ?? 12))),
      showGrid: Boolean(input.visualSettings.showGrid),
      showPriceLine: Boolean(input.visualSettings.showPriceLine),
      showVolume: Boolean(input.visualSettings.showVolume),
      favoriteTimeframes: normalizeFavoriteTimeframes(
        input.visualSettings.favoriteTimeframes ?? DEFAULT_FAVORITE_TIMEFRAMES
      ),
      colorByPrevClose: Boolean(input.visualSettings.colorByPrevClose ?? false),
      bodyVisible: input.visualSettings.bodyVisible ?? true,
      borderVisible: input.visualSettings.borderVisible ?? true,
      wickVisible: input.visualSettings.wickVisible ?? true,
      bodyUp: input.visualSettings.bodyUp || '#089981',
      bodyDown: input.visualSettings.bodyDown || '#F23645',
      borderUp: input.visualSettings.borderUp || '#089981',
      borderDown: input.visualSettings.borderDown || '#F23645',
      wickUp: input.visualSettings.wickUp || '#089981',
      wickDown: input.visualSettings.wickDown || '#F23645',
      pricePrecision: input.visualSettings.pricePrecision ?? 'default',
      statusLogo: input.visualSettings.statusLogo ?? true,
      statusTitleMode: input.visualSettings.statusTitleMode ?? 'name',
      statusMarketOpen: input.visualSettings.statusMarketOpen ?? true,
      statusOhlc: input.visualSettings.statusOhlc ?? true,
      statusBarChange: input.visualSettings.statusBarChange ?? true,
      statusVolume: input.visualSettings.statusVolume ?? true,
      statusLastDayChange: input.visualSettings.statusLastDayChange ?? true,
      statusBuySell: input.visualSettings.statusBuySell ?? true,
      statusIndicatorTitles: input.visualSettings.statusIndicatorTitles ?? true,
      statusIndicatorInputs: input.visualSettings.statusIndicatorInputs ?? true,
      statusIndicatorValues: input.visualSettings.statusIndicatorValues ?? true,
      scaleCurrencyAndUnit: input.visualSettings.scaleCurrencyAndUnit ?? 'hover',
      scaleModesVisibility: input.visualSettings.scaleModesVisibility ?? 'always',
      lockPriceToBarRatio: Boolean(input.visualSettings.lockPriceToBarRatio ?? false),
      priceToBarRatio:
        typeof input.visualSettings.priceToBarRatio === 'number' &&
        Number.isFinite(input.visualSettings.priceToBarRatio)
          ? input.visualSettings.priceToBarRatio
          : 1,
      scalesPlacement: input.visualSettings.scalesPlacement ?? 'right',
      noOverlappingLabels: input.visualSettings.noOverlappingLabels ?? true,
      showPlusButton: input.visualSettings.showPlusButton ?? true,
      showCountdown: input.visualSettings.showCountdown ?? true,
      symbolPriceLabelMode: input.visualSettings.symbolPriceLabelMode ?? 'name_value_line',
      symbolPriceLineColor: input.visualSettings.symbolPriceLineColor ?? '',
      prevDayCloseMode: input.visualSettings.prevDayCloseMode ?? 'hidden',
      prevDayCloseColor: input.visualSettings.prevDayCloseColor || '#787B86',
      backgroundType: input.visualSettings.backgroundType ?? 'solid',
      backgroundColor: input.visualSettings.backgroundColor ?? '',
      backgroundGradientEnd: input.visualSettings.backgroundGradientEnd ?? '',
      vertGridVisible: input.visualSettings.vertGridVisible ?? true,
      vertGridColor: input.visualSettings.vertGridColor ?? '',
      horzGridVisible: input.visualSettings.horzGridVisible ?? true,
      horzGridColor: input.visualSettings.horzGridColor ?? '',
      crosshairColor: input.visualSettings.crosshairColor ?? '',
      crosshairStyle: input.visualSettings.crosshairStyle ?? 'dashed',
      watermarkMode: input.visualSettings.watermarkMode ?? 'hidden',
      watermarkColor: input.visualSettings.watermarkColor || '#787B86',
      scaleTextColor: input.visualSettings.scaleTextColor ?? '',
      scaleFontSize:
        typeof input.visualSettings.scaleFontSize === 'number'
          ? Math.max(10, Math.min(14, Math.round(input.visualSettings.scaleFontSize)))
          : 11,
      scaleLinesColor: input.visualSettings.scaleLinesColor ?? '',
      navigationButtonsVisibility: input.visualSettings.navigationButtonsVisibility ?? 'always',
      paneButtonsVisibility: input.visualSettings.paneButtonsVisibility ?? 'hover',
      tradingBuySellButtons: input.visualSettings.tradingBuySellButtons ?? true,
      tradingShowPositions: input.visualSettings.tradingShowPositions ?? true,
      tradingShowOrders: input.visualSettings.tradingShowOrders ?? true,
      tradingExecutionMarkers: input.visualSettings.tradingExecutionMarkers ?? true,
      alertLinesVisible: input.visualSettings.alertLinesVisible ?? true,
      alertLineColor: input.visualSettings.alertLineColor || '#F59E0B',
      alertOnlyActive: Boolean(input.visualSettings.alertOnlyActive ?? false),
      alertVolumeEnabled: input.visualSettings.alertVolumeEnabled ?? true,
      alertVolumeLevel:
        typeof input.visualSettings.alertVolumeLevel === 'number'
          ? Math.max(0, Math.min(100, Math.round(input.visualSettings.alertVolumeLevel)))
          : 70,
      alertAutoHideToasts: input.visualSettings.alertAutoHideToasts ?? true,
      eventsIdeasMode: input.visualSettings.eventsIdeasMode ?? 'all',
      sessionBreaksVisible: Boolean(input.visualSettings.sessionBreaksVisible ?? false),
      sessionBreaksColor: input.visualSettings.sessionBreaksColor || '#2962FF',
      sessionBreaksStyle: input.visualSettings.sessionBreaksStyle ?? 'dashed',
      eventsEconomicVisible: Boolean(input.visualSettings.eventsEconomicVisible ?? false),
      eventsEconomicOnlyFuture: input.visualSettings.eventsEconomicOnlyFuture ?? true,
      eventsEconomicBreaksColor: input.visualSettings.eventsEconomicBreaksColor || '#F59E0B',
      eventsLatestNews: Boolean(input.visualSettings.eventsLatestNews ?? false),
      eventsNewsNotification: Boolean(input.visualSettings.eventsNewsNotification ?? false),
    },
    ui: {
      rightPanelOpen: Boolean(input.ui.rightPanelOpen),
      rightPanelTab: input.ui.rightPanelTab === 'objects' ? 'objects' : 'market',
      objectTreeOpen: Boolean(input.ui.objectTreeOpen),
      hideAllDrawings: Boolean(input.ui.hideAllDrawings),
      lockAllDrawings: Boolean(input.ui.lockAllDrawings),
      crosshairEnabled: Boolean(input.ui.crosshairEnabled),
    },
  };

  return doc;
}

export function applyLayoutSettingsToVisual(
  data: ChartLayoutData | undefined,
  fallback: ChartVisualSettings
): ChartVisualSettings {
  const s = data?.settings;
  if (!s) return fallback;
  const scaleMode = s.scaleMode;
  return {
    showGrid: typeof s.showGrid === 'boolean' ? s.showGrid : fallback.showGrid,
    showPriceLine: typeof s.showPriceLine === 'boolean' ? s.showPriceLine : fallback.showPriceLine,
    showVolume: typeof s.showVolume === 'boolean' ? s.showVolume : fallback.showVolume,
    logScale: scaleMode ? scaleMode === 'log' : fallback.logScale,
    percentScale: scaleMode ? scaleMode === 'percent' : fallback.percentScale,
    autoScale: typeof s.autoScale === 'boolean' ? s.autoScale : fallback.autoScale,
    chartTheme: s.chartTheme === 'dark' ? 'dark' : 'light',
    timezone: s.timezone ? serializeLayoutTimezone(s.timezone) : fallback.timezone,
    rightOffsetBars:
      typeof s.rightOffsetBars === 'number' && Number.isFinite(s.rightOffsetBars)
        ? Math.max(0, Math.min(40, Math.round(s.rightOffsetBars)))
        : fallback.rightOffsetBars,
    favoriteTimeframes: s.favoriteTimeframes
      ? normalizeFavoriteTimeframes(s.favoriteTimeframes)
      : fallback.favoriteTimeframes ?? [...DEFAULT_FAVORITE_TIMEFRAMES],
    colorByPrevClose:
      typeof s.colorByPrevClose === 'boolean' ? s.colorByPrevClose : fallback.colorByPrevClose ?? false,
    bodyVisible: typeof s.bodyVisible === 'boolean' ? s.bodyVisible : fallback.bodyVisible ?? true,
    borderVisible: typeof s.borderVisible === 'boolean' ? s.borderVisible : fallback.borderVisible ?? true,
    wickVisible: typeof s.wickVisible === 'boolean' ? s.wickVisible : fallback.wickVisible ?? true,
    bodyUp: typeof s.bodyUp === 'string' && s.bodyUp ? s.bodyUp : fallback.bodyUp ?? '#089981',
    bodyDown: typeof s.bodyDown === 'string' && s.bodyDown ? s.bodyDown : fallback.bodyDown ?? '#F23645',
    borderUp: typeof s.borderUp === 'string' && s.borderUp ? s.borderUp : fallback.borderUp ?? '#089981',
    borderDown: typeof s.borderDown === 'string' && s.borderDown ? s.borderDown : fallback.borderDown ?? '#F23645',
    wickUp: typeof s.wickUp === 'string' && s.wickUp ? s.wickUp : fallback.wickUp ?? '#089981',
    wickDown: typeof s.wickDown === 'string' && s.wickDown ? s.wickDown : fallback.wickDown ?? '#F23645',
    pricePrecision:
      s.pricePrecision === 'default' ||
      (typeof s.pricePrecision === 'number' && s.pricePrecision >= 0 && s.pricePrecision <= 8)
        ? s.pricePrecision
        : fallback.pricePrecision ?? 'default',
    statusLogo: typeof s.statusLogo === 'boolean' ? s.statusLogo : fallback.statusLogo ?? true,
    statusTitleMode: s.statusTitleMode ?? fallback.statusTitleMode ?? 'name',
    statusMarketOpen:
      typeof s.statusMarketOpen === 'boolean' ? s.statusMarketOpen : fallback.statusMarketOpen ?? true,
    statusOhlc: typeof s.statusOhlc === 'boolean' ? s.statusOhlc : fallback.statusOhlc ?? true,
    statusBarChange:
      typeof s.statusBarChange === 'boolean' ? s.statusBarChange : fallback.statusBarChange ?? true,
    statusVolume: typeof s.statusVolume === 'boolean' ? s.statusVolume : fallback.statusVolume ?? true,
    statusLastDayChange:
      typeof s.statusLastDayChange === 'boolean'
        ? s.statusLastDayChange
        : fallback.statusLastDayChange ?? true,
    statusBuySell:
      typeof s.statusBuySell === 'boolean' ? s.statusBuySell : fallback.statusBuySell ?? true,
    statusIndicatorTitles:
      typeof s.statusIndicatorTitles === 'boolean'
        ? s.statusIndicatorTitles
        : fallback.statusIndicatorTitles ?? true,
    statusIndicatorInputs:
      typeof s.statusIndicatorInputs === 'boolean'
        ? s.statusIndicatorInputs
        : fallback.statusIndicatorInputs ?? true,
    statusIndicatorValues:
      typeof s.statusIndicatorValues === 'boolean'
        ? s.statusIndicatorValues
        : fallback.statusIndicatorValues ?? true,
    scaleCurrencyAndUnit: s.scaleCurrencyAndUnit ?? fallback.scaleCurrencyAndUnit ?? 'hover',
    scaleModesVisibility: s.scaleModesVisibility ?? fallback.scaleModesVisibility ?? 'always',
    lockPriceToBarRatio:
      typeof s.lockPriceToBarRatio === 'boolean'
        ? s.lockPriceToBarRatio
        : fallback.lockPriceToBarRatio ?? false,
    priceToBarRatio:
      typeof s.priceToBarRatio === 'number' && Number.isFinite(s.priceToBarRatio)
        ? s.priceToBarRatio
        : fallback.priceToBarRatio ?? 1,
    scalesPlacement: s.scalesPlacement ?? fallback.scalesPlacement ?? 'right',
    noOverlappingLabels:
      typeof s.noOverlappingLabels === 'boolean'
        ? s.noOverlappingLabels
        : fallback.noOverlappingLabels ?? true,
    showPlusButton:
      typeof s.showPlusButton === 'boolean' ? s.showPlusButton : fallback.showPlusButton ?? true,
    showCountdown:
      typeof s.showCountdown === 'boolean' ? s.showCountdown : fallback.showCountdown ?? true,
    symbolPriceLabelMode: s.symbolPriceLabelMode ?? fallback.symbolPriceLabelMode ?? 'name_value_line',
    symbolPriceLineColor:
      typeof s.symbolPriceLineColor === 'string'
        ? s.symbolPriceLineColor
        : fallback.symbolPriceLineColor ?? '',
    prevDayCloseMode: s.prevDayCloseMode ?? fallback.prevDayCloseMode ?? 'hidden',
    prevDayCloseColor:
      typeof s.prevDayCloseColor === 'string' && s.prevDayCloseColor
        ? s.prevDayCloseColor
        : fallback.prevDayCloseColor ?? '#787B86',
    backgroundType: s.backgroundType ?? fallback.backgroundType ?? 'solid',
    backgroundColor:
      typeof s.backgroundColor === 'string' ? s.backgroundColor : fallback.backgroundColor ?? '',
    backgroundGradientEnd:
      typeof s.backgroundGradientEnd === 'string'
        ? s.backgroundGradientEnd
        : fallback.backgroundGradientEnd ?? '',
    vertGridVisible:
      typeof s.vertGridVisible === 'boolean' ? s.vertGridVisible : fallback.vertGridVisible ?? true,
    vertGridColor:
      typeof s.vertGridColor === 'string' ? s.vertGridColor : fallback.vertGridColor ?? '',
    horzGridVisible:
      typeof s.horzGridVisible === 'boolean' ? s.horzGridVisible : fallback.horzGridVisible ?? true,
    horzGridColor:
      typeof s.horzGridColor === 'string' ? s.horzGridColor : fallback.horzGridColor ?? '',
    crosshairColor:
      typeof s.crosshairColor === 'string' ? s.crosshairColor : fallback.crosshairColor ?? '',
    crosshairStyle: s.crosshairStyle ?? fallback.crosshairStyle ?? 'dashed',
    watermarkMode: s.watermarkMode ?? fallback.watermarkMode ?? 'hidden',
    watermarkColor:
      typeof s.watermarkColor === 'string' && s.watermarkColor
        ? s.watermarkColor
        : fallback.watermarkColor ?? '#787B86',
    scaleTextColor:
      typeof s.scaleTextColor === 'string' ? s.scaleTextColor : fallback.scaleTextColor ?? '',
    scaleFontSize:
      typeof s.scaleFontSize === 'number' && Number.isFinite(s.scaleFontSize)
        ? Math.max(10, Math.min(14, Math.round(s.scaleFontSize)))
        : fallback.scaleFontSize ?? 11,
    scaleLinesColor:
      typeof s.scaleLinesColor === 'string' ? s.scaleLinesColor : fallback.scaleLinesColor ?? '',
    navigationButtonsVisibility:
      s.navigationButtonsVisibility ?? fallback.navigationButtonsVisibility ?? 'always',
    paneButtonsVisibility: s.paneButtonsVisibility ?? fallback.paneButtonsVisibility ?? 'hover',
    tradingBuySellButtons:
      typeof s.tradingBuySellButtons === 'boolean'
        ? s.tradingBuySellButtons
        : fallback.tradingBuySellButtons ?? true,
    tradingShowPositions:
      typeof s.tradingShowPositions === 'boolean'
        ? s.tradingShowPositions
        : fallback.tradingShowPositions ?? true,
    tradingShowOrders:
      typeof s.tradingShowOrders === 'boolean'
        ? s.tradingShowOrders
        : fallback.tradingShowOrders ?? true,
    tradingExecutionMarkers:
      typeof s.tradingExecutionMarkers === 'boolean'
        ? s.tradingExecutionMarkers
        : fallback.tradingExecutionMarkers ?? true,
    alertLinesVisible:
      typeof s.alertLinesVisible === 'boolean'
        ? s.alertLinesVisible
        : fallback.alertLinesVisible ?? true,
    alertLineColor:
      typeof s.alertLineColor === 'string' && s.alertLineColor
        ? s.alertLineColor
        : fallback.alertLineColor ?? '#F59E0B',
    alertOnlyActive:
      typeof s.alertOnlyActive === 'boolean' ? s.alertOnlyActive : fallback.alertOnlyActive ?? false,
    alertVolumeEnabled:
      typeof s.alertVolumeEnabled === 'boolean'
        ? s.alertVolumeEnabled
        : fallback.alertVolumeEnabled ?? true,
    alertVolumeLevel:
      typeof s.alertVolumeLevel === 'number' && Number.isFinite(s.alertVolumeLevel)
        ? Math.max(0, Math.min(100, Math.round(s.alertVolumeLevel)))
        : fallback.alertVolumeLevel ?? 70,
    alertAutoHideToasts:
      typeof s.alertAutoHideToasts === 'boolean'
        ? s.alertAutoHideToasts
        : fallback.alertAutoHideToasts ?? true,
    eventsIdeasMode: s.eventsIdeasMode ?? fallback.eventsIdeasMode ?? 'all',
    sessionBreaksVisible:
      typeof s.sessionBreaksVisible === 'boolean'
        ? s.sessionBreaksVisible
        : fallback.sessionBreaksVisible ?? false,
    sessionBreaksColor:
      typeof s.sessionBreaksColor === 'string' && s.sessionBreaksColor
        ? s.sessionBreaksColor
        : fallback.sessionBreaksColor ?? '#2962FF',
    sessionBreaksStyle: s.sessionBreaksStyle ?? fallback.sessionBreaksStyle ?? 'dashed',
    eventsEconomicVisible:
      typeof s.eventsEconomicVisible === 'boolean'
        ? s.eventsEconomicVisible
        : fallback.eventsEconomicVisible ?? false,
    eventsEconomicOnlyFuture:
      typeof s.eventsEconomicOnlyFuture === 'boolean'
        ? s.eventsEconomicOnlyFuture
        : fallback.eventsEconomicOnlyFuture ?? true,
    eventsEconomicBreaksColor:
      typeof s.eventsEconomicBreaksColor === 'string' && s.eventsEconomicBreaksColor
        ? s.eventsEconomicBreaksColor
        : fallback.eventsEconomicBreaksColor ?? '#F59E0B',
    eventsLatestNews:
      typeof s.eventsLatestNews === 'boolean'
        ? s.eventsLatestNews
        : fallback.eventsLatestNews ?? false,
    eventsNewsNotification:
      typeof s.eventsNewsNotification === 'boolean'
        ? s.eventsNewsNotification
        : fallback.eventsNewsNotification ?? false,
  };
}

export function applyLayoutIndicators(
  data: ChartLayoutData | undefined,
  defaults: IndicatorConfig[]
): IndicatorConfig[] {
  if (!data?.indicators || !Array.isArray(data.indicators)) {
    return defaults.map((d) => ({ ...d, params: { ...d.params } }));
  }
  const byId = new Map(data.indicators.map((i) => [i.id, i]));
  return defaults.map((def) => {
    const saved = byId.get(def.id);
    if (!saved) return { ...def, params: { ...def.params } };
    return {
      ...def,
      enabled: typeof saved.enabled === 'boolean' ? saved.enabled : def.enabled,
      color: typeof saved.color === 'string' && saved.color ? saved.color : def.color,
      params: saved.params ? { ...def.params, ...saved.params } : { ...def.params },
    };
  });
}

export function formatChartExportFilename(
  symbol: string,
  timeframe: Timeframe,
  date: Date = new Date()
): string {
  const safeSym = symbol.replace(/[^a-zA-Z0-9_-]/g, '-');
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${safeSym}_${timeframe}_${yyyy}-${mm}-${dd}.png`;
}

export function parseSharedLayoutRoute(pathname: string): string | null {
  const match = /^\/shared\/([A-Za-z0-9_-]{8,128})\/?$/.exec(pathname.trim());
  return match ? match[1] : null;
}

export function formatLayoutTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export interface AutosaveControllerOptions<TPayload> {
  delayMs: number;
  onSave: (payload: TPayload) => Promise<void>;
  onConflict?: (serverVersion: number, err: unknown) => void;
  onError?: (err: unknown) => void;
}

export interface AutosaveController<TPayload> {
  schedule: (payload: TPayload) => void;
  flush: () => Promise<void>;
  cancel: () => void;
  hasPending: () => boolean;
}

/**
 * Pure debounced autosave controller supporting explicit flush, cancel,
 * and structured 409 optimistic-lock conflict detection.
 */
export function createAutosaveController<TPayload>(
  options: AutosaveControllerOptions<TPayload>
): AutosaveController<TPayload> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingPayload: TPayload | null = null;
  let inFlight = false;
  let queuedPayload: TPayload | null = null;

  const runSave = async (payload: TPayload) => {
    inFlight = true;
    try {
      await options.onSave(payload);
    } catch (err: unknown) {
      const apiErr = err as { status?: number; currentVersion?: number } | null;
      if (apiErr && apiErr.status === 409) {
        queuedPayload = null;
        options.onConflict?.(
          typeof apiErr.currentVersion === 'number' ? apiErr.currentVersion : -1,
          err
        );
      } else {
        options.onError?.(err);
      }
    } finally {
      inFlight = false;
      if (queuedPayload !== null) {
        const next = queuedPayload;
        queuedPayload = null;
        void runSave(next);
      }
    }
  };

  return {
    schedule(payload: TPayload) {
      pendingPayload = payload;
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        const toSend = pendingPayload;
        pendingPayload = null;
        if (toSend === null) return;
        if (inFlight) {
          queuedPayload = toSend;
        } else {
          void runSave(toSend);
        }
      }, options.delayMs);
    },
    async flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const toSend = pendingPayload;
      pendingPayload = null;
      if (toSend === null) return;
      if (inFlight) {
        queuedPayload = toSend;
        return;
      }
      await runSave(toSend);
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingPayload = null;
      queuedPayload = null;
    },
    hasPending() {
      return pendingPayload !== null || queuedPayload !== null || timer !== null;
    },
  };
}
