import React, { Profiler, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BellPlus,
  Bookmark,
  Camera,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  GitCompare,
  LogOut,
  Maximize,
  Maximize2,
  Minimize2,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Rewind,
  RotateCcw,
  Search,
  Settings,
  Settings2,
  Shield,
  Sun,
  TrendingUp,
  Undo2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { kestrelApi, KestrelApiError } from '../../api/kestrelApi';
import { chartTelemetry } from '../../utils/chartTelemetry';
import { usePlatform } from '../../context/PlatformContext';
import {
  applyTemplateConfigToDrawing,
  clearLastUsedToolStyle,
  DEFAULT_DRAWING_TEMPLATES,
  extractTemplateConfigFromDrawing,
  getDefaultConfigForTool,
  hasStyleChangeInPatch,
  sanitizeTemplateConfigForBackend,
  saveLastUsedToolStyle,
} from '../../data/drawingTemplatesCatalog';
import {
  DEFAULT_FIB_LEVELS,
  getDrawingToolDef,
} from '../../data/drawingToolsCatalog';
import {
  Candle,
  ChartDrawing,
  ChartLayoutData,
  ChartLayoutDto,
  ChartLayoutSummaryDto,
  ChartStyle,
  CursorMode,
  DrawingCategoryId,
  DrawingTemplate,
  DrawingTemplateConfig,
  DrawingTool,
  IndicatorConfig,
  LayoutPairState,
  MagnetMode,
  Timeframe,
} from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import { getTimeframeDurationSeconds } from '../../utils/candleTimer';
import {
  chartCandleCache,
  HistoryEndState,
  mergeLatestWindowWithCached,
} from '../../utils/chartCandleCache';
import { ChartHistoryPrefetcher } from '../../utils/chartHistoryPrefetcher';
import { ChartContext, ChartLiveSeriesStore } from '../../utils/chartLiveSeriesStore';
import { ChartContextController } from '../../utils/chartContextController';
import { computeFlatCandleRatio } from '../../utils/chartPriceScale';
import { resolveMarketFreshness } from '../../utils/marketFreshness';
import {
  ensureDrawingTimestamps,
  indexToTimeSec,
  resolvePointFractionalIndex,
  resolvePositionForCandles,
  timeToFractionalIndex,
} from '../../utils/drawingTimeAnchor';
import {
  getDeletedDrawingIds,
  loadLocalDrawings,
  markDrawingsDeleted,
  mergeRemoteAndLocalDrawings,
  saveLocalDrawings,
} from '../../utils/drawingStorage';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';
import { UserAvatar } from '../ui/UserAvatar';
import { isAdminUser } from '../../utils/adminGuard';
import { Button, Modal, PriceChangeText, Select } from '../ui/DesignSystem';
import {
  DrawingContextualToolbar,
  SelectionBounds,
  VisualOrderAction,
} from './DrawingContextualToolbar';
import { DrawingObjectManager } from './DrawingObjectManager';
import { DrawingTemplateManager } from './DrawingTemplateManager';
import { DrawingToolbar } from './DrawingToolbar';
import { DrawingToolHelpModal } from './DrawingToolHelpModal';
import { FavoriteDrawingToolbar } from './FavoriteDrawingToolbar';
import { MobileChartControls } from './MobileChartControls';
import {
  DrawableToolId,
  loadFavoriteDrawingTools,
  saveFavoriteDrawingTools,
  SHOW_FAVORITES_BAR_STORAGE_KEY,
  toggleFavoriteDrawingTool,
} from '../../utils/drawingToolDocs';
import {
  CustomUserScript,
  IndicatorsMarketplaceModal,
  loadSavedCustomScripts,
} from './IndicatorsMarketplaceModal';
import { ChartBottomBar } from './ChartBottomBar';
import { LayoutMenu } from './LayoutMenu';
import {
  CreateLayoutModal,
  LayoutConflictModal,
  OpenLayoutModal,
  RenameLayoutModal,
  ShareLayoutModal,
} from './LayoutModals';
import { TimeframeSelector } from './TimeframeSelector';
import { ReplayControls } from './ReplayControls';
import { ProfileWorkspaceMenu } from './ProfileWorkspaceMenu';
import { ChartSettingsModal } from './settings/ChartSettingsModal';
import { PineScriptSettingsModal } from './PineScriptSettingsModal';
import { getDefaultVisualSettings } from './settings/settingsTemplates';
import { SymbolNewsAndStatsPanel } from './SymbolNewsAndStatsPanel';
import { WatchlistPanel } from './WatchlistPanel';
import { useSymbolNews } from '../../hooks/useSymbolNews';
import {
  ChartVisibleRangeSnapshot,
  ChartVisualSettings,
  MarketDataState,
  NavCommand,
  TradingChartCanvas,
} from './TradingChartCanvas';
import {
  DEFAULT_FAVORITE_TIMEFRAMES,
  getTimeframeOption,
  isSupportedTimeframe,
  normalizeFavoriteTimeframes,
  parseQuickTimeframeInput,
  SUPPORTED_TIMEFRAMES,
} from '../../utils/timeframes';
import {
  applyLayoutIndicators,
  applyLayoutSettingsToVisual,
  buildLayoutDataDocument,
  createAutosaveController,
  formatChartExportFilename,
  LayoutConflictInfo,
  LayoutSaveStatus,
} from '../../utils/layoutHelpers';
import {
  ChartRangePreset,
  checkHistoryCoverage,
  computeRangeFromEpoch,
  estimateCandleLimitForRange,
  getTimeframeSeconds,
} from '../../utils/chartRanges';
import {
  formatShortDate,
  normalizeSettingsTimezone,
  resolveEffectiveTimeZone,
} from '../../utils/chartTimezones';
import { filterClosedMarketWeekendCandles, mergePrependedCandles } from '../../utils/candleHistory';
import { getDefaultAlertCondition } from '../../utils/alertHelpers';

function toBackendDrawingPoints(
  points: { index: number; price: number; time?: number }[],
  candles: Candle[],
  timeframe: Timeframe
) {
  return points.map((p) => {
    const time =
      typeof p.time === 'number' && Number.isFinite(p.time) && p.time > 0
        ? Math.round(p.time)
        : indexToTimeSec(p.index, candles, timeframe);
    const idx = Math.round(p.index);
    return { time, price: p.price, index: idx };
  });
}

function toBackendPositionData(
  pos: ChartDrawing['positionData'],
  points: { index: number; price: number; time?: number }[],
  candles: Candle[],
  timeframe: Timeframe
) {
  if (!pos) return undefined;
  const startTime =
    typeof pos.startTime === 'number' && Number.isFinite(pos.startTime) && pos.startTime > 0
      ? Math.round(pos.startTime)
      : points[0]?.time ?? indexToTimeSec(pos.startIndex, candles, timeframe);
  const endTime =
    typeof pos.endTime === 'number' && Number.isFinite(pos.endTime) && pos.endTime > 0
      ? Math.round(pos.endTime)
      : points[1]?.time ?? indexToTimeSec(pos.endIndex, candles, timeframe);
  return {
    entryPrice: pos.entryPrice,
    takeProfit: pos.takeProfit,
    stopLoss: pos.stopLoss,
    startTime,
    endTime,
    startIndex: Math.round(pos.startIndex),
    endIndex: Math.round(pos.endIndex),
    positionSize: pos.positionSize,
    profitColor: pos.profitColor,
    lossColor: pos.lossColor,
    entryColor: pos.entryColor,
  };
}

function deepCloneDrawing(
  orig: ChartDrawing,
  options?: {
    targetSymbol?: string;
    indexShift?: number;
    timeShiftSec?: number;
    priceScale?: number;
    nameSuffix?: string;
  }
): ChartDrawing {
  const indexShift = options?.indexShift ?? 3;
  const timeShiftSec = options?.timeShiftSec ?? 0;
  const priceScale = options?.priceScale ?? 1;
  const basePrice = orig.points[0]?.price || orig.positionData?.entryPrice || 1;
  const mapPrice = (p: number) =>
    options?.targetSymbol && options.targetSymbol !== orig.symbol
      ? basePrice * priceScale + (p - basePrice) * priceScale
      : p * priceScale;

  return {
    ...orig,
    id: `dr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    version: undefined,
    symbol: options?.targetSymbol ?? orig.symbol,
    name: options?.nameSuffix ? `${orig.name} ${options.nameSuffix}` : orig.name,
    locked: false,
    points: orig.points.map((p) => ({
      index: p.index + indexShift,
      price: mapPrice(p.price),
      ...(typeof p.time === 'number' && Number.isFinite(p.time) && p.time > 0
        ? { time: Math.round(p.time + timeShiftSec) }
        : {}),
    })),
    fibLevels: orig.fibLevels ? orig.fibLevels.map((l) => ({ ...l })) : undefined,
    visibleIntervals: orig.visibleIntervals ? [...orig.visibleIntervals] : undefined,
    tableRows: orig.tableRows ? orig.tableRows.map((row) => [...row]) : undefined,
    positionData: orig.positionData
      ? {
          ...orig.positionData,
          entryPrice: mapPrice(orig.positionData.entryPrice),
          takeProfit: mapPrice(orig.positionData.takeProfit),
          stopLoss: mapPrice(orig.positionData.stopLoss),
          ...(typeof orig.positionData.startTime === 'number' &&
          Number.isFinite(orig.positionData.startTime)
            ? { startTime: Math.round(orig.positionData.startTime + timeShiftSec) }
            : {}),
          ...(typeof orig.positionData.endTime === 'number' &&
          Number.isFinite(orig.positionData.endTime)
            ? { endTime: Math.round(orig.positionData.endTime + timeShiftSec) }
            : {}),
          startIndex: orig.positionData.startIndex + indexShift,
          endIndex: orig.positionData.endIndex + indexShift,
        }
      : undefined,
  };
}

const INITIAL_INDICATORS: IndicatorConfig[] = [
  { id: 'volume', label: 'Volume Histogram', shortName: 'Vol', category: 'Overlay', enabled: true, color: '#089981', params: {} },
  { id: 'ema20', label: 'Exponential Moving Average (20)', shortName: 'EMA 20', category: 'Overlay', enabled: true, color: '#F0B90B', params: { period: 20 } },
  { id: 'ema50', label: 'Exponential Moving Average (50)', shortName: 'EMA 50', category: 'Overlay', enabled: true, color: '#2962FF', params: { period: 50 } },
  { id: 'sma200', label: 'Long-Term Moving Average (100)', shortName: 'SMA 100', category: 'Overlay', enabled: false, color: '#AB47BC', params: { period: 100 } },
  { id: 'bb', label: 'Bollinger Bands (20, 2)', shortName: 'BB(20,2)', category: 'Overlay', enabled: false, color: '#2962FF', params: { period: 20, mult: 2 } },
  { id: 'rsi', label: 'Relative Strength Index (14)', shortName: 'RSI(14)', category: 'Oscillator', enabled: true, color: '#AB47BC', params: { period: 14 } },
  { id: 'macd', label: 'MACD (12, 26, 9)', shortName: 'MACD', category: 'Oscillator', enabled: false, color: '#2962FF', params: { fast: 12, slow: 26, signal: 9 } },
];

const INITIAL_CATEGORY_TOOLS: Record<DrawingCategoryId, Exclude<DrawingTool, 'cursor'>> = {
  lines: 'trendline',
  channels: 'parallel_channel',
  pitchforks: 'pitchfork',
  fibonacci: 'fibonacci',
  gann: 'gann_box',
  forecasting: 'long_position',
  volume: 'anchored_vwap',
  measurement: 'measure',
  shapes: 'rectangle',
  annotations: 'text',
};

const STARTER_DRAWINGS: ChartDrawing[] = [
  {
    id: 'dr-init-1',
    symbol: 'NVDA',
    tool: 'horizontal',
    category: 'lines',
    name: 'Key Breakout Support',
    groupName: 'Macro Levels',
    points: [{ index: 145, price: 136.4 }],
    color: '#089981',
    lineWidth: 1.5,
    lineStyle: 'dashed',
    opacity: 0.9,
    visible: true,
    locked: false,
  },
  {
    id: 'dr-init-2',
    symbol: 'NVDA',
    tool: 'trendline',
    category: 'lines',
    name: 'Ascending Support Trend',
    groupName: 'Macro Levels',
    points: [
      { index: 122, price: 129.8 },
      { index: 175, price: 139.2 },
    ],
    color: '#2962FF',
    lineWidth: 2,
    lineStyle: 'solid',
    opacity: 1,
    extendRight: true,
    visible: true,
    locked: false,
  },
];

const TEMPLATES_STORAGE_KEY = 'kestrel_drawing_templates_v2';
const VISUAL_SETTINGS_STORAGE_KEY = 'kestrel_chart_visual_settings_v1';

function loadVisualSettings(defaultTimezone: string): ChartVisualSettings {
  const defaults = getDefaultVisualSettings(defaultTimezone);
  try {
    const raw = window.localStorage.getItem(VISUAL_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ChartVisualSettings>;
    const rawRightOffset =
      typeof parsed.rightOffsetBars === 'number' && Number.isFinite(parsed.rightOffsetBars)
        ? Math.max(0, Math.min(40, Math.round(parsed.rightOffsetBars)))
        : defaults.rightOffsetBars;
    const rawScaleFontSize =
      typeof parsed.scaleFontSize === 'number' && Number.isFinite(parsed.scaleFontSize)
        ? Math.max(10, Math.min(14, Math.round(parsed.scaleFontSize)))
        : defaults.scaleFontSize;
    return {
      ...defaults,
      ...parsed,
      chartTheme: parsed.chartTheme === 'dark' ? 'dark' : 'light',
      timezone: parsed.timezone || defaultTimezone,
      rightOffsetBars: rawRightOffset,
      scaleFontSize: rawScaleFontSize,
      favoriteTimeframes: normalizeFavoriteTimeframes(parsed.favoriteTimeframes),
      colorByPrevClose: typeof parsed.colorByPrevClose === 'boolean' ? parsed.colorByPrevClose : defaults.colorByPrevClose,
      bodyVisible: typeof parsed.bodyVisible === 'boolean' ? parsed.bodyVisible : defaults.bodyVisible,
      borderVisible: typeof parsed.borderVisible === 'boolean' ? parsed.borderVisible : defaults.borderVisible,
      wickVisible: typeof parsed.wickVisible === 'boolean' ? parsed.wickVisible : defaults.wickVisible,
      bodyUp: typeof parsed.bodyUp === 'string' && parsed.bodyUp ? parsed.bodyUp : defaults.bodyUp,
      bodyDown: typeof parsed.bodyDown === 'string' && parsed.bodyDown ? parsed.bodyDown : defaults.bodyDown,
      borderUp: typeof parsed.borderUp === 'string' && parsed.borderUp ? parsed.borderUp : defaults.borderUp,
      borderDown: typeof parsed.borderDown === 'string' && parsed.borderDown ? parsed.borderDown : defaults.borderDown,
      wickUp: typeof parsed.wickUp === 'string' && parsed.wickUp ? parsed.wickUp : defaults.wickUp,
      wickDown: typeof parsed.wickDown === 'string' && parsed.wickDown ? parsed.wickDown : defaults.wickDown,
    };
  } catch {
    return defaults;
  }
}

function loadCachedTemplates(): DrawingTemplate[] {
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return DEFAULT_DRAWING_TEMPLATES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as DrawingTemplate[];
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DRAWING_TEMPLATES;
}

function persistTemplatesCache(list: DrawingTemplate[]) {
  try {
    window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

function mergeTemplates(remote: DrawingTemplate[], local: DrawingTemplate[]): DrawingTemplate[] {
  const localById = new Map<string, DrawingTemplate>();
  const localByToolName = new Map<string, DrawingTemplate>();
  local.forEach((t) => {
    localById.set(t.id, t);
    localByToolName.set(`${t.tool}::${t.name.trim().toLowerCase()}`, t);
  });

  const byId = new Map<string, DrawingTemplate>();
  const seenToolNames = new Set<string>();

  // Prefer backend PostgreSQL templates first while preserving frontend-only fields
  // (e.g. saved Trendline label `text`, `textVAlign`, position info flags) from local cache
  remote.forEach((r) => {
    const key = `${r.tool}::${r.name.trim().toLowerCase()}`;
    seenToolNames.add(key);
    const l = localById.get(r.id) ?? localByToolName.get(key);
    if (l) {
      byId.set(r.id, {
        ...r,
        config: {
          ...r.config,
          ...(l.config.text !== undefined ? { text: l.config.text } : {}),
          ...(l.config.textVAlign !== undefined ? { textVAlign: l.config.textVAlign } : {}),
          ...(l.config.showBorder !== undefined ? { showBorder: l.config.showBorder } : {}),
          ...(l.config.showBackground !== undefined ? { showBackground: l.config.showBackground } : {}),
          ...(l.config.showMiddleLine !== undefined ? { showMiddleLine: l.config.showMiddleLine } : {}),
          ...(l.config.middleLineColor !== undefined ? { middleLineColor: l.config.middleLineColor } : {}),
          ...(l.config.middleLineWidth !== undefined ? { middleLineWidth: l.config.middleLineWidth } : {}),
          ...(l.config.middleLineStyle !== undefined ? { middleLineStyle: l.config.middleLineStyle } : {}),
          ...(r.config.positionStyle && l.config.positionStyle
            ? {
                positionStyle: {
                  ...r.config.positionStyle,
                  showPriceLabels: l.config.positionStyle.showPriceLabels,
                  compactStats: l.config.positionStyle.compactStats,
                  alwaysShowStats: l.config.positionStyle.alwaysShowStats,
                },
              }
            : {}),
        },
      });
    } else {
      byId.set(r.id, r);
    }
  });

  // Preserve any local-only custom templates not yet synced to backend
  local.forEach((t) => {
    const key = `${t.tool}::${t.name.trim().toLowerCase()}`;
    if (!t.isSystemDefault && !byId.has(t.id) && !seenToolNames.has(key)) {
      byId.set(t.id, t);
      seenToolNames.add(key);
    }
  });

  // Ensure built-in fallback defaults exist for tools that have no templates at all
  const representedTools = new Set(Array.from(byId.values()).map((t) => t.tool));
  DEFAULT_DRAWING_TEMPLATES.forEach((def) => {
    if (!representedTools.has(def.tool) && !byId.has(def.id)) {
      byId.set(def.id, def);
    }
  });
  return Array.from(byId.values());
}

export interface ChartWorkspaceProps {
  externalRightPanelOpen?: boolean;
  externalRightPanelTab?: 'market' | 'objects';
  onRightPanelStateChange?: (open: boolean, tab: 'market' | 'objects') => void;
  onDrawingCountChange?: (count: number) => void;
  onOpenAdmin?: () => void;
}

export function ChartWorkspace({
  externalRightPanelOpen,
  externalRightPanelTab,
  onRightPanelStateChange,
  onDrawingCountChange,
  onOpenAdmin,
}: ChartWorkspaceProps = {}) {
  const {
    theme,
    toggleTheme,
    authUser,
    setActiveScreen,
    instruments,
    selectedSymbol,
    setSelectedSymbol,
    timeframe,
    setTimeframe,
    wsConnected,
    subscribeCandleRefresh,
    subscribeTickStream,
    watchlists,
    activeWatchlistId,
    setActiveWatchlistId,
    addSymbolToWatchlist,
    removeSymbolFromWatchlist,
    alerts,
    updateAlertPrice,
    cancelAlert,
    settings,
    updateSettings,
    openCreateAlertModal,
    openNewsForSymbol,
    setIsSearchModalOpen,
    pushToast,
    unreadNotifications,
    audioUnlockState,
    unlockAlertAudio,
    logout,
    pineScripts,
    togglePineScriptVisibility,
    updatePineScriptInputs,
    duplicatePineScript,
    reorderPineScript,
    removePineScript,
    openPineScriptInEditor,
  } = usePlatform();

  const [pineSettingsScriptId, setPineSettingsScriptId] = useState<string | null>(null);
  const pineSettingsScript = useMemo(
    () => pineScripts.find((p) => p.id === pineSettingsScriptId) ?? null,
    [pineScripts, pineSettingsScriptId]
  );

  const [favoriteDrawingTools, setFavoriteDrawingTools] = useState<DrawableToolId[]>(() =>
    loadFavoriteDrawingTools()
  );
  const [showFavoritesBar, setShowFavoritesBar] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = window.localStorage.getItem(SHOW_FAVORITES_BAR_STORAGE_KEY);
      if (saved === 'false') return false;
      return true;
    } catch {
      return true;
    }
  });
  const [helpModalToolId, setHelpModalToolId] = useState<DrawableToolId | null>(null);

  const handleToggleFavoriteTool = useCallback((toolId: DrawableToolId) => {
    setFavoriteDrawingTools((prev) => {
      const next = toggleFavoriteDrawingTool(prev, toolId);
      saveFavoriteDrawingTools(next);
      return next;
    });
    setShowFavoritesBar(true);
    try {
      window.localStorage.setItem(SHOW_FAVORITES_BAR_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
  }, []);

  const handleToggleFavoritesBar = useCallback(() => {
    setShowFavoritesBar((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_FAVORITES_BAR_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const [showDrawingsPanel, setShowDrawingsPanel] = useState(true);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const exportImageRef = useRef<(() => string | null) | null>(null);
  const hoverPriceRef = useRef<number | null>(null);

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? instruments[0],
    [instruments, selectedSymbol]
  );

  const { items: matchedSymbolNews, matchedCurrencies } = useSymbolNews(instrument?.symbol);

  const [candles, setCandles] = useState<Candle[]>([]);
  const liveSeriesStoreRef = useRef<ChartLiveSeriesStore | null>(null);
  if (!liveSeriesStoreRef.current) {
    liveSeriesStoreRef.current = new ChartLiveSeriesStore();
  }
  const candlesRef = useRef<Candle[]>(candles);
  candlesRef.current =
    liveSeriesStoreRef.current.getCandles().length > 0
      ? liveSeriesStoreRef.current.getCandles()
      : candles;
  const [candlesLoading, setCandlesLoading] = useState<boolean>(true);
  const [coldStartPending, setColdStartPending] = useState<boolean>(false);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [candlesStale, setCandlesStale] = useState<boolean>(false);
  const [candlesRetrySeq, setCandlesRetrySeq] = useState<number>(0);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState<boolean>(false);
  const [hasMoreHistory, setHasMoreHistory] = useState<boolean>(true);
  const [historyEndState, setHistoryEndState] = useState<HistoryEndState>('more');
  const userMaxHistoryBars =
    authUser?.maxHistoryBars && authUser.maxHistoryBars > 0 ? authUser.maxHistoryBars : 5000;
  const [historyLimitBars, setHistoryLimitBars] = useState<number>(userMaxHistoryBars);
  const fetchingOlderRef = useRef<boolean>(false);
  const hasMoreHistoryRef = useRef<boolean>(true);
  const historyEndStateRef = useRef<HistoryEndState>('more');
  const prefetcherRef = useRef<ChartHistoryPrefetcher | null>(null);
  const oldestRequestedBeforeRef = useRef<number | null>(null);
  const olderHistoryAbortRef = useRef<AbortController | null>(null);
  const historySessionKeyRef = useRef<string>('');
  const contextControllerRef = useRef<ChartContextController | null>(null);
  const activeInstrumentRef = useRef(instrument);
  activeInstrumentRef.current = instrument;
  const userMaxHistoryBarsRef = useRef<number>(userMaxHistoryBars);
  userMaxHistoryBarsRef.current = userMaxHistoryBars;
  const sidebarPriceRef = useRef<HTMLSpanElement | null>(null);
  const sidebarBidAskRef = useRef<HTMLSpanElement | null>(null);
  const sidebarSpreadRef = useRef<HTMLSpanElement | null>(null);
  const tempIdToServerIdRef = useRef<Map<string, string>>(new Map());
  const pendingPatchesForTempIdRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const [compareCandles, setCompareCandles] = useState<Candle[] | null>(null);
  const [replay, setReplay] = useState<{
    phase: 'off' | 'selecting' | 'active';
    index: number;
    playing: boolean;
    speed: number;
  }>({
    phase: 'off',
    index: 0,
    playing: false,
    speed: 1,
  });
  const replayPhaseRef = useRef<'off' | 'selecting' | 'active'>(replay.phase);
  replayPhaseRef.current = replay.phase;
  const [chartStyle, setChartStyle] = useState<ChartStyle>('candles');
  const [indicators, setIndicators] = useState<IndicatorConfig[]>(INITIAL_INDICATORS);
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [categoryLastTool, setCategoryLastTool] =
    useState<Record<DrawingCategoryId, Exclude<DrawingTool, 'cursor'>>>(INITIAL_CATEGORY_TOOLS);

  // Drawings + Atomic Undo/Redo History Stack
  const [historyState, setHistoryState] = useState<{
    stack: ChartDrawing[][];
    idx: number;
  }>({
    stack: [[]],
    idx: 0,
  });
  const drawings = historyState.stack[historyState.idx] ?? [];

  const [templates, setTemplates] = useState<DrawingTemplate[]>(() => loadCachedTemplates());
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [watchlistSplitPct, setWatchlistSplitPct] = useState<number>(46);
  const rightPaneContainerRef = useRef<HTMLDivElement>(null);

  const handleRightSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = rightPaneContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      if (rect.height <= 0) return;
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setWatchlistSplitPct(Math.max(22, Math.min(72, pct)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Keep localStorage mirror in sync so templates & defaults never reset on refresh or logout
  useEffect(() => {
    persistTemplatesCache(templates);
  }, [templates]);

  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [selectionBounds, setSelectionBounds] = useState<SelectionBounds | null>(null);
  const [clipboardDrawing, setClipboardDrawing] = useState<ChartDrawing | null>(null);

  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [magnetMode, setMagnetMode] = useState<MagnetMode>('off');
  const [lastMagnetStrength, setLastMagnetStrength] = useState<'weak' | 'strong'>('weak');
  const [cursorMode, setCursorMode] = useState<CursorMode>('cross');
  const [zoomMode, setZoomMode] = useState(false);
  const [inlineTextEditSeq, setInlineTextEditSeq] = useState(0);
  const [hideAllDrawings, setHideAllDrawings] = useState(false);
  const [lockAllDrawings, setLockAllDrawings] = useState(false);
  const [crosshairEnabled, setCrosshairEnabled] = useState(true);

  const [compareSymbol, setCompareSymbol] = useState<string>('');
  const [rightPanelOpen, setRightPanelOpen] = useState(externalRightPanelOpen ?? true);
  const [objectTreeOpen, setObjectTreeOpen] = useState(true);
  const [rightPanelTab, setRightPanelTab] = useState<'market' | 'objects'>(
    externalRightPanelTab ?? 'market'
  );

  // Sync when the external RightWorkspaceDock toggles Watchlist or Object Tree
  useEffect(() => {
    if (typeof externalRightPanelOpen === 'boolean') {
      setRightPanelOpen(externalRightPanelOpen);
    }
  }, [externalRightPanelOpen]);

  useEffect(() => {
    if (externalRightPanelTab) {
      setRightPanelTab(externalRightPanelTab);
    }
  }, [externalRightPanelTab]);

  useEffect(() => {
    onRightPanelStateChange?.(rightPanelOpen, rightPanelTab);
  }, [rightPanelOpen, rightPanelTab, onRightPanelStateChange]);
  const [activeCommunityIndicators, setActiveCommunityIndicators] = useState<string[]>([]);
  const [customScripts, setCustomScripts] = useState<CustomUserScript[]>(() => loadSavedCustomScripts());
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [confirmRemoveAllOpen, setConfirmRemoveAllOpen] = useState(false);
  const [navCommand, setNavCommand] = useState<NavCommand | null>(null);
  const [activeRange, setActiveRange] = useState<ChartRangePreset | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [quickTfInput, setQuickTfInput] = useState<string | null>(null);
  const [quickTfError, setQuickTfError] = useState<string | null>(null);

  // Per-user chart layout state (Step 12 backend integration)
  const [layoutsList, setLayoutsList] = useState<ChartLayoutSummaryDto[]>([]);
  const [layoutsListLoading, setLayoutsListLoading] = useState(false);
  const [activeLayoutId, setActiveLayoutId] = useState<string | null>(null);
  const [layoutName, setLayoutName] = useState<string>('Default');
  const [layoutVersion, setLayoutVersion] = useState<number>(0);
  const [layoutAutoSave, setLayoutAutoSave] = useState<boolean>(true);
  const [layoutPairs, setLayoutPairs] = useState<string[]>([]);
  const [pairStates, setPairStates] = useState<Record<string, LayoutPairState>>({});
  const [layoutSaveStatus, setLayoutSaveStatus] = useState<LayoutSaveStatus>('saved');
  const [layoutSaveError, setLayoutSaveError] = useState<string | null>(null);
  const [layoutConflict, setLayoutConflict] = useState<LayoutConflictInfo | null>(null);
  const [conflictResolving, setConflictResolving] = useState(false);
  const [createLayoutModalOpen, setCreateLayoutModalOpen] = useState(false);
  const [renameLayoutModalOpen, setRenameLayoutModalOpen] = useState(false);
  const [openLayoutModalOpen, setOpenLayoutModalOpen] = useState(false);
  const [shareLayoutModalOpen, setShareLayoutModalOpen] = useState(false);

  const visibleRangeRef = useRef<ChartVisibleRangeSnapshot | null>(null);
  const pendingRestoreRangeRef = useRef<{
    symbol: string;
    range: ChartVisibleRangeSnapshot;
  } | null>(null);
  const layoutHydratedRef = useRef(false);
  const suppressDirtyRef = useRef(false);
  const lastSavedHashRef = useRef<string>('');
  const activeLayoutIdRef = useRef<string | null>(activeLayoutId);
  activeLayoutIdRef.current = activeLayoutId;
  const layoutVersionRef = useRef<number>(layoutVersion);
  layoutVersionRef.current = layoutVersion;
  const layoutNameRef = useRef<string>(layoutName);
  layoutNameRef.current = layoutName;
  const layoutAutoSaveRef = useRef<boolean>(layoutAutoSave);
  layoutAutoSaveRef.current = layoutAutoSave;
  const emptyLayoutModeRef = useRef<boolean>(false);

  const symbolListKey = useMemo(
    () => instruments.map((i) => i.symbol).join(','),
    [instruments]
  );
  const validSymbolSet = useMemo(
    () => new Set(symbolListKey ? symbolListKey.split(',') : []),
    [symbolListKey]
  );

  const [visualSettings, setVisualSettings] = useState<ChartVisualSettings>(() =>
    loadVisualSettings(normalizeSettingsTimezone(settings.timezone))
  );

  // Hydrate full chart workspace from a backend ChartLayoutDto
  const hydrateFromLayout = useCallback(
    (layout: ChartLayoutDto) => {
      suppressDirtyRef.current = true;
      setActiveLayoutId(layout.id);
      activeLayoutIdRef.current = layout.id;
      setLayoutName(layout.name);
      layoutNameRef.current = layout.name;
      setLayoutVersion(layout.version);
      layoutVersionRef.current = layout.version;
      setLayoutAutoSave(layout.autoSave);
      layoutAutoSaveRef.current = layout.autoSave;
      setLayoutConflict(null);
      setLayoutSaveError(null);

      const data = layout.data || { schemaVersion: 1, pairs: [] };
      const rawPairs = Array.isArray(data.pairs) ? data.pairs : [];
      const cleanedPairs = rawPairs.filter(
        (sym) => validSymbolSet.size === 0 || validSymbolSet.has(sym)
      );
      emptyLayoutModeRef.current = cleanedPairs.length === 0;
      setLayoutPairs(cleanedPairs);

      const nextPairStates: Record<string, LayoutPairState> = {};
      if (data.pairStates && typeof data.pairStates === 'object') {
        for (const [sym, st] of Object.entries(data.pairStates)) {
          if (st && isSupportedTimeframe(st.timeframe)) {
            nextPairStates[sym] = {
              timeframe: st.timeframe,
              ...(st.visibleRange ? { visibleRange: { ...st.visibleRange } } : {}),
            };
          }
        }
      }
      setPairStates(nextPairStates);

      const targetPair =
        data.activePair && (validSymbolSet.size === 0 || validSymbolSet.has(data.activePair))
          ? data.activePair
          : cleanedPairs[0];

      if (targetPair) {
        setSelectedSymbol(targetPair);
        const savedPairState = nextPairStates[targetPair];
        if (savedPairState && isSupportedTimeframe(savedPairState.timeframe)) {
          setTimeframe(savedPairState.timeframe);
        }
        if (
          savedPairState?.visibleRange &&
          (savedPairState.visibleRange.visibleCount !== undefined ||
            savedPairState.visibleRange.rightOffset !== undefined)
        ) {
          pendingRestoreRangeRef.current = {
            symbol: targetPair,
            range: {
              fromTime: savedPairState.visibleRange.fromTime,
              toTime: savedPairState.visibleRange.toTime,
              visibleCount: savedPairState.visibleRange.visibleCount ?? 85,
              rightOffset: savedPairState.visibleRange.rightOffset ?? -12,
            },
          };
        } else {
          pendingRestoreRangeRef.current = null;
        }
      } else {
        pendingRestoreRangeRef.current = null;
      }

      if (data.chartType) {
        setChartStyle(data.chartType);
      }

      const nextIndicators = applyLayoutIndicators(data, INITIAL_INDICATORS);
      setIndicators(nextIndicators);

      const nextVisual = applyLayoutSettingsToVisual(
        data,
        loadVisualSettings(normalizeSettingsTimezone(settings.timezone))
      );
      setVisualSettings(nextVisual);

      const ui = data.ui;
      const nextRightOpen = typeof ui?.rightPanelOpen === 'boolean' ? ui.rightPanelOpen : true;
      const nextRightTab = ui?.rightPanelTab === 'objects' ? 'objects' : 'market';
      const nextObjTree = typeof ui?.objectTreeOpen === 'boolean' ? ui.objectTreeOpen : true;
      const nextHide = typeof ui?.hideAllDrawings === 'boolean' ? ui.hideAllDrawings : false;
      const nextLock = typeof ui?.lockAllDrawings === 'boolean' ? ui.lockAllDrawings : false;
      const nextCrosshair = typeof ui?.crosshairEnabled === 'boolean' ? ui.crosshairEnabled : true;
      setRightPanelOpen(nextRightOpen);
      setRightPanelTab(nextRightTab);
      setObjectTreeOpen(nextObjTree);
      setHideAllDrawings(nextHide);
      setLockAllDrawings(nextLock);
      setCrosshairEnabled(nextCrosshair);

      const canonicalDoc = buildLayoutDataDocument({
        pairs: cleanedPairs,
        activePair: targetPair,
        pairStates: nextPairStates,
        chartType: data.chartType || 'candles',
        indicators: nextIndicators,
        visualSettings: nextVisual,
        ui: {
          rightPanelOpen: nextRightOpen,
          rightPanelTab: nextRightTab,
          objectTreeOpen: nextObjTree,
          hideAllDrawings: nextHide,
          lockAllDrawings: nextLock,
          crosshairEnabled: nextCrosshair,
        },
        validSymbols: validSymbolSet,
      });
      lastSavedHashRef.current = JSON.stringify(canonicalDoc);
      setLayoutSaveStatus('saved');
      layoutHydratedRef.current = true;
      window.setTimeout(() => {
        suppressDirtyRef.current = false;
      }, 0);
    },
    [validSymbolSet, setSelectedSymbol, setTimeframe, settings.timezone]
  );

  const hydrateFromLayoutRef = useRef(hydrateFromLayout);
  hydrateFromLayoutRef.current = hydrateFromLayout;
  const layoutBootstrapStartedRef = useRef(false);

  // Bootstrap layouts & restore user's last-opened layout ONCE on login / refresh
  // (never cancelled by live price ticks updating `instruments`)
  const hasInstruments = instruments.length > 0;
  useEffect(() => {
    if (!hasInstruments || layoutHydratedRef.current || layoutBootstrapStartedRef.current) return;
    layoutBootstrapStartedRef.current = true;
    let cancelled = false;
    setLayoutsListLoading(true);

    (async () => {
      try {
        const list = await kestrelApi.listLayouts();
        if (cancelled) return;
        setLayoutsList(list);

        let targetId: string | null = null;
        try {
          const lastOpened = await kestrelApi.getLastOpenedLayout();
          targetId = lastOpened.layoutId;
        } catch {
          targetId = list.find((l) => l.isLastOpened)?.id ?? list[0]?.id ?? null;
        }
        if (!targetId && list.length > 0) {
          targetId = list[0].id;
        }
        if (targetId && !cancelled) {
          const full = await kestrelApi.getLayout(targetId);
          if (!cancelled) {
            hydrateFromLayoutRef.current(full);
          }
        }
      } catch {
        layoutBootstrapStartedRef.current = false;
      } finally {
        if (!cancelled) setLayoutsListLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasInstruments]);

  // Keep layoutPairs & per-pair timeframe in sync as the user switches symbols or timeframes
  useEffect(() => {
    if (!layoutHydratedRef.current || suppressDirtyRef.current || !selectedSymbol) return;
    if (validSymbolSet.size > 0 && !validSymbolSet.has(selectedSymbol)) return;

    setLayoutPairs((prev) => {
      if (emptyLayoutModeRef.current && prev.length === 0) {
        return prev;
      }
      if (prev.includes(selectedSymbol)) return prev;
      return [...prev, selectedSymbol].slice(0, 100);
    });

    setPairStates((prev) => {
      const existing = prev[selectedSymbol];
      if (existing && existing.timeframe === timeframe) return prev;
      return {
        ...prev,
        [selectedSymbol]: {
          ...existing,
          timeframe,
        },
      };
    });
  }, [selectedSymbol, timeframe, validSymbolSet]);

  const currentLayoutDoc = useMemo<ChartLayoutData>(
    () =>
      buildLayoutDataDocument({
        pairs: layoutPairs,
        activePair: layoutPairs.length > 0 ? selectedSymbol : undefined,
        pairStates,
        chartType: chartStyle,
        indicators,
        visualSettings,
        ui: {
          rightPanelOpen,
          rightPanelTab,
          objectTreeOpen,
          hideAllDrawings,
          lockAllDrawings,
          crosshairEnabled,
        },
        validSymbols: validSymbolSet,
      }),
    [
      layoutPairs,
      selectedSymbol,
      pairStates,
      chartStyle,
      indicators,
      visualSettings,
      rightPanelOpen,
      rightPanelTab,
      objectTreeOpen,
      hideAllDrawings,
      lockAllDrawings,
      crosshairEnabled,
      validSymbolSet,
    ]
  );

  const currentLayoutDocRef = useRef<ChartLayoutData>(currentLayoutDoc);
  currentLayoutDocRef.current = currentLayoutDoc;

  const refreshLayoutsList = useCallback(async () => {
    setLayoutsListLoading(true);
    try {
      const list = await kestrelApi.listLayouts();
      setLayoutsList(list);
    } catch {
      // ignore transient errors
    } finally {
      setLayoutsListLoading(false);
    }
  }, []);

  const ensureActiveLayoutId = useCallback(async (): Promise<{ id: string; version: number }> => {
    if (activeLayoutIdRef.current) {
      return { id: activeLayoutIdRef.current, version: layoutVersionRef.current };
    }
    const lastOpened = await kestrelApi.getLastOpenedLayout();
    const full = await kestrelApi.getLayout(lastOpened.layoutId);
    setActiveLayoutId(full.id);
    activeLayoutIdRef.current = full.id;
    setLayoutName(full.name);
    layoutNameRef.current = full.name;
    setLayoutVersion(full.version);
    layoutVersionRef.current = full.version;
    setLayoutAutoSave(full.autoSave);
    layoutAutoSaveRef.current = full.autoSave;
    return { id: full.id, version: full.version };
  }, []);

  const persistLayoutData = useCallback(async (doc: ChartLayoutData) => {
    const resolved = await ensureActiveLayoutId();
    setLayoutSaveStatus('saving');
    setLayoutSaveError(null);
    const updated = await kestrelApi.updateLayout(
      resolved.id,
      { data: doc, autoSave: layoutAutoSaveRef.current },
      resolved.version
    );
    setLayoutVersion(updated.version);
    layoutVersionRef.current = updated.version;
    lastSavedHashRef.current = JSON.stringify(doc);
    setLayoutSaveStatus('saved');
    setLayoutsList((prev) =>
      prev.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              name: updated.name,
              updatedAt: updated.updatedAt,
              pairCount: Array.isArray(doc.pairs) ? doc.pairs.length : 0,
              version: updated.version,
              autoSave: updated.autoSave,
            }
          : item
      )
    );
  }, [ensureActiveLayoutId]);

  // Debounced autosave controller (1.5s debounce + 409 conflict handling)
  const autosaveControllerRef = useRef(
    createAutosaveController<ChartLayoutData>({
      delayMs: 1500,
      onSave: (doc) => persistLayoutData(doc),
      onConflict: (serverVersion, err) => {
        const message =
          err instanceof KestrelApiError
            ? err.message
            : 'Layout was updated in another session.';
        setLayoutSaveStatus('error');
        setLayoutSaveError('Version conflict');
        setLayoutConflict({
          layoutId: activeLayoutIdRef.current || '',
          layoutName: layoutNameRef.current,
          localVersion: layoutVersionRef.current,
          serverVersion,
          message,
        });
      },
      onError: (err) => {
        const message =
          err instanceof KestrelApiError
            ? err.message
            : 'Offline or server error while saving layout';
        setLayoutSaveStatus('error');
        setLayoutSaveError(message);
      },
    })
  );

  useEffect(() => {
    const controller = autosaveControllerRef.current;
    return () => controller.cancel();
  }, []);

  // Track unsaved changes & trigger 1.5s debounced auto-save when enabled
  useEffect(() => {
    if (!layoutHydratedRef.current || suppressDirtyRef.current || !activeLayoutId) return;
    const hash = JSON.stringify(currentLayoutDoc);
    if (hash === lastSavedHashRef.current) return;

    setLayoutSaveStatus('unsaved');
    if (layoutAutoSave) {
      autosaveControllerRef.current.schedule(currentLayoutDoc);
    }
  }, [currentLayoutDoc, activeLayoutId, layoutAutoSave]);

  // Warn before leaving the page when there are unsaved layout changes
  useEffect(() => {
    if (layoutSaveStatus !== 'unsaved' && layoutSaveStatus !== 'saving') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [layoutSaveStatus]);

  // Capture settled visible range into pairStates without triggering re-renders during panning
  const handleViewportSettled = useCallback(() => {
    if (!layoutHydratedRef.current || suppressDirtyRef.current || !selectedSymbol) return;
    const snap = visibleRangeRef.current;
    if (!snap) return;
    setPairStates((prev) => {
      const existing = prev[selectedSymbol];
      const prevRange = existing?.visibleRange;
      if (
        prevRange &&
        prevRange.visibleCount === snap.visibleCount &&
        prevRange.rightOffset === snap.rightOffset &&
        prevRange.fromTime === snap.fromTime &&
        prevRange.toTime === snap.toTime
      ) {
        return prev;
      }
      return {
        ...prev,
        [selectedSymbol]: {
          timeframe: existing?.timeframe ?? timeframe,
          visibleRange: { ...snap },
        },
      };
    });
  }, [selectedSymbol, timeframe]);

  const handleSaveLayoutNow = useCallback(async () => {
    if (!activeLayoutIdRef.current) return;
    autosaveControllerRef.current.cancel();
    try {
      await persistLayoutData(currentLayoutDocRef.current);
      pushToast({
        title: 'Layout saved',
        description: `"${layoutNameRef.current}" synced to your account`,
        variant: 'success',
      });
    } catch (err) {
      if (err instanceof KestrelApiError && err.status === 409) {
        setLayoutSaveStatus('error');
        setLayoutSaveError('Version conflict');
        setLayoutConflict({
          layoutId: activeLayoutIdRef.current,
          layoutName: layoutNameRef.current,
          localVersion: layoutVersionRef.current,
          serverVersion: err.currentVersion ?? -1,
          message: err.message,
        });
      } else {
        const message = err instanceof KestrelApiError ? err.message : 'Failed to save layout';
        setLayoutSaveStatus('error');
        setLayoutSaveError(message);
        pushToast({ title: 'Layout save failed', description: message, variant: 'error' });
      }
    }
  }, [persistLayoutData, pushToast]);

  const handleToggleAutoSave = useCallback(async () => {
    const id = activeLayoutIdRef.current;
    const nextAuto = !layoutAutoSaveRef.current;
    setLayoutAutoSave(nextAuto);
    layoutAutoSaveRef.current = nextAuto;
    if (!nextAuto) {
      autosaveControllerRef.current.cancel();
    }
    if (!id) return;
    try {
      const updated = await kestrelApi.updateLayout(
        id,
        {
          autoSave: nextAuto,
          ...(nextAuto && layoutSaveStatus === 'unsaved' ? { data: currentLayoutDocRef.current } : {}),
        },
        layoutVersionRef.current
      );
      setLayoutVersion(updated.version);
      layoutVersionRef.current = updated.version;
      if (nextAuto && layoutSaveStatus === 'unsaved') {
        lastSavedHashRef.current = JSON.stringify(currentLayoutDocRef.current);
        setLayoutSaveStatus('saved');
      }
      setLayoutsList((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, autoSave: updated.autoSave, version: updated.version } : item))
      );
    } catch (err) {
      if (err instanceof KestrelApiError && err.status === 409) {
        setLayoutConflict({
          layoutId: id,
          layoutName: layoutNameRef.current,
          localVersion: layoutVersionRef.current,
          serverVersion: err.currentVersion ?? -1,
          message: err.message,
        });
      }
    }
  }, [layoutSaveStatus]);

  const handleSelectLayout = useCallback(
    async (id: string) => {
      autosaveControllerRef.current.cancel();
      const full = await kestrelApi.getLayout(id);
      await kestrelApi.setLastOpenedLayout(id).catch(() => {});
      hydrateFromLayout(full);
      setLayoutsList((prev) => prev.map((l) => ({ ...l, isLastOpened: l.id === id })));
      pushToast({
        title: 'Layout opened',
        description: full.name,
        variant: 'info',
      });
    },
    [hydrateFromLayout, pushToast]
  );

  const handleCreateNewLayout = useCallback(
    async (name: string, startMode: 'current_pair' | 'empty') => {
      autosaveControllerRef.current.cancel();
      const initPairs =
        startMode === 'current_pair' && instrument?.symbol ? [instrument.symbol] : [];
      const initPairStates: Record<string, LayoutPairState> =
        startMode === 'current_pair' && instrument?.symbol
          ? { [instrument.symbol]: { timeframe } }
          : {};
      const freshVisual = loadVisualSettings(normalizeSettingsTimezone(settings.timezone));
      const data = buildLayoutDataDocument({
        pairs: initPairs,
        activePair: initPairs[0],
        pairStates: initPairStates,
        chartType: 'candles',
        indicators: INITIAL_INDICATORS,
        visualSettings: startMode === 'current_pair' ? visualSettings : freshVisual,
        ui: {
          rightPanelOpen: true,
          rightPanelTab: 'market',
          objectTreeOpen: true,
          hideAllDrawings: false,
          lockAllDrawings: false,
          crosshairEnabled: true,
        },
        validSymbols: validSymbolSet,
      });

      const created = await kestrelApi.createLayout({ name, data, autoSave: true });
      await kestrelApi.setLastOpenedLayout(created.id).catch(() => {});
      hydrateFromLayout(created);
      await refreshLayoutsList();
      pushToast({
        title: 'Layout created',
        description: `Switched to "${created.name}"`,
        variant: 'success',
      });
    },
    [
      instrument?.symbol,
      timeframe,
      settings.timezone,
      visualSettings,
      validSymbolSet,
      hydrateFromLayout,
      refreshLayoutsList,
      pushToast,
    ]
  );

  const handleRenameActiveLayout = useCallback(
    async (nextName: string) => {
      autosaveControllerRef.current.cancel();
      const resolved = await ensureActiveLayoutId();
      let updated: ChartLayoutDto;
      try {
        updated = await kestrelApi.updateLayout(resolved.id, { name: nextName }, resolved.version);
      } catch (err) {
        if (err instanceof KestrelApiError && err.status === 409) {
          const latest = await kestrelApi.getLayout(resolved.id);
          updated = await kestrelApi.updateLayout(resolved.id, { name: nextName }, latest.version);
        } else {
          throw err;
        }
      }
      setLayoutName(updated.name);
      layoutNameRef.current = updated.name;
      setLayoutVersion(updated.version);
      layoutVersionRef.current = updated.version;
      setLayoutsList((prev) => {
        const exists = prev.some((item) => item.id === updated.id);
        if (!exists) {
          return [
            {
              id: updated.id,
              name: updated.name,
              autoSave: updated.autoSave,
              version: updated.version,
              pairCount: Array.isArray(updated.data?.pairs) ? updated.data.pairs.length : 0,
              createdAt: updated.createdAt,
              updatedAt: updated.updatedAt,
              isLastOpened: true,
            },
            ...prev,
          ];
        }
        return prev.map((item) =>
          item.id === updated.id
            ? { ...item, name: updated.name, version: updated.version, updatedAt: updated.updatedAt }
            : item
        );
      });
      pushToast({ title: 'Layout renamed', description: updated.name, variant: 'success' });
    },
    [ensureActiveLayoutId, pushToast]
  );

  const handleRenameLayoutFromList = useCallback(
    async (layout: ChartLayoutSummaryDto, newName: string) => {
      const updated = await kestrelApi.updateLayout(layout.id, { name: newName }, layout.version);
      if (layout.id === activeLayoutIdRef.current) {
        setLayoutName(updated.name);
        layoutNameRef.current = updated.name;
        setLayoutVersion(updated.version);
        layoutVersionRef.current = updated.version;
      }
      setLayoutsList((prev) =>
        prev.map((item) =>
          item.id === updated.id
            ? { ...item, name: updated.name, version: updated.version, updatedAt: updated.updatedAt }
            : item
        )
      );
      pushToast({ title: 'Layout renamed', description: updated.name, variant: 'success' });
    },
    [pushToast]
  );

  const handleMakeLayoutCopy = useCallback(async () => {
    const id = activeLayoutIdRef.current;
    if (!id) return;
    try {
      if (layoutSaveStatus === 'unsaved') {
        await persistLayoutData(currentLayoutDocRef.current).catch(() => {});
      }
      const copied = await kestrelApi.copyLayout(id);
      await kestrelApi.setLastOpenedLayout(copied.id).catch(() => {});
      hydrateFromLayout(copied);
      await refreshLayoutsList();
      pushToast({
        title: 'Layout copied',
        description: `Opened "${copied.name}" with all drawings duplicated`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Copy failed',
        description: err instanceof KestrelApiError ? err.message : 'Could not copy layout',
        variant: 'error',
      });
    }
  }, [layoutSaveStatus, persistLayoutData, hydrateFromLayout, refreshLayoutsList, pushToast]);

  const handleDeleteLayout = useCallback(
    async (id: string) => {
      await kestrelApi.deleteLayout(id);
      const refreshed = await kestrelApi.listLayouts();
      setLayoutsList(refreshed);
      if (id === activeLayoutIdRef.current && refreshed.length > 0) {
        const next = refreshed[0];
        const full = await kestrelApi.getLayout(next.id);
        await kestrelApi.setLastOpenedLayout(next.id).catch(() => {});
        hydrateFromLayout(full);
      }
      pushToast({ title: 'Layout deleted', variant: 'info' });
    },
    [hydrateFromLayout, pushToast]
  );

  const handleReloadConflictServer = useCallback(async () => {
    if (!layoutConflict) return;
    setConflictResolving(true);
    try {
      autosaveControllerRef.current.cancel();
      const serverLayout = await kestrelApi.getLayout(layoutConflict.layoutId);
      hydrateFromLayout(serverLayout);
      setLayoutConflict(null);
      pushToast({
        title: 'Reloaded server version',
        description: `"${serverLayout.name}" updated to v${serverLayout.version}`,
        variant: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Reload failed',
        description: err instanceof KestrelApiError ? err.message : 'Could not fetch server version',
        variant: 'error',
      });
    } finally {
      setConflictResolving(false);
    }
  }, [layoutConflict, hydrateFromLayout, pushToast]);

  const handleSaveConflictAsNew = useCallback(async () => {
    if (!layoutConflict) return;
    setConflictResolving(true);
    try {
      autosaveControllerRef.current.cancel();
      const stamp = new Date().toISOString().slice(11, 16).replace(':', '');
      const candidateName = `${layoutConflict.layoutName.slice(0, 65)} (local ${stamp})`;
      const created = await kestrelApi.createLayout({
        name: candidateName,
        data: currentLayoutDocRef.current,
        autoSave: layoutAutoSaveRef.current,
      });
      await kestrelApi.setLastOpenedLayout(created.id).catch(() => {});
      hydrateFromLayout(created);
      setLayoutConflict(null);
      await refreshLayoutsList();
      pushToast({
        title: 'Saved as new layout',
        description: `Switched to "${created.name}"`,
        variant: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Could not save new layout',
        description: err instanceof KestrelApiError ? err.message : 'Please try again',
        variant: 'error',
      });
    } finally {
      setConflictResolving(false);
    }
  }, [layoutConflict, hydrateFromLayout, refreshLayoutsList, pushToast]);

  const handleSwitchLayoutPair = useCallback(
    (sym: string) => {
      emptyLayoutModeRef.current = false;
      setSelectedSymbol(sym);
      const saved = pairStates[sym];
      if (saved && isSupportedTimeframe(saved.timeframe)) {
        setTimeframe(saved.timeframe);
      }
      if (
        saved?.visibleRange &&
        (saved.visibleRange.visibleCount !== undefined || saved.visibleRange.rightOffset !== undefined)
      ) {
        pendingRestoreRangeRef.current = {
          symbol: sym,
          range: {
            fromTime: saved.visibleRange.fromTime,
            toTime: saved.visibleRange.toTime,
            visibleCount: saved.visibleRange.visibleCount ?? 85,
            rightOffset: saved.visibleRange.rightOffset ?? -12,
          },
        };
      }
    },
    [pairStates, setSelectedSymbol, setTimeframe]
  );

  const handleRemovePairFromLayout = useCallback(
    (sym: string) => {
      setLayoutPairs((prev) => {
        const next = prev.filter((p) => p !== sym);
        if (next.length === 0) {
          emptyLayoutModeRef.current = true;
        } else if (sym === selectedSymbol) {
          setSelectedSymbol(next[0]);
        }
        return next;
      });
    },
    [selectedSymbol, setSelectedSymbol]
  );

  // Persist chart layout visual settings (chartTheme, timezone, scale modes) locally
  useEffect(() => {
    try {
      window.localStorage.setItem(VISUAL_SETTINGS_STORAGE_KEY, JSON.stringify(visualSettings));
    } catch {
      // ignore storage errors
    }
  }, [visualSettings]);

  // If user has no saved chart layout timezone override yet, follow saved user settings timezone
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VISUAL_SETTINGS_STORAGE_KEY);
      if (!saved && settings.timezone) {
        const normalized = normalizeSettingsTimezone(settings.timezone);
        setVisualSettings((prev) => ({ ...prev, timezone: normalized }));
      }
    } catch {
      // ignore storage errors
    }
  }, [settings.timezone]);

  // Load persisted drawing templates from PostgreSQL and merge cleanly with local cache
  useEffect(() => {
    let cancelled = false;
    kestrelApi
      .listDrawingTemplates()
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setTemplates((prev) => {
            const merged = mergeTemplates(list, prev);
            persistTemplatesCache(merged);
            return merged;
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Single-source-of-truth helper: synchronizes right-sidebar price & Bid/Ask directly from the
  // liveSeriesStore tail candle (zero separate currentPrice copy, zero React commits per tick).
  const syncSidebarPriceDom = useCallback(
    (price: number | null, bid: number | null, ask: number | null) => {
      const inst = activeInstrumentRef.current;
      if (!inst) return;
      const dec = inst.decimals;
      const effectivePrice =
        typeof price === 'number' && Number.isFinite(price) && price > 0
          ? price
          : typeof inst.price === 'number' && Number.isFinite(inst.price) && inst.price > 0
            ? inst.price
            : null;
      const effectiveBid =
        typeof bid === 'number' && Number.isFinite(bid) && bid > 0 ? bid : effectivePrice;
      const effectiveAsk =
        typeof ask === 'number' && Number.isFinite(ask) && ask > 0 ? ask : effectivePrice;

      if (sidebarPriceRef.current) {
        sidebarPriceRef.current.textContent =
          effectivePrice !== null ? formatPrice(effectivePrice, dec) : 'No data';
      }
      if (sidebarBidAskRef.current) {
        sidebarBidAskRef.current.textContent = `${formatPrice(effectiveBid, dec)} / ${formatPrice(effectiveAsk, dec)}`;
      }
      if (sidebarSpreadRef.current) {
        const diff =
          effectiveAsk !== null && effectiveBid !== null ? Math.max(0, effectiveAsk - effectiveBid) : 0;
        if (diff > 0) {
          const pipFactor = dec >= 4 ? Math.pow(10, dec - 1) : Math.pow(10, dec);
          const pips = diff * pipFactor;
          sidebarSpreadRef.current.textContent =
            dec >= 3 ? `${pips.toFixed(1)} pips` : formatPrice(diff, dec);
        } else {
          sidebarSpreadRef.current.textContent = inst.spread || '—';
        }
      }

      // Sync browser tab title like TradingView (e.g. "XAUUSD 3,657.35 ▲ +0.89%")
      if (typeof document !== 'undefined') {
        const compactSym = inst.symbol.replace('/', '');
        if (effectivePrice === null) {
          const nextTitle = `${compactSym} · Kestrel Markets`;
          if (document.title !== nextTitle) {
            document.title = nextTitle;
          }
          return;
        }
        const tabPrice =
          effectivePrice >= 1000
            ? effectivePrice.toLocaleString('en-US', {
                minimumFractionDigits: dec,
                maximumFractionDigits: dec,
              })
            : effectivePrice.toFixed(dec);
        const pct =
          typeof inst.prevClose === 'number' && Number.isFinite(inst.prevClose) && inst.prevClose > 0
            ? ((effectivePrice - inst.prevClose) / inst.prevClose) * 100
            : inst.changePercent;
        const safePct = typeof pct === 'number' && Number.isFinite(pct) ? pct : 0;
        const arrow = safePct >= 0 ? '▲' : '▼';
        const sign = safePct >= 0 ? '+' : '';
        const nextTitle = `${compactSym} ${tabPrice} ${arrow} ${sign}${safePct.toFixed(2)}%`;
        if (document.title !== nextTitle) {
          document.title = nextTitle;
        }
      }
    },
    []
  );

  // Restore default tab title when leaving the Chart workspace
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        document.title = 'Kestrel Markets';
      }
    };
  }, []);

  // Sync sidebar DOM spans immediately on symbol/instrument changes and on every liveSeriesStore frame
  useLayoutEffect(() => {
    const store = liveSeriesStoreRef.current;
    const quote = store?.getQuoteSnapshot();
    syncSidebarPriceDom(quote?.price ?? null, quote?.bid ?? null, quote?.ask ?? null);
  }, [instrument?.symbol, instrument?.decimals, candles, syncSidebarPriceDom]);

  useEffect(() => {
    const store = liveSeriesStoreRef.current;
    if (!store) return;
    return store.subscribeFrame((snapshot) => {
      if (replayPhaseRef.current === 'active') return;
      if (snapshot.currentPrice !== null) {
        syncSidebarPriceDom(snapshot.currentPrice, snapshot.bid, snapshot.ask);
      }
    });
  }, [syncSidebarPriceDom]);

  // Single ChartContextController owning { symbol, timeframe, requestId }, strict loading -> live
  // gating, single setData() per switch, and single live tick subscription.
  const telemetryLoadIdRef = useRef<number | null>(null);
  const createSessionPrefetcherRef = useRef<
    ((ctx: ChartContext, initialEndState: HistoryEndState, maxBars: number) => ChartHistoryPrefetcher) | null
  >(null);

  createSessionPrefetcherRef.current = (
    ctx: ChartContext,
    initialEndState: HistoryEndState,
    maxBars: number
  ) => {
    prefetcherRef.current?.dispose();
    const store = liveSeriesStoreRef.current!;
    const prefetcher = new ChartHistoryPrefetcher({
      symbol: ctx.symbol,
      timeframe: ctx.timeframe,
      maxHistoryBars: maxBars,
      pageSize: 250,
      initialEndState,
      getCurrentCandles: () => store.getCandles(),
      fetchPage: ({ symbol: s, timeframe: tf, before, limit, signal }) =>
        kestrelApi.getCandlesWithMeta(s, tf, {
          before,
          limit,
          format: 'compact',
          signal,
        }),
      onPagePrepended: (olderCandles, nextState, limitBars) => {
        if (!store.matchesContext(ctx)) return 0;
        const latestSnapshot = store.getCandles();
        const cat = activeInstrumentRef.current?.category;
        const cleanedOlder = filterClosedMarketWeekendCandles(olderCandles, cat, ctx.timeframe);
        const merged = mergePrependedCandles(cleanedOlder, latestSnapshot);
        if (merged.prependedCount === 0) return 0;

        const capped =
          merged.candles.length > limitBars
            ? merged.candles.slice(merged.candles.length - limitBars)
            : merged.candles;
        const effectiveShift = capped.length - latestSnapshot.length;

        if (!store.prependHistory(capped, ctx)) return 0;
        candlesRef.current = store.getCandles();
        setCandles(capped);

        const more = nextState === 'more' || nextState === 'backfill_pending';
        hasMoreHistoryRef.current = more;
        historyEndStateRef.current = nextState;
        chartCandleCache.syncCandles(ctx.symbol, ctx.timeframe, capped, more, nextState);

        if (effectiveShift > 0) {
          commitDrawings(
            (prev) =>
              prev.map((d) => {
                if (d.symbol !== ctx.symbol) return d;
                return {
                  ...d,
                  points: d.points.map((p) => ({ ...p, index: p.index + effectiveShift })),
                  positionData: d.positionData
                    ? {
                        ...d.positionData,
                        startIndex: d.positionData.startIndex + effectiveShift,
                        endIndex: d.positionData.endIndex + effectiveShift,
                      }
                    : undefined,
                };
              }),
            false
          );
        }
        return Math.max(0, effectiveShift);
      },
      onStateChange: ({ loading, endState, limitBars }) => {
        if (!store.matchesContext(ctx)) return;
        fetchingOlderRef.current = loading;
        setLoadingOlderHistory(loading);
        historyEndStateRef.current = endState;
        setHistoryEndState(endState);
        setHistoryLimitBars(limitBars);
        const more = endState === 'more' || endState === 'backfill_pending';
        hasMoreHistoryRef.current = more;
        setHasMoreHistory(more);
        chartCandleCache.syncCandles(ctx.symbol, ctx.timeframe, store.getCandles(), more, endState);
      },
    });
    prefetcherRef.current = prefetcher;
    return prefetcher;
  };

  useEffect(() => {
    const store = liveSeriesStoreRef.current!;
    const unsubscribeStructural = store.subscribeStructural((nextCandles, reason) => {
      const ctx = store.getContext();
      if (!ctx) return;
      candlesRef.current = nextCandles;
      if (reason === 'rollover') {
        const snapshot = nextCandles.slice();
        setCandles(snapshot);
        chartCandleCache.syncCandles(ctx.symbol, ctx.timeframe, snapshot, hasMoreHistoryRef.current);
      }
    });

    const controller = new ChartContextController({
      store,
      fetchHistory: (ctx, signal) =>
        kestrelApi.getCandlesWithMeta(ctx.symbol, ctx.timeframe, {
          limit: 500,
          format: 'compact',
          signal,
        }),
      subscribeTicks: (symbol, listener) => subscribeTickStream(symbol, listener),
      subscribeBackfillRefresh: (symbol, tf, listener) =>
        subscribeCandleRefresh(symbol, tf, listener),
      onStopExtraResources: () => {
        prefetcherRef.current?.dispose();
        prefetcherRef.current = null;
        olderHistoryAbortRef.current?.abort();
        olderHistoryAbortRef.current = null;
        fetchingOlderRef.current = false;
        oldestRequestedBeforeRef.current = null;
      },
      onSwitchStarted: (ctx) => {
        const maxBars = userMaxHistoryBarsRef.current;
        historySessionKeyRef.current = `${ctx.symbol}|${ctx.timeframe}|${ctx.requestId}`;
        candlesRef.current = [];
        setCandles([]);
        setCandlesLoading(true);
        setCandlesStale(false);
        setLoadingOlderHistory(false);
        setHistoryLimitBars(maxBars);
        setCandlesError(null);
        setColdStartPending(false);
        setActiveRange(null);
        setHistoryNotice(null);
        hasMoreHistoryRef.current = true;
        historyEndStateRef.current = 'more';
        setHasMoreHistory(true);
        setHistoryEndState('more');

        const loadId = chartTelemetry.beginChartLoad(ctx.symbol, ctx.timeframe);
        telemetryLoadIdRef.current = loadId;
        controller.registerRaf(() => {
          if (store.matchesContext(ctx)) {
            chartTelemetry.markFirstCanvasPaint(loadId);
          }
        });
      },
      resolveInitialSeries: (ctx, res) => {
        const maxBars =
          typeof res.historyLimitBars === 'number' && res.historyLimitBars > 0
            ? res.historyLimitBars
            : userMaxHistoryBarsRef.current;
        const cached = chartCandleCache.get(ctx.symbol, ctx.timeframe);
        let usableCached: Candle[] | null = null;
        if (cached && cached.candles.length > 0) {
          const cachedDegraded =
            cached.stale || computeFlatCandleRatio(cached.candles, 100) > 0.02;
          if (cachedDegraded) {
            chartCandleCache.invalidate(ctx.symbol, ctx.timeframe);
          } else {
            usableCached = cached.candles;
          }
        }
        const inst = activeInstrumentRef.current;
        const rawMerged = usableCached
          ? mergeLatestWindowWithCached(res.candles, usableCached, maxBars)
          : res.candles;
        const mergedSeries = filterClosedMarketWeekendCandles(
          rawMerged,
          inst?.category,
          ctx.timeframe
        );
        const quoteHint =
          inst && inst.symbol === ctx.symbol
            ? { bid: inst.bid, ask: inst.ask }
            : undefined;
        return { candles: mergedSeries, quoteHint };
      },
      onHistoryApplied: (ctx, appliedSeries, res) => {
        const maxBars =
          typeof res.historyLimitBars === 'number' && res.historyLimitBars > 0
            ? res.historyLimitBars
            : userMaxHistoryBarsRef.current;
        setHistoryLimitBars(maxBars);

        const isColdStart =
          appliedSeries.length === 0 &&
          (res.backfillStatus === 'PENDING' || res.backfillStatus === 'REFRESHING');

        const cached = chartCandleCache.get(ctx.symbol, ctx.timeframe);
        let initialEndState: HistoryEndState = 'more';
        if (res.historyLimitReached || appliedSeries.length >= maxBars) {
          initialEndState = 'plan_limit';
        } else if (appliedSeries.length === 0) {
          initialEndState = isColdStart ? 'backfill_pending' : 'exhausted';
        } else if (
          cached &&
          cached.candles.length >= appliedSeries.length &&
          cached.historyEndState !== 'more'
        ) {
          initialEndState = cached.historyEndState;
        }
        const more = initialEndState === 'more' || initialEndState === 'backfill_pending';

        const seriesIsDegraded =
          res.stale || computeFlatCandleRatio(appliedSeries, 100) > 0.05;
        if (appliedSeries.length > 0 && !seriesIsDegraded) {
          chartCandleCache.set(ctx.symbol, ctx.timeframe, appliedSeries, {
            stale: res.stale,
            dataSource: res.dataSource,
            hasMoreHistory: more,
            historyEndState: initialEndState,
          });
        } else if (seriesIsDegraded) {
          chartCandleCache.invalidate(ctx.symbol, ctx.timeframe);
        }

        candlesRef.current = appliedSeries;
        setCandles(appliedSeries);
        setCandlesLoading(false);
        setColdStartPending(isColdStart);
        hasMoreHistoryRef.current = more;
        historyEndStateRef.current = initialEndState;
        setHasMoreHistory(more);
        setHistoryEndState(initialEndState);

        const prefetcher = createSessionPrefetcherRef.current?.(ctx, initialEndState, maxBars);
        const loadId = telemetryLoadIdRef.current;
        controller.registerRaf(() => {
          if (!store.matchesContext(ctx)) return;
          if (loadId !== null && appliedSeries.length > 0) {
            chartTelemetry.markFirstCandlesDrawn(loadId);
          }
          if (
            prefetcher &&
            replayPhaseRef.current === 'off' &&
            appliedSeries.length > 0 &&
            initialEndState === 'more'
          ) {
            prefetcher.startBackgroundPrefetch();
          }
        });

        // Cold-start fallback timer (automatically cleared on next switchContext)
        if (isColdStart) {
          controller.registerTimeout(() => {
            if (store.matchesContext(ctx)) {
              setCandlesRetrySeq((s) => s + 1);
            }
          }, 8000);
        }

        const latestBar = appliedSeries.length > 0 ? appliedSeries[appliedSeries.length - 1] : null;
        const isStaleSeries =
          res.stale || Boolean(latestBar?.dataSource?.toLowerCase().includes('stale'));
        setCandlesStale(isStaleSeries);
        const inst = activeInstrumentRef.current;
        if (inst) {
          const freshness = resolveMarketFreshness({
            instrumentStatus: inst.status,
            category: inst.category,
            candlesStale: isStaleSeries,
            latestCandleTimeSec: latestBar?.time ?? null,
            lastUpdatedAtIso: inst.lastUpdatedAt,
          });
          if (!isColdStart && !freshness.showNeutralLabel) {
            setHistoryNotice(null);
          }
        }

        if (pendingRestoreRangeRef.current && pendingRestoreRangeRef.current.symbol === ctx.symbol) {
          const r = pendingRestoreRangeRef.current.range;
          pendingRestoreRangeRef.current = null;
          setNavCommand((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            type: 'restore_range',
            visibleCount: r.visibleCount,
            rightOffset: r.rightOffset,
            fromTime: r.fromTime ?? null,
          }));
        }
      },
      onHistoryError: (ctx, err) => {
        const message =
          err instanceof Error && err.message
            ? err.message
            : `Unable to load ${ctx.symbol} (${ctx.timeframe}) candles right now. Please retry shortly.`;
        setCandles([]);
        setCandlesLoading(false);
        setCandlesError(message);
      },
      onLiveTickApplied: () => {
        setCandlesStale((prev) => (prev ? false : prev));
        setColdStartPending((prev) => (prev ? false : prev));
      },
      onBackfillRefreshed: (ctx) => {
        const currentBars = store.getCandles();
        if (currentBars.length === 0) {
          chartTelemetry.recordColdStartResolved(ctx.symbol, ctx.timeframe);
          chartCandleCache.invalidate(ctx.symbol, ctx.timeframe);
          setCandlesRetrySeq((s) => s + 1);
        } else {
          prefetcherRef.current?.notifyServerBackfillRefreshed();
        }
      },
    });

    contextControllerRef.current = controller;

    return () => {
      unsubscribeStructural();
      controller.dispose();
      contextControllerRef.current = null;
      store.dispose();
    };
  }, [subscribeTickStream, subscribeCandleRefresh]);

  // Single trigger calling switchContext(symbol, timeframe) on any symbol/timeframe change or cold-start retry
  useEffect(() => {
    if (!instrument?.symbol) return;
    void contextControllerRef.current?.switchContext(instrument.symbol, timeframe);
  }, [instrument?.symbol, timeframe, candlesRetrySeq, userMaxHistoryBars]);

  const drawingsHydratedKeyRef = useRef<string>('');

  // Load persisted drawings for active symbol & active layout (instant localStorage + backend sync)
  useEffect(() => {
    if (!instrument?.symbol) return;
    const sym = instrument.symbol;
    const layoutKey = `${sym}::${activeLayoutId ?? 'default'}`;
    let cancelled = false;

    // 1. Immediately hydrate from localStorage mirror so drawings & color edits survive refresh instantaneously
    const localCached = loadLocalDrawings(sym, activeLayoutId);
    if (localCached.length > 0) {
      setHistoryState((prev) => {
        const current = prev.stack[prev.idx] ?? [];
        const mergedImmediate = mergeRemoteAndLocalDrawings(current, localCached, getDeletedDrawingIds());
        return { stack: [mergedImmediate], idx: 0 };
      });
    }

    // 2. Sync with backend and merge safely (preserving canonical timestamps & local edits)
    kestrelApi
      .listDrawings(sym, activeLayoutId ?? undefined)
      .then((remote) => {
        if (cancelled) return;
        const activeCandles = candlesRef.current;
        const mapped: ChartDrawing[] = remote.map((d) => {
          const pts = d.points.map((p) => {
            const ptTime =
              typeof p.time === 'number' && Number.isFinite(p.time) && p.time > 0
                ? p.time
                : undefined;
            const resolvedIdx =
              ptTime !== undefined && activeCandles.length > 0
                ? timeToFractionalIndex(ptTime, activeCandles, timeframe)
                : typeof p.index === 'number'
                ? p.index
                : 0;
            return {
              index: resolvedIdx,
              price: Number(p.price),
              ...(ptTime !== undefined ? { time: ptTime } : {}),
            };
          });
          const rawPos = d.positionData;
          const mappedPos = rawPos
            ? {
                ...rawPos,
                startTime:
                  typeof rawPos.startTime === 'number' && rawPos.startTime > 0
                    ? rawPos.startTime
                    : pts[0]?.time,
                endTime:
                  typeof rawPos.endTime === 'number' && rawPos.endTime > 0
                    ? rawPos.endTime
                    : pts[1]?.time,
              }
            : undefined;
          return {
            ...d,
            labelText: d.text ?? '',
            points: pts,
            positionData: mappedPos,
          };
        });
        const latestLocal = loadLocalDrawings(sym, activeLayoutId);
        const merged = mergeRemoteAndLocalDrawings(mapped, latestLocal, getDeletedDrawingIds());
        drawingsHydratedKeyRef.current = layoutKey;
        saveLocalDrawings(sym, activeLayoutId, merged);
        setHistoryState({ stack: [merged], idx: 0 });
        setSelectedDrawingId(null);
      })
      .catch(() => {
        if (cancelled) return;
        drawingsHydratedKeyRef.current = layoutKey;
        if (localCached.length > 0) {
          setHistoryState({ stack: [localCached], idx: 0 });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [instrument?.symbol, activeLayoutId]);

  useEffect(() => {
    if (!selectedDrawingId) {
      setSelectionBounds(null);
    }
  }, [selectedDrawingId]);

  const commitDrawings = useCallback(
    (updater: (prev: ChartDrawing[]) => ChartDrawing[], recordHistory = true) => {
      setHistoryState((prev) => {
        if (!recordHistory) {
          const copy = [...prev.stack];
          const nextList = updater(copy[prev.idx] ?? []);
          copy[prev.idx] = nextList;
          if (instrument?.symbol) {
            saveLocalDrawings(instrument.symbol, activeLayoutIdRef.current, nextList);
          }
          return { stack: copy, idx: prev.idx };
        }
        const sliced = prev.stack.slice(0, prev.idx + 1);
        const nextList = updater(sliced[sliced.length - 1] ?? []);
        if (instrument?.symbol) {
          saveLocalDrawings(instrument.symbol, activeLayoutIdRef.current, nextList);
        }
        const nextStack = [...sliced, nextList].slice(-40);
        return {
          stack: nextStack,
          idx: nextStack.length - 1,
        };
      });
    },
    [instrument?.symbol]
  );

  const canUndo = historyState.idx > 0;
  const canRedo = historyState.idx < historyState.stack.length - 1;

  const handleUndo = useCallback(() => {
    setHistoryState((prev) =>
      prev.idx > 0 ? { ...prev, idx: prev.idx - 1 } : prev
    );
    setSelectedDrawingId(null);
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryState((prev) =>
      prev.idx < prev.stack.length - 1 ? { ...prev, idx: prev.idx + 1 } : prev
    );
    setSelectedDrawingId(null);
  }, []);

  const handleSelectTool = useCallback((tool: DrawingTool) => {
    setZoomMode(false);
    setActiveTool(tool);
    if (tool !== 'cursor') {
      setSelectedDrawingId(null);
      const def = getDrawingToolDef(tool);
      if (def) {
        setCategoryLastTool((prev) => ({ ...prev, [def.category]: tool }));
      }
    }
  }, []);

  const handleToggleMagnetMode = useCallback(() => {
    setMagnetMode((cur) => (cur === 'off' ? lastMagnetStrength : 'off'));
  }, [lastMagnetStrength]);

  const handleChangeMagnetMode = useCallback((next: MagnetMode) => {
    setMagnetMode(next);
    if (next === 'weak' || next === 'strong') {
      setLastMagnetStrength(next);
    }
  }, []);

  const persistCreatedDrawing = useCallback(
    (tempId: string, obj: ChartDrawing) => {
      const stamped = ensureDrawingTimestamps(obj, candlesRef.current, timeframe);
      const backendPts = toBackendDrawingPoints(stamped.points, candlesRef.current, timeframe);
      const backendPos = toBackendPositionData(
        stamped.positionData,
        stamped.points,
        candlesRef.current,
        timeframe
      );

      kestrelApi
        .createDrawing({
          layoutId: activeLayoutIdRef.current ?? undefined,
          symbol: stamped.symbol,
          tool: stamped.tool,
          name: stamped.name,
          groupName: stamped.groupName,
          points: backendPts,
          color: stamped.color,
          fillColor: stamped.fillColor,
          fillOpacity: stamped.fillOpacity,
          textColor: stamped.textColor,
          lineWidth: stamped.lineWidth,
          lineStyle: stamped.lineStyle,
          opacity: stamped.opacity,
          fontFamily: stamped.fontFamily,
          fontSize: stamped.fontSize,
          textAlign: stamped.textAlign,
          backgroundColor: stamped.backgroundColor,
          borderColor: stamped.borderColor,
          extendLeft: stamped.extendLeft,
          extendRight: stamped.extendRight,
          visible: stamped.visible,
          visibleIntervals: stamped.visibleIntervals,
          locked: stamped.locked,
          text: (stamped.labelText ?? stamped.text ?? '').trim() || undefined,
          showLabels: stamped.showLabels,
          fibLevels: stamped.fibLevels,
          tableRows: stamped.tableRows,
          positionData: backendPos,
        })
        .then((saved) => {
          tempIdToServerIdRef.current.set(tempId, saved.id);
          commitDrawings(
            (prev) =>
              prev.map((d) =>
                d.id === tempId
                  ? { ...d, id: saved.id, version: saved.version }
                  : d
              ),
            false
          );
          setSelectedDrawingId((cur) => (cur === tempId ? saved.id : cur));

          // Flush any style/color/position edits made while createDrawing was still in-flight!
          const pendingPatch = pendingPatchesForTempIdRef.current.get(tempId);
          if (pendingPatch) {
            pendingPatchesForTempIdRef.current.delete(tempId);
            kestrelApi
              .updateDrawing(saved.id, pendingPatch, saved.version)
              .then((updated) => {
                commitDrawings(
                  (prev) =>
                    prev.map((d) =>
                      d.id === saved.id ? { ...d, version: updated.version } : d
                    ),
                  false
                );
              })
              .catch(() => {
                // Retry once without version guard
                kestrelApi.updateDrawing(saved.id, pendingPatch).catch(() => {});
              });
          }
        })
        .catch(() => {});
    },
    [timeframe, commitDrawings]
  );

  const handleAddDrawing = useCallback(
    (partial: Omit<ChartDrawing, 'id' | 'name' | 'groupName'>) => {
      const def = getDrawingToolDef(partial.tool);
      const countSame = drawings.filter(
        (d) => d.symbol === partial.symbol && d.tool === partial.tool
      ).length;
      const tempId = `dr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const name = `${def?.name ?? partial.tool} ${countSame + 1}`;
      const groupName =
        partial.category === 'fibonacci' || partial.category === 'gann'
          ? 'Fibonacci & Gann'
          : partial.category === 'volume'
          ? 'Volume Zones'
          : partial.category === 'annotations'
          ? 'Annotations'
          : partial.category === 'forecasting'
          ? 'Trade Setups'
          : 'Default';
      const fibLevels =
        partial.fibLevels ??
        (partial.category === 'fibonacci' ? DEFAULT_FIB_LEVELS.map((l) => ({ ...l })) : undefined);
      const initialLabel = (partial.labelText ?? partial.text ?? '').trim();

      const rawObj: ChartDrawing = {
        ...partial,
        id: tempId,
        name,
        groupName,
        text: initialLabel,
        labelText: initialLabel,
        locked: lockAllDrawings,
        fibLevels,
      };
      const newObj = ensureDrawingTimestamps(rawObj, candles, timeframe);
      commitDrawings((prev) => [...prev, newObj], true);
      if (!stayInDrawingMode) {
        setActiveTool('cursor');
        setSelectedDrawingId(tempId);
      }

      persistCreatedDrawing(tempId, newObj);
    },
    [drawings, candles, timeframe, commitDrawings, stayInDrawingMode, lockAllDrawings, persistCreatedDrawing]
  );

  const handleUpdateDrawing = useCallback(
    (id: string, patch: Partial<ChartDrawing>, recordHistory = true) => {
      const existing = drawings.find((d) => d.id === id);
      const normalizedPatch: Partial<ChartDrawing> = { ...patch };
      if (patch.labelText !== undefined || patch.text !== undefined) {
        const synced = patch.labelText !== undefined ? patch.labelText : patch.text ?? '';
        normalizedPatch.text = synced;
        normalizedPatch.labelText = synced;
      }
      commitDrawings(
        (prev) => prev.map((d) => (d.id === id ? { ...d, ...normalizedPatch } : d)),
        recordHistory
      );
      if (!recordHistory || !existing) return;

      // Auto-remember edited style as the new default for this tool (TradingView behavior)
      if (hasStyleChangeInPatch(normalizedPatch, existing)) {
        const mergedDrawing: ChartDrawing = { ...existing, ...normalizedPatch };
        saveLastUsedToolStyle(existing.tool, extractTemplateConfigFromDrawing(mergedDrawing));
      }

      const body: Record<string, unknown> = { ...normalizedPatch };
      delete body.labelText;
      delete body.textVAlign;
      delete body.showBorder;
      delete body.showBackground;
      delete body.showMiddleLine;
      delete body.middleLineColor;
      delete body.middleLineWidth;
      delete body.middleLineStyle;

      const effectivePoints = normalizedPatch.points ?? existing.points;
      if (normalizedPatch.points) {
        body.points = toBackendDrawingPoints(normalizedPatch.points, candles, timeframe);
      }
      if (normalizedPatch.positionData) {
        body.positionData = toBackendPositionData(
          normalizedPatch.positionData,
          effectivePoints,
          candles,
          timeframe
        );
      }

      const resolvedServerId = tempIdToServerIdRef.current.get(id) ?? id;
      if (resolvedServerId.startsWith('dr-')) {
        // Still waiting for createDrawing to resolve — queue latest patch so it flushes immediately on resolve
        const prevPending = pendingPatchesForTempIdRef.current.get(resolvedServerId) ?? {};
        pendingPatchesForTempIdRef.current.set(resolvedServerId, { ...prevPending, ...body });
        return;
      }

      kestrelApi
        .updateDrawing(resolvedServerId, body, existing.version)
        .then((updated) => {
          commitDrawings(
            (prev) =>
              prev.map((d) =>
                d.id === resolvedServerId || d.id === id ? { ...d, version: updated.version } : d
              ),
            false
          );
        })
        .catch(() => {
          // Retry once without expectedVersion guard so rapid color/style edits never drop on 409
          kestrelApi
            .updateDrawing(resolvedServerId, body)
            .then((updated) => {
              commitDrawings(
                (prev) =>
                  prev.map((d) =>
                    d.id === resolvedServerId || d.id === id ? { ...d, version: updated.version } : d
                  ),
                false
              );
            })
            .catch(() => {});
        });
    },
    [drawings, candles, timeframe, commitDrawings]
  );

  const handleBatchUpdateDrawings = useCallback(
    (ids: string[], patch: Partial<ChartDrawing>) => {
      const idSet = new Set(ids);
      commitDrawings(
        (prev) => prev.map((d) => (idSet.has(d.id) ? { ...d, ...patch } : d)),
        true
      );
      const updates = ids
        .map((id) => {
          const serverId = tempIdToServerIdRef.current.get(id) ?? id;
          if (serverId.startsWith('dr-')) return null;
          const d = drawings.find((x) => x.id === id);
          return { id: serverId, ...patch, version: d?.version };
        })
        .filter((u): u is NonNullable<typeof u> => u !== null);
      if (updates.length > 0) {
        kestrelApi
          .bulkDrawings({ updates, layoutId: activeLayoutIdRef.current ?? undefined })
          .catch(() => {});
      }
    },
    [drawings, commitDrawings]
  );

  const handleCloneDrawing = useCallback(
    (id: string) => {
      const orig = drawings.find((d) => d.id === id);
      if (!orig) return;
      const tfSec = getTimeframeDurationSeconds(timeframe);
      const cloned = ensureDrawingTimestamps(
        deepCloneDrawing(orig, {
          indexShift: 3,
          timeShiftSec: tfSec * 3,
          priceScale: 0.998,
          nameSuffix: 'Clone',
        }),
        candles,
        timeframe
      );
      commitDrawings((prev) => [...prev, cloned], true);
      setSelectedDrawingId(cloned.id);
      persistCreatedDrawing(cloned.id, cloned);
      pushToast({
        title: 'Drawing cloned',
        description: cloned.name,
        variant: 'info',
      });
    },
    [drawings, candles, timeframe, commitDrawings, persistCreatedDrawing, pushToast]
  );

  const handleCopyDrawing = useCallback(
    (id: string) => {
      const orig = drawings.find((d) => d.id === id);
      if (!orig) return;
      setClipboardDrawing(deepCloneDrawing(orig, { indexShift: 0, timeShiftSec: 0, priceScale: 1 }));
      pushToast({
        title: 'Drawing copied',
        description: `${orig.name} copied to clipboard`,
        variant: 'info',
      });
    },
    [drawings, pushToast]
  );

  const handlePasteDrawing = useCallback(() => {
    if (!clipboardDrawing || !instrument) return;
    const sameSymbol = clipboardDrawing.symbol === instrument.symbol;
    const sourceAnchor =
      clipboardDrawing.points[0]?.price ||
      clipboardDrawing.positionData?.entryPrice ||
      instrument.price;
    const priceScale = sameSymbol
      ? 0.997
      : instrument.price / Math.max(1e-6, sourceAnchor);

    const tfSec = getTimeframeDurationSeconds(timeframe);
    const pasted = ensureDrawingTimestamps(
      deepCloneDrawing(clipboardDrawing, {
        targetSymbol: instrument.symbol,
        indexShift: sameSymbol ? 4 : 0,
        timeShiftSec: sameSymbol ? tfSec * 4 : 0,
        priceScale,
        nameSuffix: 'Copy',
      }),
      candles,
      timeframe
    );
    commitDrawings((prev) => [...prev, pasted], true);
    setSelectedDrawingId(pasted.id);
    persistCreatedDrawing(pasted.id, pasted);
    pushToast({
      title: 'Drawing pasted',
      description: `${pasted.name} added to ${instrument.symbol}`,
      variant: 'success',
    });
  }, [clipboardDrawing, instrument, candles, timeframe, commitDrawings, persistCreatedDrawing, pushToast]);

  const handleVisualOrder = useCallback(
    (id: string, action: VisualOrderAction) => {
      if (!instrument) return;
      const sym = instrument.symbol;
      commitDrawings((prev) => {
        const symbolItems = prev.filter((d) => d.symbol === sym);
        const otherItems = prev.filter((d) => d.symbol !== sym);
        const idx = symbolItems.findIndex((d) => d.id === id);
        if (idx === -1) return prev;

        const nextSymbol = [...symbolItems];
        const [item] = nextSymbol.splice(idx, 1);

        if (action === 'front') {
          nextSymbol.push(item);
        } else if (action === 'back') {
          nextSymbol.unshift(item);
        } else if (action === 'forward') {
          nextSymbol.splice(Math.min(nextSymbol.length, idx + 1), 0, item);
        } else if (action === 'backward') {
          nextSymbol.splice(Math.max(0, idx - 1), 0, item);
        }
        return [...otherItems, ...nextSymbol];
      }, true);
    },
    [commitDrawings, instrument]
  );

  const handleDeleteDrawing = useCallback(
    (id: string) => {
      const resolvedId = tempIdToServerIdRef.current.get(id) ?? id;
      markDrawingsDeleted([id, resolvedId]);
      pendingPatchesForTempIdRef.current.delete(id);
      commitDrawings((prev) => prev.filter((d) => d.id !== id && d.id !== resolvedId), true);
      if (selectedDrawingId === id || selectedDrawingId === resolvedId) setSelectedDrawingId(null);
      if (!resolvedId.startsWith('dr-')) {
        kestrelApi.deleteDrawing(resolvedId).catch(() => {});
      }
    },
    [commitDrawings, selectedDrawingId]
  );

  const handleRemoveAllForSymbol = useCallback(() => {
    if (!instrument) return;
    const sym = instrument.symbol;
    const toDelete = drawings
      .filter((d) => d.symbol === sym)
      .map((d) => tempIdToServerIdRef.current.get(d.id) ?? d.id);
    markDrawingsDeleted(toDelete);
    commitDrawings((prev) => prev.filter((d) => d.symbol !== sym), true);
    setSelectedDrawingId(null);
    setConfirmRemoveAllOpen(false);
    const serverDeletes = toDelete.filter((id) => !id.startsWith('dr-'));
    if (serverDeletes.length > 0) {
      kestrelApi.bulkDrawings({ deletes: serverDeletes }).catch(() => {});
    }
    pushToast({
      title: 'Drawings cleared',
      description: `Removed all drawings on ${sym}`,
      variant: 'info',
    });
  }, [drawings, commitDrawings, instrument, pushToast]);

  const handleRemoveIndicators = useCallback(() => {
    setIndicators((prev) => prev.map((ind) => ({ ...ind, enabled: false })));
    setActiveCommunityIndicators([]);
    pushToast({
      title: 'Indicators removed',
      description: 'Disabled all active indicators on this chart',
      variant: 'info',
    });
  }, [pushToast]);

  const handleRemoveAllDrawingsAndIndicators = useCallback(() => {
    handleRemoveAllForSymbol();
    setIndicators((prev) => prev.map((ind) => ({ ...ind, enabled: false })));
    setActiveCommunityIndicators([]);
  }, [handleRemoveAllForSymbol]);

  const handleToggleLockAll = useCallback(() => {
    if (!instrument) return;
    const sym = instrument.symbol;
    const nextLock = !lockAllDrawings;
    setLockAllDrawings(nextLock);
    commitDrawings(
      (prev) =>
        prev.map((d) => (d.symbol === sym ? { ...d, locked: nextLock } : d)),
      true
    );
  }, [lockAllDrawings, commitDrawings, instrument]);

  // Template management handlers (localStorage + PostgreSQL /api/v1/drawing-templates)
  const handleCreateTemplate = useCallback(
    (payload: {
      name: string;
      tool: Exclude<DrawingTool, 'cursor'>;
      config: DrawingTemplateConfig;
    }) => {
      const cleanName = payload.name.trim();
      if (!cleanName) return;
      const def = getDrawingToolDef(payload.tool);
      const today = new Date().toISOString().slice(0, 10);
      const existingSameName = templates.find(
        (t) =>
          !t.isSystemDefault &&
          t.tool === payload.tool &&
          t.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      const backendConfig = sanitizeTemplateConfigForBackend(payload.config);

      if (existingSameName) {
        const updatedLocal: DrawingTemplate = {
          ...existingSameName,
          name: cleanName,
          config: payload.config,
          isDefaultForTool: true,
          updatedAt: today,
        };
        setTemplates((prev) => {
          const next = prev.map((t) =>
            t.id === existingSameName.id
              ? updatedLocal
              : t.tool === payload.tool
              ? { ...t, isDefaultForTool: false }
              : t
          );
          persistTemplatesCache(next);
          return next;
        });
        saveLastUsedToolStyle(payload.tool, payload.config);
        pushToast({
          title: 'Template updated',
          description: `"${cleanName}" saved for ${def?.name ?? payload.tool}`,
          variant: 'success',
        });
        if (!existingSameName.id.startsWith('tpl-local-')) {
          kestrelApi
            .updateDrawingTemplate(existingSameName.id, {
              name: cleanName,
              config: backendConfig,
            })
            .then(() => kestrelApi.setDefaultDrawingTemplate(existingSameName.id).catch(() => {}))
            .catch(() => {});
        }
        return;
      }

      const localId = `tpl-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const localTemplate: DrawingTemplate = {
        id: localId,
        name: cleanName,
        tool: payload.tool,
        category: def?.category ?? 'lines',
        isSystemDefault: false,
        isDefaultForTool: true,
        createdAt: today,
        updatedAt: today,
        config: payload.config,
      };
      setTemplates((prev) => {
        const next = [
          localTemplate,
          ...prev.map((t) =>
            t.tool === payload.tool ? { ...t, isDefaultForTool: false } : t
          ),
        ];
        persistTemplatesCache(next);
        return next;
      });
      saveLastUsedToolStyle(payload.tool, payload.config);
      pushToast({
        title: 'Template saved',
        description: `"${cleanName}" saved for ${def?.name ?? payload.tool}`,
        variant: 'success',
      });

      kestrelApi
        .createDrawingTemplate({
          name: cleanName,
          tool: payload.tool,
          config: backendConfig,
        })
        .then(async (created) => {
          const updated = await kestrelApi.setDefaultDrawingTemplate(created.id).catch(() => created);
          const mergedServer: DrawingTemplate = {
            ...updated,
            config: {
              ...updated.config,
              ...payload.config,
            },
          };
          setTemplates((prev) => {
            const next = prev.map((t) => (t.id === localId ? mergedServer : t));
            persistTemplatesCache(next);
            return next;
          });
        })
        .catch(() => {
          // Local template stays saved & functional even if backend is temporarily unreachable
        });
    },
    [templates, pushToast]
  );

  const handleApplyDefaultTemplate = useCallback(
    (target: ChartDrawing) => {
      clearLastUsedToolStyle(target.tool);
      const sysDefault = DEFAULT_DRAWING_TEMPLATES.find((t) => t.tool === target.tool);
      const baseCfg = sysDefault
        ? sysDefault.config
        : getDefaultConfigForTool(target.tool, DEFAULT_DRAWING_TEMPLATES, visualSettings.chartTheme ?? theme);
      const patch = applyTemplateConfigToDrawing(target, {
        ...baseCfg,
        text: '',
      });
      handleUpdateDrawing(target.id, patch, true);
      pushToast({
        title: 'Default template applied',
        description: `Reset ${target.name} to default style`,
        variant: 'info',
      });
    },
    [handleUpdateDrawing, pushToast, theme, visualSettings.chartTheme]
  );

  const handleRenameTemplate = useCallback((id: string, name: string) => {
    kestrelApi
      .updateDrawingTemplate(id, { name })
      .then((updated) => {
        setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)));
      })
      .catch(() => {});
  }, []);

  const handleDuplicateTemplate = useCallback(
    (id: string) => {
      const orig = templates.find((t) => t.id === id);
      if (!orig) return;
      kestrelApi
        .createDrawingTemplate({
          name: `${orig.name} Copy`,
          tool: orig.tool,
          config: orig.config,
        })
        .then((copy) => {
          setTemplates((prev) => [copy, ...prev]);
          pushToast({
            title: 'Template duplicated',
            description: copy.name,
            variant: 'info',
          });
        })
        .catch(() => {});
    },
    [templates, pushToast]
  );

  const handleDeleteTemplate = useCallback(
    (id: string) => {
      const target = templates.find((t) => t.id === id);
      if (!target || target.isSystemDefault) return;
      setTemplates((prev) => {
        const next = prev.filter((t) => t.id !== id);
        persistTemplatesCache(next);
        return next;
      });
      pushToast({ title: 'Template deleted', description: target.name, variant: 'info' });
      if (!id.startsWith('tpl-local-')) {
        kestrelApi.deleteDrawingTemplate(id).catch(() => {});
      }
    },
    [templates, pushToast]
  );

  const handleSetDefaultTemplate = useCallback(
    (id: string) => {
      const target = templates.find((t) => t.id === id);
      if (!target) return;
      kestrelApi
        .setDefaultDrawingTemplate(id)
        .then(() => {
          setTemplates((prev) =>
            prev.map((t) =>
              t.tool === target.tool ? { ...t, isDefaultForTool: t.id === id } : t
            )
          );
          pushToast({
            title: 'Default template updated',
            description: `"${target.name}" is now default for ${getDrawingToolDef(target.tool)?.name ?? target.tool}`,
            variant: 'success',
          });
        })
        .catch(() => {});
    },
    [templates, pushToast]
  );

  // Keyboard Shortcuts: Alt+T/H/J/V/C, Ctrl+ArrowUp/Down, +/-, Ctrl+Z/Y, Ctrl+C/V, Delete, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = document.activeElement as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }

      const anyModalOpen =
        indicatorsModalOpen ||
        compareModalOpen ||
        settingsModalOpen ||
        templateModalOpen ||
        confirmRemoveAllOpen ||
        createLayoutModalOpen ||
        renameLayoutModalOpen ||
        openLayoutModalOpen ||
        shareLayoutModalOpen ||
        Boolean(layoutConflict);

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'a' && instrument) {
          e.preventDefault();
          const targetPrice = hoverPriceRef.current ?? instrument.price;
          openCreateAlertModal(instrument.symbol, {
            targetPrice,
            condition: getDefaultAlertCondition(targetPrice, instrument.price),
          });
        } else if (key === 't') {
          e.preventDefault();
          handleSelectTool('trendline');
        } else if (key === 'h') {
          e.preventDefault();
          handleSelectTool('horizontal');
        } else if (key === 'j') {
          e.preventDefault();
          handleSelectTool('horizontal_ray');
        } else if (key === 'v') {
          e.preventDefault();
          handleSelectTool('vertical');
        } else if (key === 'c') {
          e.preventDefault();
          handleSelectTool('cross_line');
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowUp' && !anyModalOpen) {
        e.preventDefault();
        issueNav('zoom_in');
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowDown' && !anyModalOpen) {
        e.preventDefault();
        issueNav('zoom_out');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveLayoutNow();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedDrawingId) {
        e.preventDefault();
        handleCopyDrawing(selectedDrawingId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clipboardDrawing) {
        e.preventDefault();
        handlePasteDrawing();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId) {
        e.preventDefault();
        handleDeleteDrawing(selectedDrawingId);
      } else if (e.key === 'Escape' && zoomMode) {
        setZoomMode(false);
      } else if (e.key === 'Escape' && selectedDrawingId && activeTool === 'cursor') {
        setSelectedDrawingId(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !anyModalOpen && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        issueNav('zoom_in');
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !anyModalOpen && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        issueNav('zoom_out');
      } else if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        /^[0-9]$/.test(e.key) &&
        !anyModalOpen
      ) {
        e.preventDefault();
        setQuickTfInput(e.key);
        setQuickTfError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    instrument,
    openCreateAlertModal,
    handleSelectTool,
    handleSaveLayoutNow,
    handleUndo,
    handleRedo,
    selectedDrawingId,
    clipboardDrawing,
    activeTool,
    zoomMode,
    handleCopyDrawing,
    handlePasteDrawing,
    handleDeleteDrawing,
    indicatorsModalOpen,
    compareModalOpen,
    settingsModalOpen,
    templateModalOpen,
    confirmRemoveAllOpen,
    createLayoutModalOpen,
    renameLayoutModalOpen,
    openLayoutModalOpen,
    shareLayoutModalOpen,
    layoutConflict,
  ]);

  const issueNav = (
    type: NavCommand['type'],
    options?: number | { targetIndex?: number; fromTime?: number | null; targetTime?: number }
  ) => {
    const extra = typeof options === 'number' ? { targetIndex: options } : options ?? {};
    setNavCommand((prev) => ({ seq: (prev?.seq ?? 0) + 1, type, ...extra }));
  };

  const handleSelectRange = useCallback(
    async (preset: ChartRangePreset) => {
      if (!instrument?.symbol) return;
      setActiveRange(preset);
      setHistoryNotice(null);
      const fromSec = computeRangeFromEpoch(preset);
      const limit = estimateCandleLimitForRange(preset, timeframe);
      const store = liveSeriesStoreRef.current;
      const activeCtx = store?.getContext() ?? null;
      setCandlesLoading(true);
      try {
        const series = await kestrelApi.getCandles(instrument.symbol, timeframe, {
          from: fromSec ?? undefined,
          limit,
          format: 'compact',
        });
        if (activeCtx && store && !store.matchesContext(activeCtx)) {
          return;
        }
        if (series.length > 0) {
          store?.setData(series, activeCtx ?? undefined, {
            bid: instrument.bid,
            ask: instrument.ask,
          });
          setCandles(series);
          chartCandleCache.set(instrument.symbol, timeframe, series, { hasMoreHistory: true });
          const coverage = checkHistoryCoverage(preset, fromSec, series, timeframe);
          if (coverage.isShort && coverage.earliestTime !== null) {
            const effTz = resolveEffectiveTimeZone(
              visualSettings.timezone,
              instrument.exchange,
              instrument.category
            );
            setHistoryNotice(
              `Stored ${timeframe} history starts ${formatShortDate(coverage.earliestTime, effTz)}`
            );
          }
          issueNav('set_range', { fromTime: fromSec });
        } else {
          setHistoryNotice(`No stored ${timeframe} candles available for ${preset}`);
        }
      } catch {
        pushToast({
          title: 'Could not load range',
          description: `Failed to fetch ${preset} candles for ${instrument.symbol}`,
          variant: 'error',
        });
      } finally {
        setCandlesLoading(false);
      }
    },
    [instrument, timeframe, visualSettings.timezone, pushToast]
  );

  const handleGoToDate = useCallback(
    async (epochSeconds: number) => {
      if (!instrument?.symbol) return;
      setHistoryNotice(null);
      const earliestLoaded = candles[0]?.time;
      const latestLoaded = candles[candles.length - 1]?.time;
      if (
        candles.length > 0 &&
        earliestLoaded !== undefined &&
        latestLoaded !== undefined &&
        epochSeconds >= earliestLoaded &&
        epochSeconds <= latestLoaded
      ) {
        issueNav('locate_time', { targetTime: epochSeconds });
        return;
      }

      const store = liveSeriesStoreRef.current;
      const activeCtx = store?.getContext() ?? null;
      setCandlesLoading(true);
      try {
        const tfSec = getTimeframeSeconds(timeframe);
        const series = await kestrelApi.getCandles(instrument.symbol, timeframe, {
          to: epochSeconds + tfSec * 150,
          limit: 500,
          format: 'compact',
        });
        if (activeCtx && store && !store.matchesContext(activeCtx)) {
          return;
        }
        if (series.length > 0) {
          store?.setData(series, activeCtx ?? undefined, {
            bid: instrument.bid,
            ask: instrument.ask,
          });
          setCandles(series);
          const firstTime = series[0].time;
          if (firstTime > epochSeconds + tfSec * 3) {
            const effTz = resolveEffectiveTimeZone(
              visualSettings.timezone,
              instrument.exchange,
              instrument.category
            );
            setHistoryNotice(
              `Stored ${timeframe} history starts ${formatShortDate(firstTime, effTz)}`
            );
          }
          issueNav('locate_time', { targetTime: epochSeconds });
        } else {
          const effTz = resolveEffectiveTimeZone(
            visualSettings.timezone,
            instrument.exchange,
            instrument.category
          );
          setHistoryNotice(`No stored candles near ${formatShortDate(epochSeconds, effTz)}`);
        }
      } catch {
        pushToast({
          title: 'Go to date failed',
          description: `Could not load historical candles for ${instrument.symbol}`,
          variant: 'error',
        });
      } finally {
        setCandlesLoading(false);
      }
    },
    [instrument, candles, timeframe, visualSettings.timezone, pushToast]
  );

  const handleDownloadChartImage = useCallback(() => {
    if (!instrument) return;
    const dataUrl = exportImageRef.current?.();
    if (!dataUrl) {
      pushToast({ title: 'Chart image not ready yet', variant: 'warning' });
      return;
    }
    const fileName = formatChartExportFilename(instrument.symbol, timeframe);
    const link = document.createElement('a');
    link.download = fileName;
    link.href = dataUrl;
    link.click();
    pushToast({
      title: 'Chart image downloaded',
      description: `${fileName} saved at device pixel ratio`,
      variant: 'success',
    });
  }, [instrument, timeframe, pushToast]);

  const handleCreateAlertAtPrice = useCallback(
    (price: number) => {
      if (!instrument) return;
      openCreateAlertModal(instrument.symbol, {
        targetPrice: price,
        condition: getDefaultAlertCondition(price, instrument.price),
      });
    },
    [instrument, openCreateAlertModal]
  );

  const handleDrawHorizontalAtPrice = useCallback(
    (price: number) => {
      if (!instrument) return;
      const def = getDrawingToolDef('horizontal');
      const tplCfg = getDefaultConfigForTool('horizontal', templates, visualSettings.chartTheme);
      const anchorIdx = Math.max(0, candlesRef.current.length - 1);
      handleAddDrawing({
        symbol: instrument.symbol,
        tool: 'horizontal',
        category: def?.category ?? 'lines',
        points: [{ index: anchorIdx, price }],
        color: tplCfg.color ?? def?.defaultColor ?? '#2962FF',
        fillColor: tplCfg.fillColor,
        fillOpacity: tplCfg.fillOpacity,
        textColor: tplCfg.textColor,
        lineWidth: tplCfg.lineWidth ?? 1.5,
        lineStyle: tplCfg.lineStyle ?? 'solid',
        opacity: tplCfg.opacity ?? 1,
        extendLeft: tplCfg.extendLeft,
        extendRight: tplCfg.extendRight,
        visible: true,
        visibleIntervals: tplCfg.visibleIntervals,
        locked: false,
      });
    },
    [instrument, templates, visualSettings.chartTheme, handleAddDrawing]
  );

  const handleCopyPrice = useCallback(
    (formattedPrice: string) => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(formattedPrice).catch(() => {});
      }
      pushToast({
        title: 'Price copied',
        description: `${instrument?.symbol ?? ''} ${formattedPrice}`.trim(),
        variant: 'info',
      });
    },
    [instrument?.symbol, pushToast]
  );

  const handleToggleFavoriteTimeframe = useCallback((tf: Timeframe) => {
    setVisualSettings((prev) => {
      const current = prev.favoriteTimeframes ?? [...DEFAULT_FAVORITE_TIMEFRAMES];
      const next = current.includes(tf)
        ? current.filter((x) => x !== tf)
        : SUPPORTED_TIMEFRAMES.filter((x) => x === tf || current.includes(x));
      return { ...prev, favoriteTimeframes: next };
    });
  }, []);

  const handleQuickTfSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (quickTfInput === null) return;
      const parsed = parseQuickTimeframeInput(quickTfInput);
      if (parsed) {
        setTimeframe(parsed);
        setQuickTfInput(null);
        setQuickTfError(null);
      } else {
        setQuickTfError(
          `Unsupported interval "${quickTfInput.trim()}". Supported: ${SUPPORTED_TIMEFRAMES.join(', ')}`
        );
      }
    },
    [quickTfInput, setTimeframe]
  );

  // B2 + Phase 5: Scroll-left pagination coordinated with ChartHistoryPrefetcher (deduped & aborted on switch)
  const handleLoadOlderHistory = useCallback(async () => {
    if (!instrument?.symbol) return;
    if (replayPhaseRef.current !== 'off') return;
    if (prefetcherRef.current) {
      await prefetcherRef.current.requestNextPageNow('scroll');
      return;
    }
    if (fetchingOlderRef.current || !hasMoreHistoryRef.current) return;
    const current = liveSeriesStoreRef.current?.getCandles() ?? candlesRef.current;
    if (current.length === 0) return;

    const earliestTime = current[0].time;
    if (earliestTime <= 0 || oldestRequestedBeforeRef.current === earliestTime) return;

    const sym = instrument.symbol;
    const store = liveSeriesStoreRef.current;
    const activeCtx = store?.getContext() ?? null;
    if (!activeCtx || !store) return;
    olderHistoryAbortRef.current?.abort();
    const controller = new AbortController();
    olderHistoryAbortRef.current = controller;

    fetchingOlderRef.current = true;
    oldestRequestedBeforeRef.current = earliestTime;
    setLoadingOlderHistory(true);

    try {
      const res = await kestrelApi.getCandlesWithMeta(sym, timeframe, {
        before: earliestTime,
        limit: 500,
        format: 'compact',
        signal: controller.signal,
      });
      if (!store.matchesContext(activeCtx) || controller.signal.aborted) return;

      const older = res.candles;
      const effectiveLimitBars = res.historyLimitBars ?? userMaxHistoryBars;
      setHistoryLimitBars(effectiveLimitBars);
      const serverPending =
        res.rawBackfillStatus === 'PENDING' ||
        res.rawBackfillStatus === 'PARTIAL' ||
        res.rawBackfillStatus === 'REFRESHING';

      const latestSnapshot = store.getCandles();
      const merged = mergePrependedCandles(older, latestSnapshot);
      if (merged.prependedCount === 0) {
        const nextEnd: HistoryEndState = res.historyLimitReached
          ? 'plan_limit'
          : serverPending
          ? 'backfill_pending'
          : 'exhausted';
        historyEndStateRef.current = nextEnd;
        setHistoryEndState(nextEnd);
        hasMoreHistoryRef.current = nextEnd === 'backfill_pending';
        setHasMoreHistory(hasMoreHistoryRef.current);
        return;
      }

      const capped =
        merged.candles.length > effectiveLimitBars
          ? merged.candles.slice(merged.candles.length - effectiveLimitBars)
          : merged.candles;
      if (!store.prependHistory(capped, activeCtx)) return;
      candlesRef.current = store.getCandles();
      setCandles(capped);

      const nextEnd: HistoryEndState =
        res.historyLimitReached || capped.length >= effectiveLimitBars
          ? 'plan_limit'
          : older.length >= 50
          ? 'more'
          : serverPending
          ? 'backfill_pending'
          : 'exhausted';
      const stillMore = nextEnd === 'more' || nextEnd === 'backfill_pending';
      historyEndStateRef.current = nextEnd;
      setHistoryEndState(nextEnd);
      hasMoreHistoryRef.current = stillMore;
      setHasMoreHistory(stillMore);
      chartCandleCache.syncCandles(sym, timeframe, capped, stillMore, nextEnd);

      const shift = capped.length - latestSnapshot.length;
      if (shift > 0) {
        commitDrawings(
          (prev) =>
            prev.map((d) => {
              if (d.symbol !== sym) return d;
              return {
                ...d,
                points: d.points.map((p) => ({ ...p, index: p.index + shift })),
                positionData: d.positionData
                  ? {
                      ...d.positionData,
                      startIndex: d.positionData.startIndex + shift,
                      endIndex: d.positionData.endIndex + shift,
                    }
                  : undefined,
              };
            }),
          false
        );
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      hasMoreHistoryRef.current = false;
      historyEndStateRef.current = 'exhausted';
      setHasMoreHistory(false);
      setHistoryEndState('exhausted');
    } finally {
      if (olderHistoryAbortRef.current === controller) {
        olderHistoryAbortRef.current = null;
      }
      if (store.matchesContext(activeCtx)) {
        fetchingOlderRef.current = false;
        setLoadingOlderHistory(false);
      }
    }
  }, [instrument?.symbol, timeframe, commitDrawings, userMaxHistoryBars]);

  const compareInstrument = useMemo(
    () =>
      instrument
        ? instruments.find((i) => i.symbol === compareSymbol && i.symbol !== instrument.symbol) ?? null
        : null,
    [instruments, compareSymbol, instrument]
  );

  // Bar Replay: non-mutating candle slicing, playback timer, and keyboard controls
  const chartCandles = useMemo(() => {
    if (replay.phase !== 'active' || candles.length === 0) return candles;
    const clampedEnd = Math.max(1, Math.min(candles.length - 1, replay.index));
    return candles.slice(0, clampedEnd + 1);
  }, [replay.phase, replay.index, candles]);

  const chartCompareCandles = useMemo(() => {
    if (!compareCandles) return null;
    if (replay.phase !== 'active' || candles.length === 0) return compareCandles;
    const clampedEnd = Math.max(1, Math.min(candles.length - 1, replay.index));
    return compareCandles.slice(0, clampedEnd + 1);
  }, [compareCandles, replay.phase, replay.index, candles.length]);

  // Reset replay if symbol or timeframe changes
  useEffect(() => {
    setReplay((prev) =>
      prev.phase === 'off' ? prev : { ...prev, phase: 'off', index: 0, playing: false }
    );
  }, [instrument?.symbol, timeframe]);

  // Playback interval timer (1000 / speed ms)
  useEffect(() => {
    if (replay.phase !== 'active' || !replay.playing) return;
    const intervalMs = Math.max(50, Math.round(1000 / replay.speed));
    const timerId = window.setInterval(() => {
      setReplay((prev) => {
        if (prev.phase !== 'active' || !prev.playing) return prev;
        const maxIdx = Math.max(1, candlesRef.current.length - 1);
        if (prev.index >= maxIdx) {
          return { ...prev, index: maxIdx, playing: false };
        }
        return { ...prev, index: prev.index + 1 };
      });
    }, intervalMs);
    return () => window.clearInterval(timerId);
  }, [replay.phase, replay.playing, replay.speed]);

  const handleToggleReplay = useCallback(() => {
    setReplay((prev) => {
      if (prev.phase !== 'off') {
        return { ...prev, phase: 'off', index: 0, playing: false };
      }
      return {
        ...prev,
        phase: 'selecting',
        index: Math.max(1, candlesRef.current.length - 1),
        playing: false,
      };
    });
    setActiveTool('cursor');
  }, []);

  const handleReplayPick = useCallback((pickedIndex: number) => {
    const maxIdx = Math.max(1, candlesRef.current.length - 1);
    const clamped = Math.max(1, Math.min(maxIdx, Math.round(pickedIndex)));
    setReplay((prev) => ({
      ...prev,
      phase: 'active',
      index: clamped,
      playing: false,
    }));
  }, []);

  const handleReplayStepForward = useCallback(() => {
    setReplay((prev) => {
      if (prev.phase !== 'active') return prev;
      const maxIdx = Math.max(1, candlesRef.current.length - 1);
      if (prev.index >= maxIdx) {
        return { ...prev, index: maxIdx, playing: false };
      }
      return { ...prev, index: prev.index + 1 };
    });
  }, []);

  const handleReplayStepBack = useCallback(() => {
    setReplay((prev) => {
      if (prev.phase !== 'active') return prev;
      return { ...prev, index: Math.max(1, prev.index - 1), playing: false };
    });
  }, []);

  const handleReplayTogglePlay = useCallback(() => {
    setReplay((prev) => {
      if (prev.phase !== 'active') return prev;
      const maxIdx = Math.max(1, candlesRef.current.length - 1);
      if (!prev.playing && prev.index >= maxIdx) return prev;
      return { ...prev, playing: !prev.playing };
    });
  }, []);

  const handleReplaySpeedChange = useCallback((speed: number) => {
    setReplay((prev) => ({ ...prev, speed }));
  }, []);

  const handleExitReplay = useCallback(() => {
    setReplay((prev) => ({ ...prev, phase: 'off', index: 0, playing: false }));
  }, []);

  // Bar Replay keyboard shortcuts: ArrowRight/ArrowLeft step, Space play/pause, Esc exit
  useEffect(() => {
    if (replay.phase === 'off') return;
    const onReplayKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (
        indicatorsModalOpen ||
        compareModalOpen ||
        settingsModalOpen ||
        templateModalOpen ||
        confirmRemoveAllOpen ||
        createLayoutModalOpen ||
        renameLayoutModalOpen ||
        openLayoutModalOpen ||
        shareLayoutModalOpen ||
        Boolean(layoutConflict)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        handleExitReplay();
        return;
      }
      if (replay.phase !== 'active') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleReplayStepForward();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleReplayStepBack();
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        handleReplayTogglePlay();
      }
    };
    window.addEventListener('keydown', onReplayKeyDown);
    return () => window.removeEventListener('keydown', onReplayKeyDown);
  }, [
    replay.phase,
    handleExitReplay,
    handleReplayStepForward,
    handleReplayStepBack,
    handleReplayTogglePlay,
    indicatorsModalOpen,
    compareModalOpen,
    settingsModalOpen,
    templateModalOpen,
    confirmRemoveAllOpen,
    createLayoutModalOpen,
    renameLayoutModalOpen,
    openLayoutModalOpen,
    shareLayoutModalOpen,
    layoutConflict,
  ]);

  useEffect(() => {
    if (!compareInstrument) {
      setCompareCandles(null);
      return;
    }
    let cancelled = false;
    kestrelApi
      .getCandles(compareInstrument.symbol, timeframe, 300)
      .then((series) => {
        if (!cancelled) {
          setCompareCandles(series);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [compareInstrument?.symbol, timeframe]);

  const activeDrawings = useMemo(
    () => (instrument ? drawings.filter((d) => d.symbol === instrument.symbol) : []),
    [drawings, instrument]
  );

  useEffect(() => {
    onDrawingCountChange?.(activeDrawings.length);
  }, [activeDrawings.length, onDrawingCountChange]);

  const selectedDrawing = useMemo(
    () => activeDrawings.find((d) => d.id === selectedDrawingId) ?? null,
    [activeDrawings, selectedDrawingId]
  );

  const handleApplyTemplate = useCallback(
    (tpl: DrawingTemplate) => {
      setTemplates((prev) => {
        const next = prev.map((t) =>
          t.tool === tpl.tool ? { ...t, isDefaultForTool: t.id === tpl.id } : t
        );
        persistTemplatesCache(next);
        return next;
      });
      // Persist the active default template in PostgreSQL & active tool style defaults
      saveLastUsedToolStyle(tpl.tool, tpl.config);
      kestrelApi.setDefaultDrawingTemplate(tpl.id).catch(() => {});

      if (selectedDrawing && selectedDrawing.tool === tpl.tool) {
        const patch = applyTemplateConfigToDrawing(selectedDrawing, tpl.config);
        handleUpdateDrawing(selectedDrawing.id, patch, true);
        pushToast({
          title: 'Template applied & saved as default',
          description: `Applied "${tpl.name}" to ${selectedDrawing.name}`,
          variant: 'success',
        });
      } else {
        const def = getDrawingToolDef(tpl.tool);
        pushToast({
          title: 'Template saved as default',
          description: `"${tpl.name}" will persist for new ${def?.name ?? tpl.tool} drawings`,
          variant: 'success',
        });
      }
    },
    [selectedDrawing, handleUpdateDrawing, pushToast]
  );

  const activeWatchlist = useMemo(
    () => watchlists.find((w) => w.id === activeWatchlistId) ?? watchlists[0] ?? null,
    [watchlists, activeWatchlistId]
  );

  const symbolAlerts = useMemo(
    () => (instrument ? alerts.filter((a) => a.symbol === instrument.symbol) : []),
    [alerts, instrument]
  );

  const toggleIndicator = (id: IndicatorConfig['id']) => {
    setIndicators((prev) => prev.map((ind) => (ind.id === id ? { ...ind, enabled: !ind.enabled } : ind)));
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && workspaceRef.current?.requestFullscreen) {
      workspaceRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    } else {
      setIsFullscreen((prev) => !prev);
    }
  };

  const handleChangeVisualSettings = useCallback((patch: Partial<ChartVisualSettings>) => {
    setVisualSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleAutoScaleChange = useCallback((auto: boolean) => {
    setVisualSettings((prev) => (prev.autoScale === auto ? prev : { ...prev, autoScale: auto }));
  }, []);

  const handleExitZoomMode = useCallback(() => setZoomMode(false), []);
  const handleCancelTool = useCallback(() => setActiveTool('cursor'), []);
  const handleOpenAllSymbolNews = useCallback(() => {
    if (instrument?.symbol) openNewsForSymbol(instrument.symbol);
  }, [instrument?.symbol, openNewsForSymbol]);

  // B1: Immediate lightweight inline workspace skeleton while instruments bootstrap (no full-screen loader)
  if (!instrument) {
    return (
      <div className="h-[calc(100vh-48px)] w-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
        <div className="h-11 shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-3 flex items-center gap-2">
          <div className="h-6 w-28 rounded bg-[var(--bg-panel)] animate-pulse" />
          <div className="h-6 w-48 rounded bg-[var(--bg-panel)] animate-pulse" />
          <div className="ml-auto h-6 w-24 rounded bg-[var(--bg-panel)] animate-pulse" />
        </div>
        <div className="flex-1 relative p-6 flex items-end gap-2 opacity-60">
          {Array.from({ length: 32 }).map((_, i) => (
            <div
              key={i}
              className="flex-1 rounded-xs bg-[var(--bg-panel)] animate-pulse"
              style={{ height: `${22 + ((i * 19) % 58)}%` }}
            />
          ))}
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-[var(--bg-surface)]/90 border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
            Initializing market workspace...
          </div>
        </div>
      </div>
    );
  }

  const enabledIndicators = indicators.filter((i) => i.enabled);
  const isRealtimeStreamProvider =
    instrument.category === 'Crypto' ||
    instrument.providerName?.toLowerCase() === 'biquote' ||
    instrument.dataSource?.toLowerCase() === 'biquote';
  const lastUpdatedAgeMs = instrument.lastUpdatedAt
    ? Math.max(0, Date.now() - Date.parse(instrument.lastUpdatedAt))
    : Number.POSITIVE_INFINITY;
  const hasFreshDirectLiveFeed =
    instrument.dataStatus === 'LIVE' &&
    !candlesStale &&
    ((typeof instrument.quoteAgeSeconds === 'number' && instrument.quoteAgeSeconds <= 15) ||
      lastUpdatedAgeMs <= 15_000);

  const dataState: MarketDataState = instrument.dataStatus
    ? instrument.dataStatus === 'NO_DATA' || instrument.dataStatus === 'CLOSED'
      ? instrument.dataStatus
      : !wsConnected &&
        !hasFreshDirectLiveFeed &&
        (instrument.dataStatus === 'LIVE' || instrument.dataStatus === 'DELAYED')
      ? candlesStale
        ? 'STALE'
        : 'DELAYED'
      : instrument.dataStatus === 'LIVE' && !isRealtimeStreamProvider && !candlesStale
      ? 'POLLED'
      : candlesStale && instrument.dataStatus === 'LIVE'
      ? 'STALE'
      : instrument.dataStatus
    : instrument.dataState
    ? instrument.dataState
    : instrument.dataSource?.toLowerCase().includes('unavail')
    ? 'UNAVAILABLE'
    : instrument.dataSource?.toLowerCase().includes('sim')
    ? 'SIMULATED'
    : candlesStale || instrument.dataSource?.toLowerCase().includes('stale')
    ? 'STALE'
    : !wsConnected && !hasFreshDirectLiveFeed
    ? 'DELAYED'
    : isRealtimeStreamProvider
    ? 'LIVE'
    : 'POLLED';

  return (
    <div
      ref={workspaceRef}
      className={`flex flex-col bg-[var(--bg-canvas)] ${
        isFullscreen ? 'fixed inset-0 z-50 h-screen' : 'h-full'
      } overflow-hidden`}
    >
      {/* SINGLE UNIFIED TRADINGVIEW-STYLE TOP CHART TOOLBAR (Desktop & Tablet) */}
      <div className="hidden sm:flex h-[40px] shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-2 items-center justify-between gap-1.5 z-30">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {/* TradingView-Style Top-Left User Avatar & Workspace Menu */}
          <ProfileWorkspaceMenu
            authUser={authUser}
            settings={settings}
            theme={theme}
            unreadNotifications={unreadNotifications}
            audioUnlockState={audioUnlockState}
            showDrawingsPanel={showDrawingsPanel}
            onToggleDrawingsPanel={() => setShowDrawingsPanel((v) => !v)}
            onToggleTheme={toggleTheme}
            onToggleFullscreen={handleToggleFullscreen}
            onOpenQuickSearch={() => setIsSearchModalOpen(true)}
            onOpenChartSettings={() => setSettingsModalOpen(true)}
            onNavigateScreen={setActiveScreen}
            onOpenAdmin={onOpenAdmin}
            onUpdateLanguage={(language) => updateSettings({ language })}
            onUnlockAlertAudio={() => {
              void unlockAlertAudio();
            }}
            onLogout={logout}
            onNotify={(title, description) => pushToast({ title, description, variant: 'info' })}
          />

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {/* Symbol Search */}
          <button
            type="button"
            onClick={() => setIsSearchModalOpen(true)}
            aria-label="Search symbol"
            className="h-8 px-2 flex items-center gap-1.5 bg-[var(--bg-canvas)] hover:bg-[var(--bg-panel)] border border-[var(--border-subtle)] rounded text-xs font-semibold text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <InstrumentLogo symbol={instrument.symbol} category={instrument.category} size={20} />
            <span className="font-mono font-bold">{instrument.symbol}</span>
            <span className="hidden 2xl:inline px-1.5 py-0.5 rounded bg-[var(--bg-panel)] text-[10px] font-medium text-[var(--text-secondary)]">
              {getInstrumentServerName(instrument)}
            </span>
            <Search className="w-3.5 h-3.5 text-[var(--text-primary)] opacity-80" />
          </button>

          {/* Compare (+) */}
          <button
            type="button"
            onClick={() => setCompareModalOpen(true)}
            aria-label="Compare symbol"
            className={`h-8 px-2 flex items-center gap-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              compareInstrument
                ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'text-[#1E293B] dark:text-[#E2E8F0] hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <GitCompare className="w-[17px] h-[17px]" />
            {compareInstrument && (
              <span className="hidden xl:inline">vs {compareInstrument.symbol}</span>
            )}
          </button>

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {/* Timeframe Selector: Favorite Quick Buttons + Grouped Dropdown */}
          <TimeframeSelector
            value={timeframe}
            favorites={visualSettings.favoriteTimeframes ?? DEFAULT_FAVORITE_TIMEFRAMES}
            onChange={setTimeframe}
            onToggleFavorite={handleToggleFavoriteTimeframe}
          />

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {/* Chart Type */}
          <div className="flex items-center gap-0.5 shrink-0">
            <CandlestickChart className="w-[17px] h-[17px] text-[#1E293B] dark:text-[#E2E8F0] hidden sm:block" />
            <select
              aria-label="Chart Style"
              value={chartStyle}
              onChange={(e) => setChartStyle(e.target.value as ChartStyle)}
              className="h-8 px-1 text-xs font-medium bg-transparent text-[var(--text-primary)] hover:bg-[var(--bg-panel)] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] cursor-pointer"
            >
              <option value="candles" className="bg-[var(--bg-surface)]">Candles</option>
              <option value="hollow" className="bg-[var(--bg-surface)]">Hollow Candles</option>
              <option value="heikin_ashi" className="bg-[var(--bg-surface)]">Heikin Ashi</option>
              <option value="line" className="bg-[var(--bg-surface)]">Line</option>
              <option value="area" className="bg-[var(--bg-surface)]">Area</option>
            </select>
          </div>

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {/* Indicators */}
          <button
            type="button"
            onClick={() => setIndicatorsModalOpen(true)}
            aria-label="Indicators, Metrics and Strategies"
            className="h-8 px-2 flex items-center gap-1.5 text-xs font-medium text-[#1E293B] dark:text-[#F1F5F9] hover:bg-black/8 dark:hover:bg-white/10 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Activity className="w-[17px] h-[17px] text-[#3B82F6]" />
            <span className="hidden md:inline">Indicators</span>
            {enabledIndicators.length > 0 && (
              <span className="font-mono text-[10.5px] px-1 rounded bg-[#2962FF]/20 text-[#60A5FA]">
                {enabledIndicators.length}
              </span>
            )}
          </button>

          {/* Alert */}
          <button
            type="button"
            onClick={() => openCreateAlertModal(instrument.symbol)}
            aria-label="Create Alert"
            className="h-8 px-2 flex items-center gap-1.5 rounded text-xs font-medium text-[#1E293B] dark:text-[#F1F5F9] hover:bg-black/8 dark:hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <BellPlus className="w-[17px] h-[17px]" />
            <span className="hidden lg:inline">Alert</span>
          </button>

          {/* Bar Replay */}
          <button
            type="button"
            onClick={handleToggleReplay}
            disabled={candles.length < 2 && replay.phase === 'off'}
            aria-label="Bar Replay"
            className={`h-8 px-2 flex items-center gap-1.5 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              replay.phase !== 'off'
                ? 'bg-[#2962FF]/20 text-[#60A5FA]'
                : 'text-[#1E293B] dark:text-[#F1F5F9] hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <Rewind className="w-[17px] h-[17px]" />
            <span className="hidden lg:inline">Replay</span>
          </button>

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5 shrink-0" />

          {/* Undo & Redo */}
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            aria-label="Undo"
            className="h-8 w-7 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:bg-black/8 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Undo2 className="w-[17px] h-[17px]" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo}
            aria-label="Redo"
            className="h-8 w-7 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:bg-black/8 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Redo2 className="w-[17px] h-[17px]" />
          </button>

          {/* Drawing Templates */}
          <button
            type="button"
            onClick={() => setTemplateModalOpen(true)}
            aria-label="Drawing Templates"
            className={`h-8 px-2 flex items-center gap-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              templateModalOpen
                ? 'bg-[#2962FF]/20 text-[#60A5FA]'
                : 'text-[#1E293B] dark:text-[#E2E8F0] hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <Bookmark className="w-4 h-4 text-[#3B82F6]" />
            <span className="hidden 2xl:inline">Templates</span>
          </button>
        </div>

        {/* Right Toolbar Actions: Layout Menu, Quick Search, Settings, Fullscreen, Snapshot Camera, Theme, Panel Toggle */}
        <div className="flex items-center gap-0.5 shrink-0">
          {settings.notifySound && audioUnlockState === 'locked' && (
            <button
              type="button"
              onClick={() => void unlockAlertAudio()}
              title="Click to unlock browser alert sound"
              className="hidden xl:inline-flex items-center gap-1 h-7 px-2 mr-1 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[11px] font-medium text-[#F0B90B] hover:bg-[#F0B90B]/25 transition-colors cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Enable sound</span>
            </button>
          )}

          <LayoutMenu
            layoutName={layoutName}
            autoSave={layoutAutoSave}
            saveStatus={layoutSaveStatus}
            saveError={layoutSaveError}
            onSaveNow={() => void handleSaveLayoutNow()}
            onToggleAutoSave={() => void handleToggleAutoSave()}
            onOpenRename={() => setRenameLayoutModalOpen(true)}
            onMakeCopy={() => void handleMakeLayoutCopy()}
            onOpenShare={() => setShareLayoutModalOpen(true)}
            onDownloadImage={handleDownloadChartImage}
            onOpenCreateNew={() => setCreateLayoutModalOpen(true)}
            onOpenBrowseLayouts={() => {
              setOpenLayoutModalOpen(true);
              void refreshLayoutsList();
            }}
          />

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

          <button
            type="button"
            onClick={() => setIsSearchModalOpen(true)}
            aria-label="Quick Search"
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Search className="w-[17px] h-[17px]" />
          </button>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            aria-label="Chart Settings"
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Settings2 className="w-[17px] h-[17px]" />
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Chart'}
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            {isFullscreen ? <Minimize2 className="w-[17px] h-[17px]" /> : <Maximize2 className="w-[17px] h-[17px]" />}
          </button>

          <button
            type="button"
            onClick={handleDownloadChartImage}
            aria-label="Download Chart Image"
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            <Camera className="w-[17px] h-[17px]" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            {theme === 'dark' ? <Sun className="w-[17px] h-[17px]" /> : <Moon className="w-[17px] h-[17px]" />}
          </button>

          <button
            type="button"
            onClick={() => setRightPanelOpen((o) => !o)}
            aria-label={rightPanelOpen ? 'Hide Watchlist Panel' : 'Show Watchlist Panel'}
            className="h-8 w-8 flex items-center justify-center rounded text-[#1E293B] dark:text-[#E2E8F0] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
          >
            {rightPanelOpen ? <PanelRightClose className="w-[17px] h-[17px]" /> : <PanelRightOpen className="w-[17px] h-[17px]" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('portfolio')}
            className="ml-0.5 h-8 px-3.5 rounded-full bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]/70"
          >
            Trade
          </button>
        </div>
      </div>

      {/* ORDERED LAYOUT PAIRS BAR */}
      {layoutPairs.length > 0 && (
        <div className="h-7 shrink-0 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] px-2.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mr-1 shrink-0">
            Pairs
          </span>
          {layoutPairs.map((sym) => {
            const active = sym === instrument.symbol;
            const tfBadge = pairStates[sym]?.timeframe;
            return (
              <div
                key={sym}
                className={`h-5 rounded flex items-center text-[11px] font-mono shrink-0 border transition-colors ${
                  active
                    ? 'bg-[#2962FF]/15 border-[#2962FF]/60 text-[var(--text-primary)] font-semibold'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSwitchLayoutPair(sym)}
                  className="px-1.5 h-full flex items-center gap-1 cursor-pointer focus-visible:outline-none"
                >
                  <span>{sym}</span>
                  {tfBadge && (
                    <span className="text-[9px] text-[var(--text-muted)]">{tfBadge}</span>
                  )}
                </button>
                <button
                  type="button"
                  title={`Remove ${sym} from layout`}
                  aria-label={`Remove ${sym} from layout`}
                  onClick={() => handleRemovePairFromLayout(sym)}
                  className="px-1 h-full text-[var(--text-muted)] hover:text-[#F23645] cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => {
              emptyLayoutModeRef.current = false;
              setIsSearchModalOpen(true);
            }}
            title="Add pair to layout (⌘K)"
            aria-label="Add pair to layout"
            className="h-5 w-5 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* MAIN WORKSPACE BODY */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* TRADINGVIEW-STYLE VERTICAL DRAWING TOOLBAR RAIL */}
        {showDrawingsPanel && (
          <DrawingToolbar
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          cursorMode={cursorMode}
          onSelectCursorMode={setCursorMode}
          zoomMode={zoomMode}
          onToggleZoomMode={() => {
            setZoomMode((z) => {
              const next = !z;
              if (next) setActiveTool('cursor');
              return next;
            });
          }}
          categoryLastTool={categoryLastTool}
          stayInDrawingMode={stayInDrawingMode}
          onToggleStayInDrawingMode={() => setStayInDrawingMode((v) => !v)}
          magnetMode={magnetMode}
          onToggleMagnetMode={handleToggleMagnetMode}
          onChangeMagnetMode={handleChangeMagnetMode}
          hideAllDrawings={hideAllDrawings}
          onToggleHideAll={() => setHideAllDrawings((v) => !v)}
          lockAllDrawings={lockAllDrawings}
          onToggleLockAll={handleToggleLockAll}
          hasSelectedDrawing={Boolean(selectedDrawingId)}
          hasAnyDrawings={activeDrawings.length > 0}
          activeIndicatorCount={
            indicators.filter((i) => i.enabled).length + activeCommunityIndicators.length
          }
          onRemoveSelected={() => selectedDrawingId && handleDeleteDrawing(selectedDrawingId)}
          onRemoveAll={() => setConfirmRemoveAllOpen(true)}
          onRemoveIndicators={handleRemoveIndicators}
          onRemoveAllDrawingsAndIndicators={handleRemoveAllDrawingsAndIndicators}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          objectManagerOpen={rightPanelOpen && rightPanelTab === 'objects'}
          onToggleObjectManager={() => {
            if (rightPanelOpen && rightPanelTab === 'objects') {
              setRightPanelTab('market');
            } else {
              setRightPanelOpen(true);
              setRightPanelTab('objects');
            }
          }}
          drawingCount={activeDrawings.length}
          favoriteTools={favoriteDrawingTools}
          onToggleFavoriteTool={handleToggleFavoriteTool}
          showFavoritesBar={showFavoritesBar}
          onToggleFavoritesBar={handleToggleFavoritesBar}
          onOpenToolHelp={(toolId) => setHelpModalToolId(toolId)}
        />
        )}

        {/* CENTER CHART + FLOATING CONTEXTUAL & NAVIGATION CONTROLS + BOTTOM STRIP */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-0 relative group/chartpane">
            {/* Bar Replay Selecting Hint Banner */}
            {replay.phase === 'selecting' && (
              <div
                role="status"
                className="absolute top-3 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md bg-[#2962FF] text-white text-xs font-medium shadow-xl"
              >
                <Rewind className="w-3.5 h-3.5 shrink-0" />
                <span>Click on the chart to select the starting bar</span>
                <button
                  type="button"
                  onClick={handleExitReplay}
                  title="Cancel bar replay (Esc)"
                  aria-label="Cancel bar replay"
                  className="ml-1 p-0.5 rounded hover:bg-white/20 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Floating Contextual Drawing Settings Toolbar when an object is selected */}
            {selectedDrawing && (
              <DrawingContextualToolbar
                drawing={selectedDrawing}
                instrument={instrument}
                anchorBounds={selectionBounds}
                hasClipboard={Boolean(clipboardDrawing)}
                lastCandleIndex={Math.max(0, chartCandles.length - 1)}
                onUpdate={(id, patch) => handleUpdateDrawing(id, patch, true)}
                onClone={handleCloneDrawing}
                onCopy={handleCopyDrawing}
                onPaste={handlePasteDrawing}
                onDelete={handleDeleteDrawing}
                onVisualOrder={handleVisualOrder}
                onOpenTemplates={() => setTemplateModalOpen(true)}
                templates={templates}
                onApplyTemplate={handleApplyTemplate}
                onSaveTemplate={(name, includeText) =>
                  handleCreateTemplate({
                    name,
                    tool: selectedDrawing.tool,
                    config: extractTemplateConfigFromDrawing(selectedDrawing, { includeText }),
                  })
                }
                onApplyDefaultTemplate={() => handleApplyDefaultTemplate(selectedDrawing)}
                onDeleteTemplate={handleDeleteTemplate}
                onCreateAlert={handleCreateAlertAtPrice}
                onStartInlineTextEdit={() => setInlineTextEditSeq((s) => s + 1)}
              />
            )}

            <Profiler id="chart-tree" onRender={chartTelemetry.onChartProfilerRender}>
              <TradingChartCanvas
                instrument={instrument}
                candles={chartCandles}
                timeframe={timeframe}
                chartStyle={chartStyle}
                indicators={indicators}
                compareInstrument={compareInstrument}
                compareCandles={chartCompareCandles}
                activeTool={activeTool}
                drawings={activeDrawings}
                templates={templates}
                selectedDrawingId={selectedDrawingId}
                onSelectDrawing={setSelectedDrawingId}
                onAddDrawing={handleAddDrawing}
                onUpdateDrawing={handleUpdateDrawing}
                onDeleteDrawing={handleDeleteDrawing}
                onSelectionBoundsChange={setSelectionBounds}
                magnetMode={magnetMode}
                cursorMode={cursorMode}
                zoomMode={zoomMode}
                onExitZoomMode={handleExitZoomMode}
                inlineTextEditSeq={inlineTextEditSeq}
                hideAllDrawings={hideAllDrawings}
                crosshairEnabled={crosshairEnabled}
                visualSettings={visualSettings}
                onChangeVisualSettings={handleChangeVisualSettings}
                theme={theme}
                dataState={dataState}
                candlesStale={candlesStale}
                liveSeriesStore={liveSeriesStoreRef.current ?? undefined}
                exportImageRef={exportImageRef}
                onAutoScaleChange={handleAutoScaleChange}
                onRequestOlderHistory={handleLoadOlderHistory}
                loadingOlderHistory={loadingOlderHistory}
                hasMoreHistory={replay.phase === 'off' ? hasMoreHistory : false}
                historyEndState={replay.phase === 'off' ? historyEndState : 'more'}
                historyLimitBars={historyLimitBars}
                alerts={symbolAlerts}
                onCreateAlertAtPrice={handleCreateAlertAtPrice}
                onDrawHorizontalAtPrice={handleDrawHorizontalAtPrice}
                onUpdateAlertPrice={updateAlertPrice}
                onCancelAlert={cancelAlert}
                onCopyPrice={handleCopyPrice}
                hoverPriceRef={hoverPriceRef}
                visibleRangeRef={visibleRangeRef}
                onViewportSettled={handleViewportSettled}
                navCommand={navCommand}
                onCancelTool={handleCancelTool}
                replayMode={replay.phase}
                onReplayPick={handleReplayPick}
                symbolNews={matchedSymbolNews}
                onOpenAllSymbolNews={handleOpenAllSymbolNews}
                pineScripts={pineScripts}
                onTogglePineScript={togglePineScriptVisibility}
                onRemovePineScript={removePineScript}
                onOpenPineSettings={(id) => setPineSettingsScriptId(id)}
                onOpenPineSource={(id) => openPineScriptInEditor(id)}
                onDuplicatePineScript={duplicatePineScript}
                onReorderPineScript={reorderPineScript}
                onOpenObjectTree={() => {
                  setRightPanelOpen(true);
                  setRightPanelTab('objects');
                }}
              />
            </Profiler>

            {/* B1: Lightweight inline candlestick skeleton only when initial bars are empty (no full-screen loader) */}
            {candlesLoading && candles.length === 0 && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-4 pr-[88px] pb-[34px]"
              >
                <div className="self-end mt-1 px-2.5 py-1 rounded bg-[var(--bg-surface)]/88 border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
                  Loading {instrument.symbol} {timeframe}...
                </div>
                <div className="flex-1 flex items-end gap-1.5 px-2 pt-16 opacity-35">
                  {Array.from({ length: 36 }).map((_, i) => (
                    <div
                      key={i}
                      className="flex-1 rounded-xs bg-[var(--text-muted)]/35 animate-pulse"
                      style={{ height: `${18 + ((i * 23) % 62)}%` }}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* B4: Cold-start "Loading history..." state waiting for candles_refreshed WebSocket event */}
            {!candlesLoading && coldStartPending && candles.length === 0 && !candlesError && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
              >
                <div className="pointer-events-auto max-w-sm w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 backdrop-blur-xs px-4 py-3.5 text-center shadow-lg space-y-1.5">
                  <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center justify-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#2962FF] animate-pulse" />
                    Loading history...
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Backfilling {instrument.symbol} ({timeframe}) candles. Chart will update
                    automatically as soon as history arrives.
                  </p>
                </div>
              </div>
            )}

            {!candlesLoading && candlesError && candles.length === 0 && (
              <div
                role="alert"
                className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B0E14]/85 backdrop-blur-xs p-4"
              >
                <div className="max-w-md w-full rounded-lg border border-[#2B313F] bg-[#131722] p-5 text-center shadow-2xl space-y-3">
                  <div className="text-sm font-semibold text-[#F1F5F9]">
                    Market data temporarily unavailable
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{candlesError}</p>
                  <button
                    type="button"
                    onClick={() => setCandlesRetrySeq((s) => s + 1)}
                    className="inline-flex items-center justify-center px-3.5 py-1.5 rounded text-xs font-medium bg-[#2962FF] hover:bg-[#1E53E5] text-white transition-colors cursor-pointer"
                  >
                    Retry loading candles
                  </button>
                </div>
              </div>
            )}

            {/* Quick Type-to-Switch Timeframe Overlay (Digits + Enter on Chart) */}
            {quickTfInput !== null && (() => {
              const previewTf = parseQuickTimeframeInput(quickTfInput);
              const previewOpt = previewTf ? getTimeframeOption(previewTf) : null;
              return (
                <div
                  role="dialog"
                  aria-label="Change chart interval"
                  className="absolute inset-0 z-30 flex items-center justify-center bg-black/35 backdrop-blur-[1px]"
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget) {
                      setQuickTfInput(null);
                      setQuickTfError(null);
                    }
                  }}
                >
                  <form
                    onSubmit={handleQuickTfSubmit}
                    className="w-72 p-4 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-[var(--text-primary)] text-center">
                      Change Interval
                    </div>
                    <input
                      autoFocus
                      type="text"
                      value={quickTfInput}
                      onChange={(e) => {
                        setQuickTfInput(e.target.value);
                        setQuickTfError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setQuickTfInput(null);
                          setQuickTfError(null);
                        }
                      }}
                      placeholder="e.g. 15, 1h, 4h, 1D"
                      aria-label="Chart interval"
                      className="w-full h-10 px-3 text-center text-lg font-mono font-semibold bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[#2962FF] rounded focus:outline-none"
                    />
                    {quickTfError ? (
                      <p role="alert" className="text-[11px] text-[#F0B90B] text-center leading-snug">
                        {quickTfError}
                      </p>
                    ) : previewOpt ? (
                      <p className="text-[11px] text-[#089981] text-center font-medium">
                        {previewOpt.label} ({previewOpt.shortLabel}) · Press Enter
                      </p>
                    ) : (
                      <p className="text-[11px] text-[var(--text-muted)] text-center">
                        Supported: {SUPPORTED_TIMEFRAMES.join(', ')}
                      </p>
                    )}
                  </form>
                </div>
              );
            })()}

            {/* Bar Replay Controls Bar (Bottom-Center of Chart while active) */}
            {replay.phase === 'active' && (
              <ReplayControls
                index={replay.index}
                totalBars={candles.length}
                playing={replay.playing}
                speed={replay.speed}
                onStepBack={handleReplayStepBack}
                onTogglePlay={handleReplayTogglePlay}
                onStepForward={handleReplayStepForward}
                onSpeedChange={handleReplaySpeedChange}
                onExit={handleExitReplay}
              />
            )}

            {/* Draggable Favorite Drawing Tools Toolbar (always visible while enabled via rail star) */}
            {showFavoritesBar && (
              <FavoriteDrawingToolbar
                favoriteTools={favoriteDrawingTools}
                activeTool={activeTool}
                zoomMode={zoomMode}
                onSelectTool={(toolId) => {
                  if (zoomMode) setZoomMode(false);
                  handleSelectTool(toolId);
                }}
              />
            )}

            {/* Floating Hover Chart Zoom / Pan / Reset Buttons (TradingView bottom-center style) */}
            {replay.phase !== 'active' &&
              (visualSettings.navigationButtonsVisibility ?? 'hover') !== 'hidden' && (
              <div className="hidden sm:flex group/navpill absolute bottom-4 left-1/2 -translate-x-1/2 z-20 pt-8 pb-3 px-12">
                <div
                  className={`flex items-center gap-3 transition-opacity duration-200 ${
                    (visualSettings.navigationButtonsVisibility ?? 'hover') === 'hover'
                      ? 'opacity-0 group-hover/navpill:opacity-100 focus-within:opacity-100'
                      : 'opacity-100'
                  }`}
                >
                  {/* Zoom Out (−) / Zoom In (+) */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Zoom out (Ctrl + Down Arrow)"
                      onClick={() => issueNav('zoom_out')}
                      className="w-7 h-7 rounded-md flex items-center justify-center bg-[#1E222D]/95 hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white border border-[#2E3444] shadow-md transition-colors cursor-pointer"
                    >
                      <span className="text-base leading-none font-medium">−</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Zoom in (Ctrl + Up Arrow)"
                      onClick={() => issueNav('zoom_in')}
                      className="w-7 h-7 rounded-md flex items-center justify-center bg-[#1E222D]/95 hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white border border-[#2E3444] shadow-md transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Scroll Left (<) / Scroll Right (>) */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Scroll Left"
                      onClick={() => issueNav('scroll_left')}
                      className="w-7 h-7 rounded-md flex items-center justify-center bg-[#1E222D]/95 hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white border border-[#2E3444] shadow-md transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Scroll Right"
                      onClick={() => issueNav('scroll_right')}
                      className="w-7 h-7 rounded-md flex items-center justify-center bg-[#1E222D]/95 hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white border border-[#2E3444] shadow-md transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Reset Chart View (↻) */}
                  <button
                    type="button"
                    aria-label="Reset Chart View"
                    onClick={() => issueNav('reset')}
                    className="w-7 h-7 rounded-md flex items-center justify-center bg-[#1E222D]/95 hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white border border-[#2E3444] shadow-md transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* MOBILE TRADINGVIEW CHART ACTION BAR + INTERVAL & DRAWINGS BOTTOM SHEETS */}
          <MobileChartControls
            symbol={instrument.symbol}
            timeframe={timeframe}
            activeRange={activeRange}
            activeTool={activeTool}
            favoriteTools={favoriteDrawingTools}
            showFavoritesBar={showFavoritesBar}
            canUndo={canUndo}
            canRedo={canRedo}
            drawingCount={activeDrawings.length}
            theme={theme}
            onOpenSymbolSearch={() => {
              emptyLayoutModeRef.current = false;
              setIsSearchModalOpen(true);
            }}
            onSelectTimeframe={(tf) => {
              setActiveRange(null);
              setTimeframe(tf);
            }}
            onSelectRange={handleSelectRange}
            onSelectTool={(tool) => {
              if (zoomMode) setZoomMode(false);
              handleSelectTool(tool);
            }}
            onToggleFavoriteTool={handleToggleFavoriteTool}
            onToggleFavoritesBar={handleToggleFavoritesBar}
            onOpenToolHelp={(toolId) => setHelpModalToolId(toolId)}
            onOpenIndicators={() => setIndicatorsModalOpen(true)}
            onOpenSettings={() => setSettingsModalOpen(true)}
            onCreateAlert={() => openCreateAlertModal(instrument.symbol)}
            onToggleReplay={handleToggleReplay}
            onToggleTheme={toggleTheme}
            onTakeScreenshot={handleDownloadChartImage}
            onRemoveAllDrawings={() => setConfirmRemoveAllOpen(true)}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />

          {/* BOTTOM RANGE, GO-TO-DATE, SCALE & TIMEZONE CLOCK BAR (Desktop & Tablet) */}
          <ChartBottomBar
            activeRange={activeRange}
            onSelectRange={handleSelectRange}
            onGoToDate={handleGoToDate}
            historyNotice={historyNotice}
            onDismissHistoryNotice={() => setHistoryNotice(null)}
            timezone={visualSettings.timezone}
            onChangeTimezone={(tz) =>
              setVisualSettings((prev) => ({ ...prev, timezone: tz }))
            }
            exchange={instrument.exchange}
            category={instrument.category}
            logScale={visualSettings.logScale}
            percentScale={visualSettings.percentScale}
            autoScale={visualSettings.autoScale}
            scaleModesVisibility={visualSettings.scaleModesVisibility ?? 'always'}
            onToggleLogScale={() =>
              setVisualSettings((prev) => ({
                ...prev,
                logScale: !prev.logScale,
                percentScale: prev.logScale ? prev.percentScale : false,
              }))
            }
            onTogglePercentScale={() =>
              setVisualSettings((prev) => ({
                ...prev,
                percentScale: !prev.percentScale,
                logScale: prev.percentScale ? prev.logScale : false,
              }))
            }
            onResetAutoScale={() => {
              setVisualSettings((prev) => ({ ...prev, autoScale: true }));
              issueNav('reset');
            }}
          />
        </div>

        {/* RIGHT PANEL: WATCHLIST & STATS OR DRAWING OBJECT MANAGER */}
        {rightPanelOpen && (
          <aside className="hidden md:flex w-[300px] shrink-0 flex-col bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] overflow-hidden">
            {/* Panel Mode Switcher */}
            <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
              <button
                type="button"
                onClick={() => setRightPanelTab('market')}
                className={`py-2 text-[12px] font-semibold transition-colors cursor-pointer border-b-2 ${
                  rightPanelTab === 'market'
                    ? 'text-[var(--text-primary)] border-[#2962FF] bg-[var(--bg-surface)]'
                    : 'text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)]'
                }`}
              >
                Watchlist & Info
              </button>
              <button
                type="button"
                onClick={() => setRightPanelTab('objects')}
                className={`py-2 text-[12px] font-semibold transition-colors cursor-pointer border-b-2 ${
                  rightPanelTab === 'objects'
                    ? 'text-[var(--text-primary)] border-[#2962FF] bg-[var(--bg-surface)]'
                    : 'text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)]'
                }`}
              >
                Object Tree ({activeDrawings.length})
              </button>
            </div>

            {rightPanelTab === 'objects' ? (
              <div className="flex-1 min-h-0">
                <DrawingObjectManager
                  instrument={instrument}
                  indicators={indicators}
                  onToggleIndicator={toggleIndicator}
                  pineScripts={pineScripts}
                  onTogglePineScript={togglePineScriptVisibility}
                  onOpenPineSettings={(id) => setPineSettingsScriptId(id)}
                  onRemovePineScript={removePineScript}
                  drawings={activeDrawings}
                  selectedId={selectedDrawingId}
                  currentTimeframe={timeframe}
                  onSelectDrawing={(id) => {
                    setSelectedDrawingId(id);
                    setActiveTool('cursor');
                  }}
                  onLocateDrawing={(d) => {
                    if (d.positionData) {
                      const anchored = resolvePositionForCandles(
                        d.positionData,
                        d.points,
                        chartCandles,
                        timeframe
                      );
                      issueNav('locate', Math.round(anchored.startIndex));
                    } else if (d.points[0]) {
                      issueNav(
                        'locate',
                        Math.round(resolvePointFractionalIndex(d.points[0], chartCandles, timeframe))
                      );
                    }
                  }}
                  onUpdateDrawing={(id, patch) => handleUpdateDrawing(id, patch, true)}
                  onBatchUpdateDrawings={handleBatchUpdateDrawings}
                  onVisualOrder={handleVisualOrder}
                  onDeleteDrawing={handleDeleteDrawing}
                />
              </div>
            ) : (
              <div ref={rightPaneContainerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Top Pane: Independently Scrollable TradingView Watchlist */}
                <WatchlistPanel
                  watchlists={watchlists}
                  activeWatchlist={activeWatchlist ?? null}
                  instruments={instruments}
                  selectedSymbol={instrument.symbol}
                  heightPct={watchlistSplitPct}
                  loading={instruments.length === 0}
                  onSelectWatchlist={setActiveWatchlistId}
                  onSelectSymbol={setSelectedSymbol}
                  onAddSymbol={addSymbolToWatchlist}
                  onRemoveSymbol={removeSymbolFromWatchlist}
                />

                {/* Draggable Horizontal Splitter Bar between Watchlist & Symbol Details */}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  title="Drag to resize Watchlist and Details"
                  onPointerDown={handleRightSplitterPointerDown}
                  className="h-1.5 shrink-0 cursor-row-resize bg-[var(--border-subtle)]/70 hover:bg-[#2962FF]/70 transition-colors flex items-center justify-center group/split"
                >
                  <span className="w-8 h-[2px] rounded-full bg-[var(--text-muted)]/50 group-hover/split:bg-white/90 transition-colors" />
                </div>

                {/* Bottom Pane: Independently Scrollable Selected Pair Details */}
                <div className="flex-1 min-h-0 overflow-y-auto tv-scroll">
                  {/* Instrument Details & Market Statistics */}
                  <div className="p-3.5 border-b border-[var(--border-subtle)] space-y-3">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <InstrumentLogo symbol={instrument.symbol} category={instrument.category} size={32} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-semibold text-[var(--text-primary)] leading-tight truncate">
                            {instrument.symbol}
                          </div>
                          <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                            {instrument.name} · {getInstrumentServerName(instrument)}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                            {instrument.category}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 mt-0.5 ${
                          instrument.status === 'Closed' ? 'text-[var(--text-muted)]' : 'text-[#089981]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            instrument.status === 'Closed' ? 'bg-[var(--text-muted)]' : 'bg-[#089981]'
                          }`}
                        />
                        <span>
                          {instrument.status === 'Closed'
                            ? 'Market closed'
                            : instrument.status === '24/7'
                              ? 'Market open 24/7'
                              : 'Market open'}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-baseline flex-wrap gap-x-2 gap-y-0.5">
                      <span
                        ref={sidebarPriceRef}
                        className="text-[24px] leading-none font-mono font-semibold tabular-nums tracking-tight text-[var(--text-primary)]"
                      />
                      {instrument.symbol.includes('/') && (
                        <span className="text-[11px] font-mono uppercase text-[var(--text-muted)]">
                          {instrument.symbol.split('/')[1]}
                        </span>
                      )}
                      <span className="text-[13px] font-mono font-medium tabular-nums">
                        <PriceChangeText
                          value={instrument.change}
                          percent={instrument.changePercent}
                          decimals={instrument.decimals}
                          showPriceDelta
                        />
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                        <span>L {formatPrice(instrument.low24h, instrument.decimals)}</span>
                        <span className="text-[var(--text-muted)]">24h Range</span>
                        <span>H {formatPrice(instrument.high24h, instrument.decimals)}</span>
                      </div>
                      {(() => {
                        const storePrice = liveSeriesStoreRef.current?.getCurrentPrice() ?? instrument.price;
                        const hasRange =
                          typeof storePrice === 'number' &&
                          Number.isFinite(storePrice) &&
                          typeof instrument.low24h === 'number' &&
                          Number.isFinite(instrument.low24h) &&
                          typeof instrument.high24h === 'number' &&
                          Number.isFinite(instrument.high24h);
                        const rangePct = hasRange
                          ? Math.max(
                              4,
                              Math.min(
                                100,
                                ((storePrice - instrument.low24h) /
                                  Math.max(1e-9, instrument.high24h - instrument.low24h)) *
                                  100
                              )
                            )
                          : 0;
                        return (
                          <div className="h-[4px] bg-[var(--bg-canvas)] rounded-full overflow-hidden flex items-center">
                            <div
                              className="h-full bg-[#2962FF] rounded-full transition-all duration-300"
                              style={{ width: `${rangePct.toFixed(1)}%` }}
                            />
                          </div>
                        );
                      })()}
                    </div>

                    <div className="grid grid-cols-2 gap-y-2 gap-x-3 pt-2.5 text-[12px] border-t border-[var(--border-subtle)]">
                      <div>
                        <span className="text-[11px] text-[var(--text-muted)] block">Bid / Ask</span>
                        <span
                          ref={sidebarBidAskRef}
                          className="tabular-nums font-medium text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <span className="text-[11px] text-[var(--text-muted)] block">Spread</span>
                        <span
                          ref={sidebarSpreadRef}
                          className="tabular-nums font-medium text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <span className="text-[11px] text-[var(--text-muted)] block">24h Volume</span>
                        <span className="tabular-nums font-medium text-[var(--text-primary)]">{instrument.volumeLabel}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[var(--text-muted)] block">RSI (14)</span>
                        <span className="tabular-nums font-medium text-[var(--text-primary)]">
                          {typeof instrument.rsi14 === 'number' && Number.isFinite(instrument.rsi14)
                            ? instrument.rsi14.toFixed(1)
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[var(--text-muted)] block">52W Range</span>
                        <span className="tabular-nums font-medium text-[var(--text-primary)]">
                          {formatPrice(instrument.low52w, instrument.decimals)} – {formatPrice(instrument.high52w, instrument.decimals)}
                        </span>
                      </div>
                      {instrument.marketCapLabel && (
                        <div>
                          <span className="text-[11px] text-[var(--text-muted)] block">Market Cap</span>
                          <span className="tabular-nums font-medium text-[var(--text-primary)]">{instrument.marketCapLabel}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Currency-Matched Symbol News Card + Performance Grid + Seasonals Sparkline */}
                  <SymbolNewsAndStatsPanel
                    instrument={instrument}
                    candles={chartCandles}
                    matchedNews={matchedSymbolNews}
                    matchedCurrencies={matchedCurrencies}
                    onOpenFullNewsScreen={() => openNewsForSymbol(instrument.symbol)}
                  />

                  {/* Symbol Price Alerts */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                        Price Alerts ({symbolAlerts.length})
                      </span>
                      <Button size="xs" variant="secondary" onClick={() => openCreateAlertModal(instrument.symbol)}>
                        <BellPlus className="w-3 h-3" />
                        Add
                      </Button>
                    </div>
                    {symbolAlerts.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)] py-1">
                        No alerts configured for {instrument.symbol}.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                      {symbolAlerts.map((al) => (
                        <div
                          key={al.id}
                          className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px]"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-[var(--text-primary)]">{al.condition}</span>
                            <span
                              className={`font-medium ${
                                al.status === 'Active'
                                  ? 'text-[#2962FF]'
                                  : al.status === 'Triggered'
                                  ? 'text-[#089981]'
                                  : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {al.status}
                            </span>
                          </div>
                          <div className="tabular-nums text-[12px] text-[var(--text-secondary)] mt-0.5">
                            Target: {formatPrice(al.targetPrice, instrument.decimals)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Far-right vertical icon rail is rendered globally by RightWorkspaceDock */}

        {/* MOBILE OBJECT MANAGER OVERLAY (< md screens) */}
        {rightPanelOpen && rightPanelTab === 'objects' && (
          <div className="md:hidden fixed inset-y-12 right-0 w-72 max-w-[85vw] z-40 border-l border-[var(--border-strong)] shadow-2xl bg-[var(--bg-surface)]">
            <DrawingObjectManager
              drawings={activeDrawings}
              selectedId={selectedDrawingId}
              currentTimeframe={timeframe}
              onSelectDrawing={(id) => {
                setSelectedDrawingId(id);
                setActiveTool('cursor');
              }}
              onLocateDrawing={(d) => {
                if (d.positionData) {
                  const anchored = resolvePositionForCandles(
                    d.positionData,
                    d.points,
                    chartCandles,
                    timeframe
                  );
                  issueNav('locate', Math.round(anchored.startIndex));
                } else if (d.points[0]) {
                  issueNav(
                    'locate',
                    Math.round(resolvePointFractionalIndex(d.points[0], chartCandles, timeframe))
                  );
                }
              }}
              onUpdateDrawing={(id, patch) => handleUpdateDrawing(id, patch, true)}
              onBatchUpdateDrawings={handleBatchUpdateDrawings}
              onVisualOrder={handleVisualOrder}
              onDeleteDrawing={handleDeleteDrawing}
              onClose={() => setRightPanelTab('market')}
            />
          </div>
        )}
      </div>

      {/* TradingView-Style Indicators, Metrics, Scripts & Marketplace Modal */}
      <IndicatorsMarketplaceModal
        open={indicatorsModalOpen}
        onClose={() => setIndicatorsModalOpen(false)}
        symbol={instrument.symbol}
        indicators={indicators}
        onToggleIndicator={toggleIndicator}
        activeCommunityIds={activeCommunityIndicators}
        onToggleCommunityIndicator={(id, name) => {
          setActiveCommunityIndicators((prev) => {
            const exists = prev.includes(id);
            pushToast({
              title: exists ? 'Indicator removed' : 'Indicator added to chart',
              description: name,
              variant: exists ? 'info' : 'success',
            });
            return exists ? prev.filter((x) => x !== id) : [...prev, id];
          });
        }}
        customScripts={customScripts}
        onSaveCustomScripts={(next) => {
          setCustomScripts(next);
          pushToast({
            title: 'Custom scripts updated',
            description: `${next.filter((s) => s.enabled).length} active on chart`,
            variant: 'success',
          });
        }}
      />

      {/* Compare Symbol Modal */}
      <Modal
        open={compareModalOpen}
        onClose={() => setCompareModalOpen(false)}
        title="Compare Instrument"
        subtitle={`Overlay relative performance against ${instrument.symbol}`}
      >
        <div className="space-y-4">
          <Select
            value={compareSymbol}
            onChange={(e) => setCompareSymbol(e.target.value)}
            className="w-full"
          >
            <option value="">None (Disable comparison)</option>
            {instruments
              .filter((i) => i.symbol !== instrument.symbol)
              .map((i) => (
                <option key={i.symbol} value={i.symbol}>
                  {i.symbol} — {i.name} ({i.category})
                </option>
              ))}
          </Select>
          <div className="flex justify-end gap-2">
            {compareSymbol && (
              <Button
                variant="ghost"
                onClick={() => {
                  setCompareSymbol('');
                  setCompareModalOpen(false);
                }}
              >
                Clear Comparison
              </Button>
            )}
            <Button variant="primary" onClick={() => setCompareModalOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </Modal>

      {/* Chart Settings Modal (7-Tab TradingView-style Settings with Draft & Templates) */}
      <ChartSettingsModal
        open={settingsModalOpen}
        visualSettings={visualSettings}
        defaultTimezone={normalizeSettingsTimezone(settings.timezone)}
        notifySound={settings.notifySound}
        onApply={(next) => {
          setVisualSettings(next);
          const soundPatch: { notifySound?: boolean; notifySoundVolume?: number } = {};
          if (
            typeof next.alertVolumeEnabled === 'boolean' &&
            next.alertVolumeEnabled !== settings.notifySound
          ) {
            soundPatch.notifySound = next.alertVolumeEnabled;
          }
          if (
            typeof next.alertVolumeLevel === 'number' &&
            next.alertVolumeLevel !== (settings.notifySoundVolume ?? 70)
          ) {
            soundPatch.notifySoundVolume = next.alertVolumeLevel;
          }
          if (Object.keys(soundPatch).length > 0) {
            updateSettings(soundPatch);
          }
        }}
        onClose={() => setSettingsModalOpen(false)}
      />

      {/* Drawing Template Manager Modal */}
      <DrawingTemplateManager
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        templates={templates}
        selectedDrawing={selectedDrawing}
        activeTool={activeTool}
        onCreateTemplate={handleCreateTemplate}
        onApplyTemplate={handleApplyTemplate}
        onRenameTemplate={handleRenameTemplate}
        onDuplicateTemplate={handleDuplicateTemplate}
        onDeleteTemplate={handleDeleteTemplate}
        onSetDefaultTemplate={handleSetDefaultTemplate}
      />

      {/* Destructive Confirmation: Remove All Drawings for Symbol */}
      <Modal
        open={confirmRemoveAllOpen}
        onClose={() => setConfirmRemoveAllOpen(false)}
        title={`Remove All Drawings on ${instrument.symbol}?`}
        subtitle="You can undo this action immediately with Ctrl+Z if needed."
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            This will remove all <span className="font-mono font-semibold text-[var(--text-primary)]">{activeDrawings.length}</span> drawing object{activeDrawings.length === 1 ? '' : 's'} currently placed on <span className="font-mono font-semibold text-[var(--text-primary)]">{instrument.symbol}</span>.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmRemoveAllOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleRemoveAllForSymbol}>
              Remove All
            </Button>
          </div>
        </div>
      </Modal>
      {/* Chart Layout Modals (Create, Rename, Open, Share, 409 Conflict) */}
      <CreateLayoutModal
        open={createLayoutModalOpen}
        currentSymbol={instrument.symbol}
        onClose={() => setCreateLayoutModalOpen(false)}
        onCreate={handleCreateNewLayout}
      />

      <RenameLayoutModal
        open={renameLayoutModalOpen}
        initialName={layoutName}
        onClose={() => setRenameLayoutModalOpen(false)}
        onRename={handleRenameActiveLayout}
      />

      <OpenLayoutModal
        open={openLayoutModalOpen}
        layouts={layoutsList}
        activeLayoutId={activeLayoutId}
        loading={layoutsListLoading}
        onClose={() => setOpenLayoutModalOpen(false)}
        onSelectLayout={handleSelectLayout}
        onRenameLayout={handleRenameLayoutFromList}
        onDeleteLayout={handleDeleteLayout}
        onCreateNew={() => setCreateLayoutModalOpen(true)}
      />

      <ShareLayoutModal
        open={shareLayoutModalOpen}
        layoutId={activeLayoutId}
        layoutName={layoutName}
        onClose={() => setShareLayoutModalOpen(false)}
      />

      <LayoutConflictModal
        conflict={layoutConflict}
        busy={conflictResolving}
        onReloadServer={() => void handleReloadConflictServer()}
        onSaveAsNew={() => void handleSaveConflictAsNew()}
        onDismiss={() => setLayoutConflict(null)}
      />

      <PineScriptSettingsModal
        script={pineSettingsScript}
        onClose={() => setPineSettingsScriptId(null)}
        onSaveOverrides={updatePineScriptInputs}
      />

      <DrawingToolHelpModal
        toolId={helpModalToolId}
        isFavorite={helpModalToolId ? favoriteDrawingTools.includes(helpModalToolId) : false}
        onClose={() => setHelpModalToolId(null)}
        onSelectToolId={(nextId) => setHelpModalToolId(nextId)}
        onUseTool={(toolId) => {
          if (zoomMode) setZoomMode(false);
          handleSelectTool(toolId);
        }}
        onToggleFavorite={handleToggleFavoriteTool}
      />
    </div>
  );
}
