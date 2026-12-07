import { DEFAULT_FAVORITE_TIMEFRAMES } from '../../../utils/timeframes';
import type { ChartVisualSettings } from '../TradingChartCanvas';

export const CHART_SETTINGS_TEMPLATES_STORAGE_KEY = 'kestrel_chart_settings_templates_v1';

export interface ChartSettingsTemplate {
  id: string;
  name: string;
  createdAt: string;
  settings: Partial<ChartVisualSettings>;
}

export function getDefaultVisualSettings(defaultTimezone: string): ChartVisualSettings {
  return {
    showGrid: true,
    showPriceLine: true,
    showVolume: true,
    logScale: false,
    percentScale: false,
    autoScale: true,
    chartTheme: 'light',
    timezone: defaultTimezone,
    rightOffsetBars: 12,
    favoriteTimeframes: [...DEFAULT_FAVORITE_TIMEFRAMES],
    // Symbol
    colorByPrevClose: false,
    bodyVisible: true,
    borderVisible: true,
    wickVisible: true,
    bodyUp: '#089981',
    bodyDown: '#F23645',
    borderUp: '#089981',
    borderDown: '#F23645',
    wickUp: '#089981',
    wickDown: '#F23645',
    pricePrecision: 'default',
    // Status line
    statusLogo: true,
    statusTitleMode: 'name',
    statusMarketOpen: true,
    statusOhlc: true,
    statusBarChange: true,
    statusVolume: true,
    statusLastDayChange: true,
    statusBuySell: true,
    statusIndicatorTitles: true,
    statusIndicatorInputs: true,
    statusIndicatorValues: true,
    legendOpacity: 0,
    // Scales and lines
    scaleCurrencyAndUnit: 'hover',
    scaleModesVisibility: 'always',
    lockPriceToBarRatio: false,
    priceToBarRatio: 1,
    scalesPlacement: 'right',
    noOverlappingLabels: true,
    showPlusButton: true,
    showCountdown: true,
    symbolPriceLabelMode: 'name_value_line',
    symbolPriceLineColor: '',
    prevDayCloseMode: 'hidden',
    prevDayCloseColor: '#787B86',
    // Canvas
    backgroundType: 'solid',
    backgroundColor: '',
    backgroundGradientEnd: '',
    vertGridVisible: true,
    vertGridColor: '',
    horzGridVisible: true,
    horzGridColor: '',
    crosshairColor: '',
    crosshairStyle: 'dashed',
    watermarkMode: 'hidden',
    watermarkColor: '#787B86',
    scaleTextColor: '',
    scaleFontSize: 11,
    scaleLinesColor: '',
    navigationButtonsVisibility: 'always',
    paneButtonsVisibility: 'hover',
    // Trading
    tradingBuySellButtons: true,
    tradingShowPositions: true,
    tradingShowOrders: true,
    tradingExecutionMarkers: true,
    // Alerts
    alertLinesVisible: true,
    alertLineColor: '#F59E0B',
    alertOnlyActive: false,
    alertVolumeEnabled: true,
    alertVolumeLevel: 70,
    alertAutoHideToasts: true,
    // Events
    eventsIdeasMode: 'all',
    sessionBreaksVisible: false,
    sessionBreaksColor: '#2962FF',
    sessionBreaksStyle: 'dashed',
    eventsEconomicVisible: false,
    eventsEconomicOnlyFuture: true,
    eventsEconomicBreaksColor: '#F59E0B',
    eventsLatestNews: false,
    eventsNewsNotification: false,
  };
}

export function loadChartSettingsTemplates(): ChartSettingsTemplate[] {
  try {
    const raw = window.localStorage.getItem(CHART_SETTINGS_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChartSettingsTemplate =>
        Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && item.settings)
    );
  } catch {
    return [];
  }
}

export function persistChartSettingsTemplates(templates: ChartSettingsTemplate[]): void {
  try {
    window.localStorage.setItem(CHART_SETTINGS_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore storage quota errors
  }
}

export function saveChartSettingsTemplate(
  name: string,
  settings: ChartVisualSettings
): ChartSettingsTemplate[] {
  const cleanName = name.trim().slice(0, 60);
  if (!cleanName) return loadChartSettingsTemplates();
  const existing = loadChartSettingsTemplates();
  const now = new Date().toISOString();
  const matchIdx = existing.findIndex((t) => t.name.toLowerCase() === cleanName.toLowerCase());
  const nextEntry: ChartSettingsTemplate = {
    id: matchIdx >= 0 ? existing[matchIdx].id : `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    createdAt: now,
    settings: { ...settings },
  };
  const updated =
    matchIdx >= 0
      ? existing.map((t, i) => (i === matchIdx ? nextEntry : t))
      : [nextEntry, ...existing];
  persistChartSettingsTemplates(updated);
  return updated;
}

export function deleteChartSettingsTemplate(id: string): ChartSettingsTemplate[] {
  const updated = loadChartSettingsTemplates().filter((t) => t.id !== id);
  persistChartSettingsTemplates(updated);
  return updated;
}
