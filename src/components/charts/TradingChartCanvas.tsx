import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bell,
  Braces,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Copy,
  Eye,
  EyeOff,
  Info,
  Layers,
  MoreHorizontal,
  Plus,
  Settings,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  Candle,
  ChartDrawing,
  ChartStyle,
  CursorMode,
  DrawingTool,
  IndicatorConfig,
  Instrument,
  LineStyle,
  MagnetMode,
  PriceAlert,
  Timeframe,
} from '../../types/market';
import {
  DEFAULT_FIB_LEVELS,
  getDrawingToolDef,
} from '../../data/drawingToolsCatalog';
import { getDefaultConfigForTool } from '../../data/drawingTemplatesCatalog';
import { formatPrice } from '../../utils/indicators';
import { IncrementalIndicatorEngine, IndicatorSeriesBundle } from '../../utils/incrementalIndicators';
import { createIndicatorComputeClient, IndicatorComputeClient } from '../../utils/indicatorWorkerClient';
import type { HistoryEndState } from '../../utils/chartCandleCache';
import type { ChartLiveSeriesStore } from '../../utils/chartLiveSeriesStore';
import { resolveUnifiedMarketStatus, UnifiedStatusTone } from '../../utils/marketFreshness';
import {
  computeCandleGeometry,
  computeVisiblePriceScale,
  DEFAULT_RIGHT_OFFSET_BARS,
  DEFAULT_VISIBLE_CANDLES,
  seriesHasVolume,
} from '../../utils/chartPriceScale';
import {
  computePositionCandleReach,
  computePositionMetrics,
  formatMetricNumber,
  getInstrumentTickMeta,
} from '../../utils/positionMetrics';
import { SelectionBounds } from './DrawingContextualToolbar';
import { DrawingTemplate, PositionDrawingData } from '../../types/market';
import {
  computeCandleCountdownState,
  formatTimeframeShortLabel,
  getTimeframeDurationSeconds,
} from '../../utils/candleTimer';
import {
  indexToTimeSec,
  resolvePointFractionalIndex,
  resolvePositionForCandles,
} from '../../utils/drawingTimeAnchor';
import { CurrencyFlagLogo, getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';
import {
  buildChartEventMarkers,
  formatEventDateTime,
  resolveEventCurrencyCode,
} from '../../utils/chartEventMarkers';
import {
  ActivePineScript,
  evaluatePineScript,
  PineEvaluationResult,
} from '../../utils/pineScriptEngine';
import { KestrelLoader } from '../ui/KestrelLoader';
import { ChartContextMenu } from './ChartContextMenu';
import { CandleColorPopover } from './CandleColorPopover';
import { computePriceFromCanvasY, roundPriceToDecimals } from '../../utils/alertHelpers';
import { clampRightOffset } from '../../utils/candleHistory';
import {
  formatAxisTimestamp,
  formatCrosshairTimestamp,
  resolveEffectiveTimeZone,
} from '../../utils/chartTimezones';
import {
  applyRectangleHandleDrag,
  computeProportionalZoomVisibleBars,
  formatMeasurementDuration,
  getDrawingLabelText,
  getRectangleHandles,
  normalizeMagnetMode,
  RectangleHandleKind,
  snapEndpointAngleWithShift,
  snapPriceWithMagnet,
} from '../../utils/chartZoom';
import type { MatchedSymbolNewsItem } from '../../utils/newsSymbolMatcher';

export type MarketDataState = 'LIVE' | 'POLLED' | 'DELAYED' | 'SIMULATED' | 'STALE' | 'CLOSED' | 'NO_DATA' | 'UNAVAILABLE';

export interface ChartVisualSettings {
  showGrid: boolean;
  showPriceLine: boolean;
  showVolume: boolean;
  logScale: boolean;
  percentScale: boolean;
  autoScale: boolean;
  chartTheme: 'light' | 'dark';
  timezone: string;
  rightOffsetBars: number;
  favoriteTimeframes?: Timeframe[];
  colorByPrevClose?: boolean;
  bodyVisible?: boolean;
  borderVisible?: boolean;
  wickVisible?: boolean;
  bodyUp?: string;
  bodyDown?: string;
  borderUp?: string;
  borderDown?: string;
  wickUp?: string;
  wickDown?: string;
  pricePrecision?: 'default' | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  statusLogo?: boolean;
  statusTitleMode?: 'name' | 'description' | 'ticker';
  statusMarketOpen?: boolean;
  statusOhlc?: boolean;
  statusBarChange?: boolean;
  statusVolume?: boolean;
  statusLastDayChange?: boolean;
  statusBuySell?: boolean;
  statusIndicatorTitles?: boolean;
  statusIndicatorInputs?: boolean;
  statusIndicatorValues?: boolean;
  legendOpacity?: number;
  scaleCurrencyAndUnit?: 'always' | 'hover' | 'hidden';
  scaleModesVisibility?: 'always' | 'hover' | 'hidden';
  lockPriceToBarRatio?: boolean;
  priceToBarRatio?: number;
  scalesPlacement?: 'auto' | 'left' | 'right';
  noOverlappingLabels?: boolean;
  showPlusButton?: boolean;
  showCountdown?: boolean;
  symbolPriceLabelMode?: 'name_value_line' | 'value_line' | 'hidden';
  symbolPriceLineColor?: string;
  prevDayCloseMode?: 'hidden' | 'line' | 'label';
  prevDayCloseColor?: string;
  backgroundType?: 'solid' | 'gradient';
  backgroundColor?: string;
  backgroundGradientEnd?: string;
  vertGridVisible?: boolean;
  vertGridColor?: string;
  horzGridVisible?: boolean;
  horzGridColor?: string;
  crosshairColor?: string;
  crosshairStyle?: LineStyle;
  watermarkMode?: 'hidden' | 'symbol' | 'replay';
  watermarkColor?: string;
  scaleTextColor?: string;
  scaleFontSize?: number;
  scaleLinesColor?: string;
  navigationButtonsVisibility?: 'always' | 'hover' | 'hidden';
  paneButtonsVisibility?: 'always' | 'hover' | 'hidden';
  tradingBuySellButtons?: boolean;
  tradingShowPositions?: boolean;
  tradingShowOrders?: boolean;
  tradingExecutionMarkers?: boolean;
  alertLinesVisible?: boolean;
  alertLineColor?: string;
  alertOnlyActive?: boolean;
  alertVolumeEnabled?: boolean;
  alertVolumeLevel?: number;
  alertAutoHideToasts?: boolean;
  eventsIdeasMode?: 'all' | 'following' | 'hidden';
  sessionBreaksVisible?: boolean;
  sessionBreaksColor?: string;
  sessionBreaksStyle?: LineStyle;
  eventsEconomicVisible?: boolean;
  eventsEconomicOnlyFuture?: boolean;
  eventsEconomicBreaksColor?: string;
  eventsLatestNews?: boolean;
  eventsNewsNotification?: boolean;
}

export interface NavCommand {
  seq: number;
  type:
    | 'zoom_in'
    | 'zoom_out'
    | 'scroll_left'
    | 'scroll_right'
    | 'reset'
    | 'fit'
    | 'locate'
    | 'set_range'
    | 'locate_time'
    | 'restore_range';
  targetIndex?: number;
  fromTime?: number | null;
  targetTime?: number;
  visibleCount?: number;
  rightOffset?: number;
}

export interface ChartVisibleRangeSnapshot {
  fromTime?: number;
  toTime?: number;
  visibleCount: number;
  rightOffset: number;
}

interface TradingChartCanvasProps {
  instrument: Instrument;
  candles: Candle[];
  timeframe: Timeframe;
  chartStyle: ChartStyle;
  indicators: IndicatorConfig[];
  compareInstrument: Instrument | null;
  compareCandles: Candle[] | null;
  activeTool: DrawingTool;
  drawings: ChartDrawing[];
  templates: DrawingTemplate[];
  selectedDrawingId: string | null;
  onSelectDrawing: (id: string | null) => void;
  onAddDrawing: (drawing: Omit<ChartDrawing, 'id' | 'name' | 'groupName'>) => void;
  onUpdateDrawing: (id: string, patch: Partial<ChartDrawing>, recordHistory?: boolean) => void;
  onDeleteDrawing?: (id: string) => void;
  onSelectionBoundsChange?: (bounds: SelectionBounds | null) => void;
  magnetMode: boolean | MagnetMode;
  cursorMode?: CursorMode;
  zoomMode?: boolean;
  onExitZoomMode?: () => void;
  inlineTextEditSeq?: number;
  hideAllDrawings: boolean;
  crosshairEnabled: boolean;
  visualSettings: ChartVisualSettings;
  theme: 'dark' | 'light';
  dataState?: MarketDataState;
  candlesStale?: boolean;
  liveSeriesStore?: ChartLiveSeriesStore;
  exportImageRef?: React.MutableRefObject<(() => string | null) | null>;
  onAutoScaleChange?: (auto: boolean) => void;
  onRequestOlderHistory?: () => void;
  loadingOlderHistory?: boolean;
  hasMoreHistory?: boolean;
  historyEndState?: HistoryEndState;
  historyLimitBars?: number;
  alerts?: PriceAlert[];
  onCreateAlertAtPrice?: (price: number) => void;
  onDrawHorizontalAtPrice?: (price: number) => void;
  onUpdateAlertPrice?: (alertId: string, nextPrice: number, version?: number) => void;
  onCancelAlert?: (alertId: string) => void;
  onCopyPrice?: (formattedPrice: string) => void;
  onResetView?: () => void;
  hoverPriceRef?: React.MutableRefObject<number | null>;
  visibleRangeRef?: React.MutableRefObject<ChartVisibleRangeSnapshot | null>;
  onViewportSettled?: () => void;
  readOnly?: boolean;
  onHoverCandle?: (candle: Candle | null, index: number | null) => void;
  onChangeVisualSettings?: (patch: Partial<ChartVisualSettings>) => void;
  navCommand: NavCommand | null;
  onCancelTool: () => void;
  replayMode?: 'off' | 'selecting' | 'active';
  onReplayPick?: (index: number) => void;
  symbolNews?: MatchedSymbolNewsItem[];
  onOpenAllSymbolNews?: () => void;
  pineScripts?: ActivePineScript[];
  onTogglePineScript?: (id: string) => void;
  onRemovePineScript?: (id: string) => void;
  onOpenPineSettings?: (id: string) => void;
  onOpenPineSource?: (id: string) => void;
  onDuplicatePineScript?: (id: string) => void;
  onReorderPineScript?: (id: string, direction: 'front' | 'back') => void;
  onOpenObjectTree?: () => void;
}

interface PendingPoint {
  index: number;
  price: number;
  time?: number;
}

type PositionHandleKind = 'tp' | 'sl' | 'entry' | 'left_time' | 'right_time';

interface HoveredHandleInfo {
  drawingId: string;
  handle: PositionHandleKind | RectangleHandleKind | number;
  x: number;
  y: number;
  label: string;
  cursor?: string;
}

function isDrawingVisibleOnTimeframe(d: ChartDrawing, tf: Timeframe): boolean {
  if (!d.visible) return false;
  if (!d.visibleIntervals || d.visibleIntervals.length === 0) return true;
  return d.visibleIntervals.includes(tf);
}

function applyLineStyle(ctx: CanvasRenderingContext2D, style: LineStyle) {
  if (style === 'dashed') ctx.setLineDash([6, 4]);
  else if (style === 'dotted') ctx.setLineDash([2, 3]);
  else ctx.setLineDash([]);
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return hex;
}

export const TradingChartCanvas = React.memo(function TradingChartCanvas({
  instrument,
  candles,
  timeframe,
  chartStyle,
  indicators,
  compareInstrument,
  compareCandles,
  activeTool,
  drawings,
  templates,
  selectedDrawingId,
  onSelectDrawing,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onSelectionBoundsChange,
  magnetMode,
  cursorMode = 'cross',
  zoomMode = false,
  onExitZoomMode,
  inlineTextEditSeq = 0,
  hideAllDrawings,
  crosshairEnabled,
  visualSettings,
  theme,
  dataState = 'LIVE',
  candlesStale = false,
  liveSeriesStore,
  exportImageRef,
  onAutoScaleChange,
  onRequestOlderHistory,
  loadingOlderHistory = false,
  hasMoreHistory = true,
  historyEndState = 'more',
  historyLimitBars = 5000,
  alerts = [],
  onCreateAlertAtPrice,
  onDrawHorizontalAtPrice,
  onUpdateAlertPrice,
  onCancelAlert,
  onCopyPrice,
  onResetView,
  hoverPriceRef,
  visibleRangeRef,
  onViewportSettled,
  readOnly = false,
  onHoverCandle,
  onChangeVisualSettings,
  navCommand,
  onCancelTool,
  replayMode = 'off',
  onReplayPick,
  symbolNews = [],
  onOpenAllSymbolNews,
  pineScripts = [],
  onTogglePineScript,
  onRemovePineScript,
  onOpenPineSettings,
  onOpenPineSource,
  onDuplicatePineScript,
  onReorderPineScript,
  onOpenObjectTree,
}: TradingChartCanvasProps) {
  const effectiveChartTheme: 'light' | 'dark' = visualSettings.chartTheme ?? theme ?? 'light';
  const defaultRightWhitespace = Math.max(
    0,
    Math.min(40, visualSettings.rightOffsetBars ?? DEFAULT_RIGHT_OFFSET_BARS)
  );
  const effectiveTimeZone = useMemo(
    () => resolveEffectiveTimeZone(visualSettings.timezone, instrument.exchange, instrument.category),
    [visualSettings.timezone, instrument.exchange, instrument.category]
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState({ width: 900, height: 520 });
  const [visibleCount, setVisibleCount] = useState(DEFAULT_VISIBLE_CANDLES);
  const [rightOffset, setRightOffset] = useState(-defaultRightWhitespace);
  const rightOffsetRef = useRef(rightOffset);
  rightOffsetRef.current = rightOffset;
  const visibleCountRef = useRef(visibleCount);
  visibleCountRef.current = visibleCount;

  // Vertical price-scale manual zoom/offset & free-pan price window (null = auto-fit)
  const [priceScaleZoom, setPriceScaleZoom] = useState(1);
  const [priceScaleOffset, setPriceScaleOffset] = useState(0);
  const [manualPriceRange, setManualPriceRange] = useState<{ min: number; max: number } | null>(null);
  const manualPriceRangeRef = useRef<{ min: number; max: number } | null>(null);
  manualPriceRangeRef.current = manualPriceRange;
  const [isDraggingPriceAxis, setIsDraggingPriceAxis] = useState(false);
  const [isHoveringPriceAxis, setIsHoveringPriceAxis] = useState(false);
  const priceDragStartRef = useRef<{
    y: number;
    startZoom: number;
    startOffset: number;
    startMinPrice: number;
    startMaxPrice: number;
  } | null>(null);

  const hoverPosRef = useRef<{ x: number; y: number } | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const axisPlusBtnRef = useRef<HTMLButtonElement | null>(null);
  const currentPriceLogoRef = useRef<HTMLDivElement | null>(null);
  const lastHoveredBarIdxRef = useRef<number | null>(null);
  const setHoverPosImperativeRef = useRef<(next: { x: number; y: number } | null) => void>(() => {});
  const setHoverPos = useCallback((next: { x: number; y: number } | null) => {
    setHoverPosImperativeRef.current(next);
  }, []);
  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
    };
  }, []);
  const [hoveredDrawingId, setHoveredDrawingId] = useState<string | null>(null);
  const [hoveredHandle, setHoveredHandle] = useState<HoveredHandleInfo | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{
    x: number;
    y: number;
    startOffset: number;
    startMinPrice: number;
    startMaxPrice: number;
    verticalUnlocked: boolean;
  } | null>(null);

  // Part F4: Context menu, hover '+' button on price axis, and draggable alert lines
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; price: number } | null>(null);
  const [candleColorPopover, setCandleColorPopover] = useState<{ x: number; y: number } | null>(null);
  const candleClickCandidateRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [hoveringAxisPlus, setHoveringAxisPlus] = useState(false);
  const [hoveredAlertId, setHoveredAlertId] = useState<string | null>(null);
  const [draggingAlert, setDraggingAlert] = useState<{
    id: string;
    origPrice: number;
    price: number;
    version?: number;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  // Pointer tracking for 2-finger pinch zoom & pan + smooth flick inertia
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    midX: number;
    startVisible: number;
    startOffset: number;
  } | null>(null);
  const velocitySamplesRef = useRef<Array<{ t: number; x: number }>>([]);
  const inertiaRafRef = useRef<number | null>(null);

  const stopInertia = () => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  };

  useEffect(() => () => {
    stopInertia();
    clearLongPress();
  }, []);

  // Re-sync manual price scale when user re-enables Auto-Fit from bottom bar
  useEffect(() => {
    if (visualSettings.autoScale) {
      setPriceScaleZoom(1);
      setPriceScaleOffset(0);
      setManualPriceRange(null);
      manualPriceRangeRef.current = null;
    }
  }, [visualSettings.autoScale]);

  const [pendingPoints, setPendingPoints] = useState<PendingPoint[]>([]);
  const [brushPoints, setBrushPoints] = useState<PendingPoint[] | null>(null);
  const [textDraft, setTextDraft] = useState<{
    tool: Exclude<DrawingTool, 'cursor'>;
    index: number;
    price: number;
    x: number;
    y: number;
    value: string;
  } | null>(null);

  const resolvedMagnet = normalizeMagnetMode(magnetMode);
  const candlesRef = useRef(candles);
  candlesRef.current = candles;
  const lastHandledNavSeqRef = useRef<number>(0);
  const shiftKeyRef = useRef<boolean>(false);
  const [shiftActive, setShiftActive] = useState(false);
  const [zoomBox, setZoomBox] = useState<{ startX: number; currentX: number } | null>(null);
  const [inlineLabelEdit, setInlineLabelEdit] = useState<{
    drawingId: string;
    x: number;
    y: number;
    value: string;
    fontSize: number;
    fontFamily: string;
    color: string;
    align: 'left' | 'center' | 'right';
  } | null>(null);
  const [hoveringLabelHit, setHoveringLabelHit] = useState(false);
  const [hoveredNewsMarkerId, setHoveredNewsMarkerId] = useState<string | null>(null);
  const [pinnedNewsMarkerId, setPinnedNewsMarkerId] = useState<string | null>(null);
  const [newsSlideIdx, setNewsSlideIdx] = useState(0);
  const selectedLabelHitRef = useRef<{
    drawingId: string;
    cx: number;
    cy: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);

  // Anchor, Rectangle Handle, Position Handle, or Body Dragging state
  const [dragState, setDragState] = useState<
    | {
        mode: 'anchor';
        drawingId: string;
        pointIndex: number;
      }
    | {
        mode: 'rect_handle';
        drawingId: string;
        handle: RectangleHandleKind;
        origP0: PendingPoint;
        origP1: PendingPoint;
      }
    | {
        mode: 'position_handle';
        drawingId: string;
        handle: PositionHandleKind;
        origPos: PositionDrawingData;
        startPt: PendingPoint;
      }
    | {
        mode: 'body';
        drawingId: string;
        startPt: PendingPoint;
        origPoints: PendingPoint[];
        origPos?: PositionDrawingData;
      }
    | null
  >(null);

  // Track Shift key globally so angle snapping (0° / 45° / 90°) previews live
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && !shiftKeyRef.current) {
        shiftKeyRef.current = true;
        setShiftActive(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && shiftKeyRef.current) {
        shiftKeyRef.current = false;
        setShiftActive(false);
      }
    };
    const onBlur = () => {
      if (shiftKeyRef.current) {
        shiftKeyRef.current = false;
        setShiftActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const latestCandleTimeSec = candles.length > 0 ? candles[candles.length - 1].time : undefined;

  const [countdownLabel, setCountdownLabel] = useState<string | null>(() =>
    computeCandleCountdownState(timeframe, instrument.status, latestCandleTimeSec).label
  );

  // Tick every second ONLY while the market is open and an active candle is forming.
  // When the market is closed or latest candle is stale, stop and hide the countdown.
  useEffect(() => {
    const initial = computeCandleCountdownState(timeframe, instrument.status, latestCandleTimeSec);
    setCountdownLabel(initial.label);
    if (!initial.active) {
      return;
    }
    const timer = window.setInterval(() => {
      const next = computeCandleCountdownState(timeframe, instrument.status, latestCandleTimeSec);
      setCountdownLabel(next.label);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [timeframe, instrument.status, latestCandleTimeSec]);

  // Reset pending drawing when tool or symbol changes
  useEffect(() => {
    setPendingPoints([]);
    setBrushPoints(null);
    setTextDraft(null);
    setInlineLabelEdit(null);
    setZoomBox(null);
    setHoveredNewsMarkerId(null);
    setPinnedNewsMarkerId(null);
    setNewsSlideIdx(0);
    setContextMenu(null);
    setDraggingAlert(null);
  }, [activeTool, instrument.symbol]);

  useEffect(() => {
    setInlineLabelEdit((prev) => (prev && prev.drawingId !== selectedDrawingId ? null : prev));
  }, [selectedDrawingId]);

  const prevCandleMetaRef = useRef<{
    symbol: string;
    timeframe: Timeframe;
    len: number;
    lastTime: number | null;
    replayMode: 'off' | 'selecting' | 'active';
  }>({
    symbol: instrument.symbol,
    timeframe,
    len: 0,
    lastTime: null,
    replayMode: 'off',
  });

  useEffect(() => {
    stopInertia();
    setHoverPos(null);
    setRightOffset(-defaultRightWhitespace);
    setVisibleCount(DEFAULT_VISIBLE_CANDLES);
    setPriceScaleZoom(1);
    setPriceScaleOffset(0);
    setManualPriceRange(null);
    manualPriceRangeRef.current = null;
    onAutoScaleChange?.(true);
    prevCandleMetaRef.current = {
      symbol: instrument.symbol,
      timeframe,
      len: 0,
      lastTime: null,
      replayMode,
    };
  }, [instrument.symbol, timeframe]);

  // Keep user's panned view undisturbed when a new live bar appends at the right edge;
  // auto-follow only when the view is already at/near the latest candle.
  // In active replay mode, auto-scroll to keep the newest replay bar visible on entry and every step.
  useEffect(() => {
    const prev = prevCandleMetaRef.current;
    const lastTime = candles.length > 0 ? candles[candles.length - 1].time : null;
    if (replayMode === 'active') {
      if (prev.replayMode !== 'active' || prev.len !== candles.length || prev.lastTime !== lastTime) {
        stopInertia();
        setRightOffset(-defaultRightWhitespace);
      }
    } else if (
      prev.symbol === instrument.symbol &&
      prev.timeframe === timeframe &&
      prev.len > 0 &&
      candles.length > prev.len &&
      prev.lastTime !== null &&
      lastTime !== null &&
      lastTime > prev.lastTime
    ) {
      const appended = candles.length - prev.len;
      if (rightOffsetRef.current > 1) {
        setRightOffset((cur) => cur + appended);
      }
    }
    prevCandleMetaRef.current = {
      symbol: instrument.symbol,
      timeframe,
      len: candles.length,
      lastTime,
      replayMode,
    };
  }, [candles, instrument.symbol, timeframe, replayMode, defaultRightWhitespace]);

  // Handle Chart Navigation Commands (deduplicated strictly by navCommand.seq so
  // clicking '+' or '-' executes exactly ONE smooth proportional step instead of
  // cascading on every visibleCount or live-candle re-render!)
  useEffect(() => {
    if (!navCommand || navCommand.seq === lastHandledNavSeqRef.current) return;
    lastHandledNavSeqRef.current = navCommand.seq;
    stopInertia();
    const curCandles = candlesRef.current;
    const curVis = visibleCountRef.current;
    const maxVis = Math.max(500, curCandles.length + defaultRightWhitespace);

    if (navCommand.type === 'zoom_in') {
      const nextVis = computeProportionalZoomVisibleBars(curVis, 'in', maxVis);
      setVisibleCount(nextVis);
      setRightOffset((prevOff) =>
        clampRightOffset(prevOff, curCandles.length, nextVis, defaultRightWhitespace)
      );
    } else if (navCommand.type === 'zoom_out') {
      const nextVis = computeProportionalZoomVisibleBars(curVis, 'out', maxVis);
      setVisibleCount(nextVis);
      setRightOffset((prevOff) =>
        clampRightOffset(prevOff, curCandles.length, nextVis, defaultRightWhitespace)
      );
    } else if (navCommand.type === 'scroll_left') {
      setRightOffset((prev) =>
        clampRightOffset(
          prev + Math.max(6, curVis * 0.18),
          curCandles.length,
          curVis,
          defaultRightWhitespace
        )
      );
    } else if (navCommand.type === 'scroll_right') {
      setRightOffset((prev) =>
        clampRightOffset(
          prev - Math.max(6, curVis * 0.18),
          curCandles.length,
          curVis,
          defaultRightWhitespace
        )
      );
    } else if (navCommand.type === 'reset') {
      setRightOffset(-defaultRightWhitespace);
      setVisibleCount(DEFAULT_VISIBLE_CANDLES);
      setPriceScaleZoom(1);
      setPriceScaleOffset(0);
      setManualPriceRange(null);
      manualPriceRangeRef.current = null;
      onAutoScaleChange?.(true);
    } else if (navCommand.type === 'fit') {
      const ws = Math.min(defaultRightWhitespace, 8);
      setRightOffset(-ws);
      setVisibleCount(Math.max(20, curCandles.length + ws));
      setPriceScaleZoom(1);
      setPriceScaleOffset(0);
      setManualPriceRange(null);
      manualPriceRangeRef.current = null;
      onAutoScaleChange?.(true);
    } else if (navCommand.type === 'locate' && navCommand.targetIndex !== undefined) {
      const target = navCommand.targetIndex;
      const desiredEnd = target + curVis / 2;
      setRightOffset(
        clampRightOffset(curCandles.length - desiredEnd, curCandles.length, curVis, defaultRightWhitespace)
      );
    } else if (navCommand.type === 'set_range') {
      if (curCandles.length === 0) return;
      const ws = Math.min(defaultRightWhitespace, 8);
      if (navCommand.fromTime == null) {
        setRightOffset(-ws);
        setVisibleCount(Math.max(20, curCandles.length + ws));
      } else {
        let startIdx = curCandles.findIndex((c) => c.time >= navCommand.fromTime!);
        if (startIdx === -1) startIdx = Math.max(0, curCandles.length - 40);
        const span = Math.max(20, curCandles.length - startIdx + ws);
        setRightOffset(-ws);
        setVisibleCount(Math.min(Math.max(curCandles.length + ws, 20), span));
      }
      setPriceScaleZoom(1);
      setPriceScaleOffset(0);
      setManualPriceRange(null);
      manualPriceRangeRef.current = null;
      onAutoScaleChange?.(true);
    } else if (navCommand.type === 'locate_time' && navCommand.targetTime !== undefined) {
      if (curCandles.length === 0) return;
      let bestIdx = 0;
      let bestDiff = Math.abs(curCandles[0].time - navCommand.targetTime);
      for (let i = 1; i < curCandles.length; i++) {
        const diff = Math.abs(curCandles[i].time - navCommand.targetTime);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      const desiredEnd = bestIdx + curVis / 2;
      setRightOffset(
        clampRightOffset(curCandles.length - desiredEnd, curCandles.length, curVis, defaultRightWhitespace)
      );
    } else if (navCommand.type === 'restore_range') {
      const nextCount =
        typeof navCommand.visibleCount === 'number' && Number.isFinite(navCommand.visibleCount)
          ? Math.max(
              12,
              Math.min(Math.max(curCandles.length + defaultRightWhitespace, 600), Math.round(navCommand.visibleCount))
            )
          : curVis;
      setVisibleCount(nextCount);
      if (typeof navCommand.rightOffset === 'number' && Number.isFinite(navCommand.rightOffset)) {
        setRightOffset(
          clampRightOffset(navCommand.rightOffset, curCandles.length, nextCount, defaultRightWhitespace)
        );
      } else if (typeof navCommand.fromTime === 'number' && curCandles.length > 0) {
        const startIdx = curCandles.findIndex((c) => c.time >= navCommand.fromTime!);
        if (startIdx >= 0) {
          const desiredEnd = startIdx + nextCount;
          setRightOffset(
            clampRightOffset(curCandles.length - desiredEnd, curCandles.length, nextCount, defaultRightWhitespace)
          );
        }
      }
    }
  }, [navCommand, defaultRightWhitespace]);

  // Keep visibleRangeRef up to date without causing extra parent re-renders
  const viewportSettledTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!visibleRangeRef) return;
    const total = candles.length;
    const endIdx = Math.max(0, Math.min(total - 1, Math.round(total - rightOffset) - 1));
    const startIdx = Math.max(0, Math.min(endIdx, Math.round(total - rightOffset - visibleCount)));
    visibleRangeRef.current = {
      fromTime: candles[startIdx]?.time,
      toTime: candles[endIdx]?.time,
      visibleCount: Math.round(visibleCount),
      rightOffset: Number(rightOffset.toFixed(2)),
    };
    if (onViewportSettled) {
      if (viewportSettledTimerRef.current !== null) {
        window.clearTimeout(viewportSettledTimerRef.current);
      }
      viewportSettledTimerRef.current = window.setTimeout(() => {
        viewportSettledTimerRef.current = null;
        onViewportSettled();
      }, 450);
    }
    return () => {
      if (viewportSettledTimerRef.current !== null) {
        window.clearTimeout(viewportSettledTimerRef.current);
        viewportSettledTimerRef.current = null;
      }
    };
  }, [candles, visibleCount, rightOffset, visibleRangeRef, onViewportSettled]);

  // Provide PNG export helper at device pixel ratio including drawings, legend, symbol/time & Kestrel watermark
  useEffect(() => {
    if (!exportImageRef) return;
    exportImageRef.current = () => {
      const src = canvasRef.current;
      if (!src) return null;
      const out = document.createElement('canvas');
      out.width = src.width;
      out.height = src.height;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0);
      const dpr = window.devicePixelRatio || 1;
      ctx.save();
      ctx.scale(dpr, dpr);

      const isLight = effectiveChartTheme === 'light';
      const lastBar = candles[candles.length - 1];
      const decimals = instrument.decimals ?? 2;
      const nowLabel = new Intl.DateTimeFormat('en-US', {
        timeZone: effectiveTimeZone,
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date());

      // Top-left legend pill (symbol, exchange, timeframe, OHLC, timestamp)
      const headerLine = `${instrument.symbol} · ${instrument.name} · ${timeframe} · ${instrument.exchange} · ${nowLabel} (${effectiveTimeZone})`;
      const ohlcLine = lastBar
        ? `O ${formatPrice(lastBar.open, decimals)}   H ${formatPrice(lastBar.high, decimals)}   L ${formatPrice(lastBar.low, decimals)}   C ${formatPrice(lastBar.close, decimals)}`
        : `Last ${formatPrice(instrument.price, decimals)}`;

      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      const w1 = ctx.measureText(headerLine).width;
      ctx.font = '500 11px "JetBrains Mono", monospace';
      const w2 = ctx.measureText(ohlcLine).width;
      const boxW = Math.min(size.width - 96, Math.max(w1, w2) + 20);

      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.9)' : 'rgba(19,23,34,0.88)';
      ctx.fillRect(10, 8, boxW, 38);
      ctx.strokeStyle = isLight ? 'rgba(148,163,184,0.45)' : 'rgba(54,60,78,0.75)';
      ctx.lineWidth = 1;
      ctx.strokeRect(10.5, 8.5, boxW - 1, 37);

      ctx.fillStyle = isLight ? '#131722' : '#E5E7EB';
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(headerLine, 18, 13, boxW - 16);

      ctx.fillStyle = lastBar && lastBar.close >= lastBar.open ? '#089981' : '#F23645';
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillText(ohlcLine, 18, 29, boxW - 16);

      // Subtle Kestrel watermark (bottom-left above time axis)
      const wm = `Kestrel · ${instrument.symbol} · ${timeframe}`;
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(wm).width;
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.86)' : 'rgba(19,23,34,0.84)';
      ctx.fillRect(10, size.height - 50, tw + 16, 20);
      ctx.fillStyle = isLight ? '#131722' : '#D1D4DC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(wm, 18, size.height - 40);
      ctx.restore();
      return out.toDataURL('image/png');
    };
    return () => {
      exportImageRef.current = null;
    };
  }, [
    exportImageRef,
    instrument.symbol,
    instrument.name,
    instrument.exchange,
    instrument.price,
    instrument.decimals,
    timeframe,
    candles,
    effectiveChartTheme,
    effectiveTimeZone,
    size.width,
    size.height,
  ]);

  // Enter finishes multi-point poly drawing; Escape cancels; ArrowLeft/ArrowRight pan chart
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        if (replayMode === 'active') return;
        e.preventDefault();
        stopInertia();
        const step = Math.max(3, visibleCountRef.current * 0.12);
        setRightOffset((prev) =>
          clampRightOffset(prev + step, candles.length, visibleCountRef.current, defaultRightWhitespace)
        );
      } else if (e.key === 'ArrowRight') {
        if (replayMode === 'active') return;
        e.preventDefault();
        stopInertia();
        const step = Math.max(3, visibleCountRef.current * 0.12);
        setRightOffset((prev) =>
          clampRightOffset(prev - step, candles.length, visibleCountRef.current, defaultRightWhitespace)
        );
      } else if (e.key === 'Escape') {
        if (pendingPoints.length > 0 || brushPoints || textDraft) {
          setPendingPoints([]);
          setBrushPoints(null);
          setTextDraft(null);
        } else {
          onSelectDrawing(null);
          onCancelTool();
        }
      } else if (
        e.key === 'Enter' &&
        (activeTool === 'path' || activeTool === 'polyline') &&
        pendingPoints.length >= 2
      ) {
        const def = getDrawingToolDef(activeTool);
        onAddDrawing({
          symbol: instrument.symbol,
          tool: activeTool,
          category: def?.category ?? 'shapes',
          points: pendingPoints,
          color: def?.defaultColor ?? '#2962FF',
          lineWidth: 2,
          lineStyle: 'solid',
          opacity: 1,
          visible: true,
          locked: false,
        });
        setPendingPoints([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    pendingPoints,
    brushPoints,
    textDraft,
    activeTool,
    instrument.symbol,
    candles.length,
    defaultRightWhitespace,
    replayMode,
    onAddDrawing,
    onSelectDrawing,
    onCancelTool,
  ]);

  // ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = Math.max(260, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // B6 + Phase 5: Incremental indicator & Heikin-Ashi cache (O(1) on last-bar live ticks)
  // + Vite-bundled Web Worker off-critical-path recompute for large (>1000 bar) prepended series
  const indicatorEngineRef = useRef<IncrementalIndicatorEngine | null>(null);
  if (!indicatorEngineRef.current) {
    indicatorEngineRef.current = new IncrementalIndicatorEngine();
  }
  const indicatorWorkerClientRef = useRef<IndicatorComputeClient | null>(null);
  if (!indicatorWorkerClientRef.current) {
    indicatorWorkerClientRef.current = createIndicatorComputeClient();
  }
  useEffect(() => {
    return () => {
      indicatorWorkerClientRef.current?.dispose();
    };
  }, []);

  const [asyncIndicators, setAsyncIndicators] = useState<{
    candles: Candle[];
    chartStyle: ChartStyle;
    indicators: IndicatorConfig[];
    displayCandles: Candle[];
    indicatorSeries: IndicatorSeriesBundle;
  } | null>(null);

  const shouldOffloadIndicators =
    candles.length > 1000 &&
    indicatorWorkerClientRef.current.shouldUseWorker(candles.length) &&
    !(
      asyncIndicators &&
      asyncIndicators.candles === candles &&
      asyncIndicators.chartStyle === chartStyle &&
      asyncIndicators.indicators === indicators
    );

  useEffect(() => {
    if (!shouldOffloadIndicators) return;
    let cancelled = false;
    const client = indicatorWorkerClientRef.current!;
    void client.computeAsync(candles, chartStyle, indicators).then((out) => {
      if (cancelled) return;
      if (out.snapshot) {
        indicatorEngineRef.current?.adoptSnapshot(out.snapshot);
      }
      setAsyncIndicators({
        candles,
        chartStyle,
        indicators,
        displayCandles: out.displayCandles,
        indicatorSeries: out.indicatorSeries,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [shouldOffloadIndicators, candles, chartStyle, indicators]);

  const imperativeDrawRef = useRef<((frameCandles?: Candle[]) => void) | null>(null);
  const ohlcOpenRef = useRef<HTMLSpanElement | null>(null);
  const ohlcHighRef = useRef<HTMLSpanElement | null>(null);
  const ohlcLowRef = useRef<HTMLSpanElement | null>(null);
  const ohlcCloseRef = useRef<HTMLSpanElement | null>(null);
  const ohlcDeltaRef = useRef<HTMLSpanElement | null>(null);
  const ohlcVolRef = useRef<HTMLSpanElement | null>(null);
  const ohlcDayChangeRef = useRef<HTMLSpanElement | null>(null);
  const sellPriceRef = useRef<HTMLSpanElement | null>(null);
  const buyPriceRef = useRef<HTMLSpanElement | null>(null);
  const spreadBadgeRef = useRef<HTMLSpanElement | null>(null);

  const { displayCandles, indicatorSeries } = useMemo(() => {
    if (
      asyncIndicators &&
      asyncIndicators.candles === candles &&
      asyncIndicators.chartStyle === chartStyle &&
      asyncIndicators.indicators === indicators
    ) {
      return {
        displayCandles: asyncIndicators.displayCandles,
        indicatorSeries: asyncIndicators.indicatorSeries,
      };
    }
    if (shouldOffloadIndicators) {
      // Keep rendering immediately on the critical path while the Web Worker computes off-thread;
      // pad any previous aligned series so overlays don't flicker during the ~2ms worker roundtrip.
      const prev = asyncIndicators;
      const padLen =
        prev &&
        prev.chartStyle === chartStyle &&
        prev.indicators === indicators &&
        candles.length > prev.displayCandles.length
          ? candles.length - prev.displayCandles.length
          : 0;
      const padArr = (arr: (number | null)[] | null | undefined): (number | null)[] | null => {
        if (!arr || padLen <= 0) return null;
        return [...new Array<null>(padLen).fill(null), ...arr];
      };
      return {
        displayCandles: candles,
        indicatorSeries: {
          ema20: padArr(prev?.indicatorSeries.ema20),
          ema50: padArr(prev?.indicatorSeries.ema50),
          sma200: padArr(prev?.indicatorSeries.sma200),
          bb:
            prev?.indicatorSeries.bb && padLen > 0
              ? {
                  upper: padArr(prev.indicatorSeries.bb.upper) ?? [],
                  middle: padArr(prev.indicatorSeries.bb.middle) ?? [],
                  lower: padArr(prev.indicatorSeries.bb.lower) ?? [],
                }
              : null,
          rsi: padArr(prev?.indicatorSeries.rsi),
          macd:
            prev?.indicatorSeries.macd && padLen > 0
              ? {
                  macd: padArr(prev.indicatorSeries.macd.macd) ?? [],
                  signal: padArr(prev.indicatorSeries.macd.signal) ?? [],
                  histogram: padArr(prev.indicatorSeries.macd.histogram) ?? [],
                }
              : null,
          volumeEnabled: indicators.some((ind) => ind.id === 'volume' && ind.enabled),
        },
      };
    }
    return indicatorEngineRef.current!.compute(candles, chartStyle, indicators);
  }, [candles, chartStyle, indicators, asyncIndicators, shouldOffloadIndicators]);

  // Continuous Viewport Window (supports right whitespace past latest candle and smooth sub-bar panning)
  const totalBars = displayCandles.length;
  const viewEnd = totalBars - rightOffset;
  const viewStart = viewEnd - visibleCount;
  const startIndex = Math.max(0, Math.floor(viewStart));
  const endIndex = Math.min(totalBars, Math.ceil(viewEnd));
  const actualCount = Math.max(1, visibleCount);

  // Lazy history: prefetch next page when viewport is within ~150 bars of the left edge
  useEffect(() => {
    const prefetchLeadBars = Math.max(120, Math.round(visibleCount * 1.2));
    if (
      totalBars > 0 &&
      viewStart <= prefetchLeadBars &&
      !loadingOlderHistory &&
      hasMoreHistory &&
      onRequestOlderHistory
    ) {
      onRequestOlderHistory();
    }
  }, [totalBars, viewStart, visibleCount, loadingOlderHistory, hasMoreHistory, onRequestOlderHistory]);

  const hasRsi = Boolean(indicatorSeries.rsi);
  const hasMacd = Boolean(indicatorSeries.macd);
  const subPaneCount = (hasRsi ? 1 : 0) + (hasMacd ? 1 : 0);

  const priceAxisWidth = 76;
  const timeAxisHeight = 26;
  const topPad = 14;
  const plotWidth = Math.max(100, size.width - priceAxisWidth);
  const availableHeight = Math.max(120, size.height - timeAxisHeight - topPad);
  const subPaneHeight = subPaneCount > 0 ? Math.min(80, Math.floor(availableHeight * 0.19)) : 0;
  const mainPaneHeight = availableHeight - subPaneCount * (subPaneHeight + 6);

  const { minPrice, maxPrice } = useMemo(() => {
    if (manualPriceRange && manualPriceRange.max > manualPriceRange.min) {
      return { minPrice: manualPriceRange.min, maxPrice: manualPriceRange.max };
    }
    const scale = computeVisiblePriceScale({
      candles: displayCandles,
      viewStart,
      viewEnd,
      fallbackPrice: instrument.price,
      decimals: instrument.decimals,
      logScale: visualSettings.logScale,
      priceScaleZoom,
      priceScaleOffset,
    });
    return { minPrice: scale.minPrice, maxPrice: scale.maxPrice };
  }, [
    manualPriceRange,
    displayCandles,
    viewStart,
    viewEnd,
    instrument.price,
    instrument.decimals,
    priceScaleZoom,
    priceScaleOffset,
    visualSettings.logScale,
    size.width,
    size.height,
  ]);

  const indexToX = (idx: number) => {
    const slotW = plotWidth / actualCount;
    return (idx - viewStart + 0.5) * slotW;
  };

  // Low-frequency clock (15s) so upcoming economic events disappear automatically
  // as soon as live time/price passes their vertical line (zero per-tick React commits).
  const [eventClockSec, setEventClockSec] = useState<number>(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => {
      setEventClockSec(Math.floor(Date.now() / 1000));
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Timeline Current-Price Thunder (⚡) + Upcoming Economic Events with vertical dashed lines
  const timelineNewsMarkers = useMemo(
    () =>
      buildChartEventMarkers({
        items: symbolNews,
        candles: displayCandles,
        timeframe,
        instrumentSymbol: instrument.symbol,
        plotWidth,
        actualCount,
        viewStart,
        startIndex,
        endIndex,
        showEconomic: visualSettings.eventsEconomicVisible !== false,
        economicOnlyFuture: visualSettings.eventsEconomicOnlyFuture !== false,
        showNews: visualSettings.eventsLatestNews !== false,
        nowSec: eventClockSec,
      }),
    [
      symbolNews,
      displayCandles,
      timeframe,
      instrument.symbol,
      plotWidth,
      actualCount,
      viewStart,
      startIndex,
      endIndex,
      visualSettings.eventsEconomicVisible,
      visualSettings.eventsEconomicOnlyFuture,
      visualSettings.eventsLatestNews,
      eventClockSec,
    ]
  );

  const activeTimelineNewsId = pinnedNewsMarkerId ?? hoveredNewsMarkerId;
  const activeTimelineNewsMarker = useMemo(
    () => timelineNewsMarkers.find((m) => m.id === activeTimelineNewsId) ?? null,
    [timelineNewsMarkers, activeTimelineNewsId]
  );

  const [openPineMenuId, setOpenPineMenuId] = useState<string | null>(null);
  const [aboutPineScriptId, setAboutPineScriptId] = useState<string | null>(null);

  useEffect(() => {
    if (!openPineMenuId) return;
    const onDown = () => setOpenPineMenuId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPineMenuId(null);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openPineMenuId]);

  // Evaluate active Pine Scripts off the live-tick hot path (memoized on scripts/candles/timezone)
  const evaluatedPineScripts = useMemo<
    Array<{ script: ActivePineScript; result: PineEvaluationResult }>
  >(() => {
    if (!pineScripts || pineScripts.length === 0) return [];
    return pineScripts.map((script) => ({
      script,
      result: evaluatePineScript(
        script.code,
        displayCandles,
        effectiveTimeZone,
        script.inputOverrides
      ),
    }));
  }, [pineScripts, displayCandles, effectiveTimeZone]);

  const xToUnclampedIndex = (x: number) => {
    const slotW = plotWidth / actualCount;
    return Math.round(x / slotW + viewStart - 0.5);
  };

  const xToIndex = (x: number) => {
    const slotW = plotWidth / actualCount;
    const raw = Math.floor(x / slotW + viewStart);
    return Math.max(0, Math.min(totalBars - 1, raw));
  };

  const pointToIndex = (pt: { index: number; price: number; time?: number }) =>
    resolvePointFractionalIndex(pt, displayCandles, timeframe);

  const pointToX = (pt: { index: number; price: number; time?: number }) =>
    indexToX(pointToIndex(pt));

  const priceToY = (price: number) => {
    if (visualSettings.logScale && minPrice > 0 && price > 0) {
      const logMin = Math.log(minPrice);
      const logMax = Math.log(maxPrice);
      const ratio = (Math.log(price) - logMin) / (logMax - logMin || 1);
      return topPad + mainPaneHeight - ratio * mainPaneHeight;
    }
    const ratio = (price - minPrice) / (maxPrice - minPrice || 1);
    return topPad + mainPaneHeight - ratio * mainPaneHeight;
  };

  const yToPrice = (y: number) =>
    computePriceFromCanvasY(
      y,
      topPad,
      mainPaneHeight,
      minPrice,
      maxPrice,
      visualSettings.logScale
    );

  const getChartPoint = (x: number, y: number, allowFuture = true): PendingPoint => {
    const idx = allowFuture ? xToUnclampedIndex(x) : xToIndex(x);
    const rawPrice = yToPrice(y);
    const candle = idx >= 0 && idx < displayCandles.length ? displayCandles[idx] : undefined;
    const snapped = snapPriceWithMagnet(
      resolvedMagnet,
      y,
      rawPrice,
      candle,
      priceToY,
      28
    );
    return {
      index: idx,
      price: snapped.price,
      time: indexToTimeSec(idx, displayCandles, timeframe),
    };
  };

  const SHIFT_ANGLE_TOOLS = new Set<DrawingTool>([
    'trendline',
    'ray',
    'extended_line',
    'info_line',
    'trend_angle',
  ]);

  const applyShiftConstraintIfNeeded = (
    tool: DrawingTool,
    fixedAnchor: PendingPoint | undefined,
    targetX: number,
    targetY: number,
    isShift: boolean
  ): PendingPoint => {
    if (!isShift || !fixedAnchor || !SHIFT_ANGLE_TOOLS.has(tool)) {
      return getChartPoint(targetX, targetY);
    }
    const fx = pointToX(fixedAnchor);
    const fy = priceToY(fixedAnchor.price);
    const snappedPx = snapEndpointAngleWithShift(fx, fy, targetX, targetY);
    const snappedIdx = xToUnclampedIndex(snappedPx.x);
    return {
      index: snappedIdx,
      price: Math.max(0.0001, yToPrice(snappedPx.y)),
      time: indexToTimeSec(snappedIdx, displayCandles, timeframe),
    };
  };

  const INLINE_TEXT_EDITABLE_TOOLS = new Set<Exclude<DrawingTool, 'cursor'>>([
    'trendline',
    'ray',
    'extended_line',
    'info_line',
    'trend_angle',
    'horizontal',
    'horizontal_ray',
    'rectangle',
    'rotated_rectangle',
    'parallel_channel',
    'flat_top_bottom',
    'disjoint_channel',
    'text',
    'note',
    'comment',
    'signpost',
    'callout',
    'price_note',
    'image',
  ]);

  const openInlineLabelEditor = (d: ChartDrawing, overridePos?: { x: number; y: number }) => {
    if (readOnly || d.locked || !INLINE_TEXT_EDITABLE_TOOLS.has(d.tool) || d.points.length === 0) {
      return;
    }
    let cx = overridePos?.x;
    let cy = overridePos?.y;
    if (cx === undefined || cy === undefined) {
      const p0 = d.points[0];
      const p1 = d.points[1];
      const p2 = d.points[2];
      const x0 = pointToX(p0);
      const y0 = priceToY(p0.price);
      if (d.tool === 'horizontal') {
        cx = plotWidth / 2;
        cy = y0 - 16;
      } else if (d.tool === 'horizontal_ray') {
        const startVis = Math.max(0, Math.min(plotWidth, x0));
        cx = (startVis + plotWidth) / 2;
        cy = y0 - 16;
      } else if (d.tool === 'rectangle' && p1) {
        cx = (x0 + pointToX(p1)) / 2;
        cy = (y0 + priceToY(p1.price)) / 2;
      } else if (
        (d.tool === 'parallel_channel' ||
          d.tool === 'flat_top_bottom' ||
          d.tool === 'disjoint_channel' ||
          d.tool === 'rotated_rectangle') &&
        p1
      ) {
        const x1 = pointToX(p1);
        const y1 = priceToY(p1.price);
        const y2 = p2 ? priceToY(p2.price) : y0 - 44;
        cx = (x0 + x1) / 2;
        cy = ((y0 + y1) / 2 + (y2 + (y1 - y0) / 2)) / 2;
      } else if (p1) {
        cx = (x0 + pointToX(p1)) / 2;
        cy = (y0 + priceToY(p1.price)) / 2 - 16;
      } else {
        cx = x0;
        cy = y0;
      }
    }
    const clampedX = Math.max(88, Math.min(plotWidth - 88, cx));
    const clampedY = Math.max(topPad + 18, Math.min(topPad + mainPaneHeight - 18, cy));
    setInlineLabelEdit({
      drawingId: d.id,
      x: clampedX,
      y: clampedY,
      value: getDrawingLabelText(d),
      fontSize: d.fontSize || 12,
      fontFamily: d.fontFamily || 'Inter',
      color: d.textColor || d.color || (effectiveChartTheme === 'dark' ? '#E5E7EB' : '#131722'),
      align: d.textAlign || 'center',
    });
  };

  // Trigger inline text editor on canvas when user clicks the 'T' button in the floating toolbar
  const lastInlineSeqRef = useRef<number>(inlineTextEditSeq);
  useEffect(() => {
    if (inlineTextEditSeq > 0 && inlineTextEditSeq !== lastInlineSeqRef.current) {
      lastInlineSeqRef.current = inlineTextEditSeq;
      if (selectedDrawingId) {
        const sel = drawings.find((d) => d.id === selectedDrawingId);
        if (sel) {
          const hit = selectedLabelHitRef.current;
          openInlineLabelEditor(
            sel,
            hit && hit.drawingId === sel.id ? { x: hit.cx, y: hit.cy } : undefined
          );
        }
      }
    }
  }, [inlineTextEditSeq, selectedDrawingId, drawings]);

  // Hover bar index is resolved imperatively inside renderCanvasFrame (zero React commits on mousemove)
  const hoveredBarIndex: number | null = null;

  const resolvePositionData = (d: Pick<ChartDrawing, 'tool' | 'points' | 'positionData'>): PositionDrawingData | null => {
    if (d.tool !== 'long_position' && d.tool !== 'short_position') return null;
    if (d.positionData) {
      return resolvePositionForCandles(d.positionData, d.points, displayCandles, timeframe);
    }
    const p0 = d.points[0];
    const p1 = d.points[1];
    if (!p0) return null;
    const isLong = d.tool === 'long_position';
    const meta = getInstrumentTickMeta(instrument);
    const span = Math.max(meta.pipSize * 10, (maxPrice - minPrice) * 0.12);
    const tp = p1
      ? isLong
        ? Math.max(p1.price, p0.price + span * 0.5)
        : Math.min(p1.price, p0.price - span * 0.5)
      : isLong
      ? p0.price + span
      : Math.max(0.0001, p0.price - span);
    const sl = isLong
      ? Math.max(0.0001, p0.price - Math.abs(tp - p0.price) * 0.5)
      : p0.price + Math.abs(p0.price - tp) * 0.5;
    const p0Idx = pointToIndex(p0);
    const p1Idx = p1 ? pointToIndex(p1) : p0Idx + 14;
    const sIdx = p1 ? Math.min(p0Idx, p1Idx) : p0Idx;
    const eIdx = p1 ? Math.max(sIdx + 10, Math.max(p0Idx, p1Idx)) : sIdx + 14;
    const startTime =
      p0.time && p1?.time
        ? Math.min(p0.time, p1.time)
        : p0.time ?? indexToTimeSec(sIdx, displayCandles, timeframe);
    const endTime =
      p0.time && p1?.time && Math.max(p0.time, p1.time) > startTime
        ? Math.max(p0.time, p1.time)
        : indexToTimeSec(eIdx, displayCandles, timeframe);
    return resolvePositionForCandles(
      {
        entryPrice: p0.price,
        takeProfit: tp,
        stopLoss: sl,
        startTime,
        endTime,
        startIndex: sIdx,
        endIndex: eIdx,
        positionSize: meta.defaultPositionSize,
        profitColor: '#089981',
        lossColor: '#F23645',
        entryColor: '#2962FF',
      },
      d.points,
      displayCandles,
      timeframe
    );
  };

  const getPositionHandles = (d: ChartDrawing): HoveredHandleInfo[] => {
    const pos = resolvePositionData(d);
    if (!pos) return [];
    const leftX = indexToX(pos.startIndex);
    const rightX = Math.max(leftX + 20, indexToX(pos.endIndex));
    const midX = (leftX + rightX) / 2;
    const entryY = priceToY(pos.entryPrice);
    const tpY = priceToY(pos.takeProfit);
    const slY = priceToY(pos.stopLoss);

    return [
      { drawingId: d.id, handle: 'tp', x: leftX, y: tpY, label: 'Take Profit', cursor: 'ns-resize' },
      { drawingId: d.id, handle: 'sl', x: leftX, y: slY, label: 'Stop Loss', cursor: 'ns-resize' },
      { drawingId: d.id, handle: 'entry', x: midX, y: entryY, label: 'Entry Price', cursor: 'ns-resize' },
      { drawingId: d.id, handle: 'left_time', x: leftX, y: entryY, label: 'Start Time', cursor: 'ew-resize' },
      { drawingId: d.id, handle: 'right_time', x: rightX, y: entryY, label: 'End Time', cursor: 'ew-resize' },
    ];
  };

  const getRectHandlesForDrawing = (d: ChartDrawing): HoveredHandleInfo[] => {
    if (d.tool !== 'rectangle' || d.points.length < 2) return [];
    const x0 = pointToX(d.points[0]);
    const y0 = priceToY(d.points[0].price);
    const x1 = pointToX(d.points[1]);
    const y1 = priceToY(d.points[1].price);
    return getRectangleHandles(x0, y0, x1, y1).map((h) => ({
      drawingId: d.id,
      handle: h.handle,
      x: h.x,
      y: h.y,
      label: h.label,
      cursor: h.cursor,
    }));
  };

  // Report selection bounds so Contextual Toolbar sits close to the selected object without covering it
  useEffect(() => {
    if (!onSelectionBoundsChange) return;
    if (!selectedDrawingId || hideAllDrawings) {
      onSelectionBoundsChange(null);
      return;
    }
    const sel = drawings.find((d) => d.id === selectedDrawingId);
    if (!sel || !isDrawingVisibleOnTimeframe(sel, timeframe) || sel.points.length === 0) {
      onSelectionBoundsChange(null);
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    if (sel.tool === 'long_position' || sel.tool === 'short_position') {
      const pos = resolvePositionData(sel);
      if (pos) {
        const lx = indexToX(pos.startIndex);
        const rx = Math.max(lx + 20, indexToX(pos.endIndex));
        const ty = priceToY(pos.takeProfit);
        const sy = priceToY(pos.stopLoss);
        const ey = priceToY(pos.entryPrice);
        minX = Math.min(lx, rx);
        maxX = Math.max(lx, rx);
        minY = Math.min(ty, sy, ey);
        maxY = Math.max(ty, sy, ey);
      }
    } else if (sel.tool === 'horizontal' || sel.tool === 'horizontal_ray') {
      const y0 = priceToY(sel.points[0].price);
      const x0 = sel.tool === 'horizontal' ? plotWidth * 0.25 : pointToX(sel.points[0]);
      minX = x0;
      maxX = Math.min(plotWidth, x0 + 240);
      minY = y0 - 8;
      maxY = y0 + 8;
    } else {
      sel.points.forEach((pt) => {
        const ax = pointToX(pt);
        const ay = priceToY(pt.price);
        minX = Math.min(minX, ax);
        maxX = Math.max(maxX, ax);
        minY = Math.min(minY, ay);
        maxY = Math.max(maxY, ay);
      });
    }

    if (!Number.isFinite(minX)) {
      onSelectionBoundsChange(null);
      return;
    }
    onSelectionBoundsChange({
      left: minX,
      right: maxX,
      top: minY,
      bottom: maxY,
      containerWidth: size.width,
      containerHeight: size.height,
    });
  }, [
    selectedDrawingId,
    drawings,
    timeframe,
    hideAllDrawings,
    size.width,
    size.height,
    startIndex,
    endIndex,
    minPrice,
    maxPrice,
    onSelectionBoundsChange,
  ]);

  // Hit-testing for selecting & hovering drawings
  const hitTestDrawing = (px: number, py: number): string | null => {
    if (hideAllDrawings) return null;
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (!isDrawingVisibleOnTimeframe(d, timeframe) || d.points.length === 0) continue;

      if (d.tool === 'long_position' || d.tool === 'short_position') {
        const handles = getPositionHandles(d);
        for (const h of handles) {
          if (Math.hypot(px - h.x, py - h.y) <= 12) return d.id;
        }
        const pos = resolvePositionData(d);
        if (pos) {
          const lx = indexToX(pos.startIndex);
          const rx = Math.max(lx + 20, indexToX(pos.endIndex));
          const minY = Math.min(priceToY(pos.takeProfit), priceToY(pos.stopLoss), priceToY(pos.entryPrice)) - 6;
          const maxY = Math.max(priceToY(pos.takeProfit), priceToY(pos.stopLoss), priceToY(pos.entryPrice)) + 6;
          if (px >= lx - 6 && px <= rx + 6 && py >= minY && py <= maxY) return d.id;
        }
        continue;
      }

      if (d.tool === 'rectangle' && d.points.length >= 2) {
        const rectHandles = getRectHandlesForDrawing(d);
        for (const h of rectHandles) {
          if (Math.hypot(px - h.x, py - h.y) <= 11) return d.id;
        }
      }

      // Anchor point quick hit
      for (const pt of d.points) {
        const ax = pointToX(pt);
        const ay = priceToY(pt.price);
        if (Math.hypot(px - ax, py - ay) <= 12) return d.id;
      }

      const p0 = d.points[0];
      const x0 = pointToX(p0);
      const y0 = priceToY(p0.price);

      if (d.tool === 'horizontal') {
        if (Math.abs(py - y0) <= 10) return d.id;
      } else if (d.tool === 'horizontal_ray') {
        if (Math.abs(py - y0) <= 10 && px >= x0 - 10) return d.id;
      } else if (d.tool === 'vertical') {
        if (Math.abs(px - x0) <= 10) return d.id;
      } else if (d.tool === 'cross_line') {
        if (Math.abs(px - x0) <= 10 || Math.abs(py - y0) <= 10) return d.id;
      } else if (d.points.length >= 2) {
        const p1 = d.points[1];
        const x1 = pointToX(p1);
        const y1 = priceToY(p1.price);

        if (
          d.tool === 'rectangle' ||
          d.tool === 'gann_box' ||
          d.tool === 'gann_square' ||
          d.tool === 'gann_square_fixed' ||
          d.tool === 'price_range' ||
          d.tool === 'date_range' ||
          d.tool === 'date_price_range' ||
          d.tool === 'measure' ||
          d.tool === 'fixed_range_vp'
        ) {
          const minX = d.tool === 'rectangle' && d.extendLeft ? 0 : Math.min(x0, x1) - 9;
          const maxX = d.tool === 'rectangle' && d.extendRight ? plotWidth : Math.max(x0, x1) + 9;
          const minY = Math.min(y0, y1) - 9;
          const maxY = Math.max(y0, y1) + 9;
          if (px >= minX && px <= maxX && py >= minY && py <= maxY) return d.id;
        } else if (d.tool === 'parallel_channel' && d.points.length >= 2) {
          const p2 = d.points[2];
          const offsetY = p2
            ? priceToY(p2.price) - (y0 + ((y1 - y0) / (x1 - x0 || 1)) * (pointToX(p2) - x0))
            : -48;
          if (
            distToSegment(px, py, x0, y0, x1, y1) <= 10 ||
            distToSegment(px, py, x0, y0 + offsetY, x1, y1 + offsetY) <= 10 ||
            distToSegment(px, py, x0, y0 + offsetY / 2, x1, y1 + offsetY / 2) <= 10
          ) {
            return d.id;
          }
          // Check inside parallelogram
          const minX = Math.min(x0, x1) - 4;
          const maxX = Math.max(x0, x1) + 4;
          if (px >= minX && px <= maxX) {
            const t = (px - x0) / (x1 - x0 || 1);
            const baseY = y0 + t * (y1 - y0);
            const loY = Math.min(baseY, baseY + offsetY);
            const hiY = Math.max(baseY, baseY + offsetY);
            if (py >= loY && py <= hiY) return d.id;
          }
        } else if (d.tool === 'circle' || d.tool === 'fib_circles') {
          const r = Math.hypot(x1 - x0, y1 - y0);
          if (Math.abs(Math.hypot(px - x0, py - y0) - r) <= 12) return d.id;
        } else if (
          d.tool === 'trendline' ||
          d.tool === 'ray' ||
          d.tool === 'extended_line' ||
          d.tool === 'info_line' ||
          d.tool === 'trend_angle'
        ) {
          let sx = x0;
          let sy = y0;
          let ex = x1;
          let ey = y1;
          const dx = x1 - x0;
          const dy = y1 - y0;
          if (Math.abs(dx) > 0.5) {
            const slope = dy / dx;
            if (d.tool === 'extended_line' || (d.extendLeft && d.extendRight)) {
              sx = 0;
              sy = y0 + slope * (0 - x0);
              ex = plotWidth;
              ey = y0 + slope * (plotWidth - x0);
            } else {
              if (d.extendLeft) {
                const targetX = dx >= 0 ? 0 : plotWidth;
                sx = targetX;
                sy = y0 + slope * (targetX - x0);
              }
              if (d.tool === 'ray' || d.extendRight) {
                const targetX = dx >= 0 ? plotWidth : 0;
                ex = targetX;
                ey = y0 + slope * (targetX - x0);
              }
            }
          }
          if (distToSegment(px, py, sx, sy, ex, ey) <= 10) return d.id;
        } else {
          for (let k = 0; k < d.points.length - 1; k++) {
            const ax = pointToX(d.points[k]);
            const ay = priceToY(d.points[k].price);
            const bx = pointToX(d.points[k + 1]);
            const by = priceToY(d.points[k + 1].price);
            if (distToSegment(px, py, ax, ay, bx, by) <= 10) return d.id;
          }
        }
      } else {
        if (Math.hypot(px - x0, py - y0) <= 24) return d.id;
      }
    }
    return null;
  };

  const syncOhlcLegendDom = (
    candle: Candle | undefined,
    dec: number,
    prevCandle?: Candle
  ) => {
    if (!candle) return;
    const colorCls = candle.close >= candle.open ? 'text-[#089981]' : 'text-[#F23645]';
    if (ohlcOpenRef.current) {
      ohlcOpenRef.current.textContent = formatPrice(candle.open, dec);
      ohlcOpenRef.current.className = colorCls;
    }
    if (ohlcHighRef.current) {
      ohlcHighRef.current.textContent = formatPrice(candle.high, dec);
      ohlcHighRef.current.className = colorCls;
    }
    if (ohlcLowRef.current) {
      ohlcLowRef.current.textContent = formatPrice(candle.low, dec);
      ohlcLowRef.current.className = colorCls;
    }
    if (ohlcCloseRef.current) {
      ohlcCloseRef.current.textContent = formatPrice(candle.close, dec);
      ohlcCloseRef.current.className = colorCls;
    }
    if (ohlcDeltaRef.current) {
      // TradingView-aligned bar change: close vs previous bar's close (falling back to open on bar 0)
      const refBase = prevCandle && prevCandle.close > 0 ? prevCandle.close : candle.open;
      const d = candle.close - refBase;
      const pct = refBase > 0 ? (d / refBase) * 100 : 0;
      ohlcDeltaRef.current.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(dec)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
      ohlcDeltaRef.current.className = d >= 0 ? 'text-[#089981]' : 'text-[#F23645]';
    }
    if (ohlcVolRef.current) {
      ohlcVolRef.current.textContent = candle.volume.toLocaleString();
    }
  };

  // Single source of truth: Sell/Buy prices always anchor to the liveSeriesStore tail candle
  const syncBuySellDom = (latestCandle: Candle | undefined, dec: number) => {
    const storeQuote = liveSeriesStore?.getQuoteSnapshot();
    const anchorClose = latestCandle?.close ?? storeQuote?.price ?? instrument.price;
    const bidVal =
      typeof storeQuote?.bid === 'number' && Number.isFinite(storeQuote.bid) && storeQuote.bid > 0
        ? storeQuote.bid
        : anchorClose;
    const askVal =
      typeof storeQuote?.ask === 'number' && Number.isFinite(storeQuote.ask) && storeQuote.ask > 0
        ? storeQuote.ask
        : anchorClose;

    if (sellPriceRef.current) {
      sellPriceRef.current.textContent = formatPrice(bidVal, dec);
    }
    if (buyPriceRef.current) {
      buyPriceRef.current.textContent = formatPrice(askVal, dec);
    }
    if (spreadBadgeRef.current) {
      const diff =
        typeof askVal === 'number' &&
        Number.isFinite(askVal) &&
        typeof bidVal === 'number' &&
        Number.isFinite(bidVal)
          ? Math.max(0, askVal - bidVal)
          : 0;
      if (diff > 0) {
        const pipFactor = dec >= 4 ? Math.pow(10, dec - 1) : Math.pow(10, dec);
        const pips = diff * pipFactor;
        spreadBadgeRef.current.textContent =
          dec >= 3 ? `${pips.toFixed(1)} pips` : formatPrice(diff, dec);
      } else {
        spreadBadgeRef.current.textContent = instrument.spread || '—';
      }
    }
    if (ohlcDayChangeRef.current) {
      const hasAnchor =
        typeof anchorClose === 'number' && Number.isFinite(anchorClose) && anchorClose > 0;
      const hasPrevClose =
        typeof instrument.prevClose === 'number' &&
        Number.isFinite(instrument.prevClose) &&
        instrument.prevClose > 0;
      const dayDelta =
        hasAnchor && hasPrevClose ? anchorClose - instrument.prevClose : instrument.change;
      const dayPct =
        hasAnchor && hasPrevClose && typeof dayDelta === 'number' && Number.isFinite(dayDelta)
          ? (dayDelta / instrument.prevClose) * 100
          : instrument.changePercent;
      if (
        typeof dayDelta === 'number' &&
        Number.isFinite(dayDelta) &&
        typeof dayPct === 'number' &&
        Number.isFinite(dayPct)
      ) {
        ohlcDayChangeRef.current.textContent = `Day ${dayDelta >= 0 ? '+' : ''}${dayDelta.toFixed(dec)} (${dayPct >= 0 ? '+' : ''}${dayPct.toFixed(2)}%)`;
        ohlcDayChangeRef.current.className = `hidden sm:inline ${
          dayDelta >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
        }`;
      } else {
        ohlcDayChangeRef.current.textContent = 'Day —';
        ohlcDayChangeRef.current.className = 'hidden sm:inline text-[var(--text-muted)]';
      }
    }
  };

  // Main Canvas Render Loop (shared between React render effect and imperative rAF live-tick / crosshair updates)
  const renderCanvasFrame = (imperativeCandles?: Candle[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const hoverPos = hoverPosRef.current;

    // Resolve frame data: imperative rAF path uses incremental O(1) indicator updates with zero React commits
    let frameDisplayCandles = displayCandles;
    let frameIndicatorSeries = indicatorSeries;
    let frameTotalBars = totalBars;
    let frameViewEnd = viewEnd;
    let frameViewStart = viewStart;
    let frameStartIndex = startIndex;
    let frameEndIndex = endIndex;
    let frameMinPrice = minPrice;
    let frameMaxPrice = maxPrice;

    // Always read live candles from liveSeriesStore when not in replay mode so React-driven
    // redraws (1-second countdown ticks, crosshair hover, UI updates) NEVER revert the canvas
    // back to a stale React `displayCandles` snapshot and cause up/down candle flicker.
    const liveCandlesSource =
      imperativeCandles ??
      (replayMode !== 'active' && liveSeriesStore && liveSeriesStore.getCandles().length > 0
        ? liveSeriesStore.getCandles()
        : undefined);

    if (liveCandlesSource && replayMode !== 'active') {
      const computed = indicatorEngineRef.current!.compute(liveCandlesSource, chartStyle, indicators);
      frameDisplayCandles = computed.displayCandles;
      frameIndicatorSeries = computed.indicatorSeries;
      frameTotalBars = frameDisplayCandles.length;
      frameViewEnd = frameTotalBars - rightOffsetRef.current;
      frameViewStart = frameViewEnd - visibleCountRef.current;
      frameStartIndex = Math.max(0, Math.floor(frameViewStart));
      frameEndIndex = Math.min(frameTotalBars, Math.ceil(frameViewEnd));

      if (manualPriceRangeRef.current && manualPriceRangeRef.current.max > manualPriceRangeRef.current.min) {
        frameMinPrice = manualPriceRangeRef.current.min;
        frameMaxPrice = manualPriceRangeRef.current.max;
      } else {
        const imperativeScale = computeVisiblePriceScale({
          candles: frameDisplayCandles,
          viewStart: frameViewStart,
          viewEnd: frameViewEnd,
          fallbackPrice: instrument.price,
          decimals: instrument.decimals,
          logScale: visualSettings.logScale,
          priceScaleZoom,
          priceScaleOffset,
        });
        frameMinPrice = imperativeScale.minPrice;
        frameMaxPrice = imperativeScale.maxPrice;
      }

      // Direct DOM update for OHLC + bar delta + volume legend readout (zero React commits on ticks or hover)
      if (frameDisplayCandles.length > 0) {
        const hoverIdx = hoverPos && hoverPos.x <= plotWidth ? xToIndex(hoverPos.x) : null;
        const targetIdx =
          hoverIdx !== null && frameDisplayCandles[hoverIdx]
            ? hoverIdx
            : frameDisplayCandles.length - 1;
        const targetCandle = frameDisplayCandles[targetIdx];
        const prevCandle = targetIdx > 0 ? frameDisplayCandles[targetIdx - 1] : undefined;
        const dec =
          typeof visualSettings.pricePrecision === 'number' &&
          visualSettings.pricePrecision >= 0 &&
          visualSettings.pricePrecision <= 8
            ? visualSettings.pricePrecision
            : instrument.decimals;
        syncOhlcLegendDom(targetCandle, dec, prevCandle);
        syncBuySellDom(frameDisplayCandles[frameDisplayCandles.length - 1], dec);
        if (!imperativeCandles && onHoverCandle && hoverIdx !== lastHoveredBarIdxRef.current) {
          lastHoveredBarIdxRef.current = hoverIdx;
          if (hoverIdx === null || !frameDisplayCandles[hoverIdx]) {
            onHoverCandle(null, null);
          } else {
            onHoverCandle(frameDisplayCandles[hoverIdx], hoverIdx);
          }
        }
      }
    } else if (frameDisplayCandles.length > 0) {
      const hoverIdx = hoverPos && hoverPos.x <= plotWidth ? xToIndex(hoverPos.x) : null;
      const targetIdx =
        hoverIdx !== null && frameDisplayCandles[hoverIdx]
          ? hoverIdx
          : frameDisplayCandles.length - 1;
      const targetCandle = frameDisplayCandles[targetIdx];
      const prevCandle = targetIdx > 0 ? frameDisplayCandles[targetIdx - 1] : undefined;
      const dec =
        typeof visualSettings.pricePrecision === 'number' &&
        visualSettings.pricePrecision >= 0 &&
        visualSettings.pricePrecision <= 8
          ? visualSettings.pricePrecision
          : instrument.decimals;
      syncOhlcLegendDom(targetCandle, dec, prevCandle);
      syncBuySellDom(frameDisplayCandles[frameDisplayCandles.length - 1], dec);
      if (onHoverCandle && hoverIdx !== lastHoveredBarIdxRef.current) {
        lastHoveredBarIdxRef.current = hoverIdx;
        if (hoverIdx === null || !frameDisplayCandles[hoverIdx]) {
          onHoverCandle(null, null);
        } else {
          onHoverCandle(frameDisplayCandles[hoverIdx], hoverIdx);
        }
      }
    }

    // Shadow local frame bindings so the entire canvas renderer uses fresh imperative values
    const displayCandlesLocal = frameDisplayCandles;
    const indicatorSeriesLocal = frameIndicatorSeries;
    const totalBarsLocal = frameTotalBars;
    const viewStartLocal = frameViewStart;
    const startIndexLocal = frameStartIndex;
    const endIndexLocal = frameEndIndex;
    const minPriceLocal = frameMinPrice;
    const maxPriceLocal = frameMaxPrice;
    const indexToXLocal = (idx: number) => (idx - viewStartLocal + 0.5) * (plotWidth / actualCount);
    const xToIndexLocal = (x: number) =>
      Math.max(0, Math.min(totalBarsLocal - 1, Math.floor(x / (plotWidth / actualCount) + viewStartLocal)));
    const pointToIndexLocal = (pt: { index: number; price: number; time?: number }) =>
      resolvePointFractionalIndex(pt, displayCandlesLocal, timeframe);
    const pointToXLocal = (pt: { index: number; price: number; time?: number }) =>
      indexToXLocal(pointToIndexLocal(pt));
    const priceToYLocal = (price: number) => {
      if (visualSettings.logScale && minPriceLocal > 0 && price > 0) {
        const logMin = Math.log(minPriceLocal);
        const logMax = Math.log(maxPriceLocal);
        const ratio = (Math.log(price) - logMin) / (logMax - logMin || 1);
        return topPad + mainPaneHeight - ratio * mainPaneHeight;
      }
      const ratio = (price - minPriceLocal) / (maxPriceLocal - minPriceLocal || 1);
      return topPad + mainPaneHeight - ratio * mainPaneHeight;
    };
    const yToPriceLocal = (y: number) =>
      computePriceFromCanvasY(y, topPad, mainPaneHeight, minPriceLocal, maxPriceLocal, visualSettings.logScale);

    // Avoid reallocating GPU backing buffer unless canvas dimensions actually changed
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(size.width * dpr);
    const targetH = Math.floor(size.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Bind shadowed identifiers inside a block so existing 2,700-line drawing engine stays untouched
    ((
      displayCandles,
      indicatorSeries,
      totalBars,
      viewEnd,
      viewStart,
      startIndex,
      endIndex,
      minPrice,
      maxPrice,
      indexToX,
      xToIndex,
      pointToIndex,
      pointToX,
      priceToY,
      yToPrice
    ) => {

    const palette =
      effectiveChartTheme === 'dark'
        ? {
            bg: '#131722',
            grid: 'rgba(42, 46, 57, 0.72)',
            axisBorder: '#2A2E39',
            axisText: '#787B86',
            crosshair: 'rgba(209, 212, 220, 0.35)',
            crosshairBadgeBg: '#2A2E39',
            crosshairBadgeText: '#D1D4DC',
            up: '#089981',
            down: '#F23645',
            line: '#2962FF',
            compare: '#F0B90B',
            cardBg: '#1E222D',
            cardText: '#D1D4DC',
          }
        : {
            bg: '#FFFFFF',
            grid: 'rgba(224, 228, 238, 0.9)',
            axisBorder: '#DCE1EC',
            axisText: '#3A4050',
            crosshair: 'rgba(19, 23, 34, 0.42)',
            crosshairBadgeBg: '#131722',
            crosshairBadgeText: '#FFFFFF',
            up: '#089981',
            down: '#F23645',
            line: '#2962FF',
            compare: '#D97706',
            cardBg: '#F4F6FA',
            cardText: '#131722',
          };

    const customBg = visualSettings.backgroundColor?.trim();
    if (visualSettings.backgroundType === 'gradient') {
      const startColor = customBg || palette.bg;
      const endColor =
        visualSettings.backgroundGradientEnd?.trim() ||
        (effectiveChartTheme === 'dark' ? '#0B0E14' : '#EEF2F9');
      const grad = ctx.createLinearGradient(0, 0, 0, size.height);
      grad.addColorStop(0, startColor);
      grad.addColorStop(1, endColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size.width, size.height);
    } else {
      ctx.fillStyle = customBg || palette.bg;
      ctx.fillRect(0, 0, size.width, size.height);
    }

    if (displayCandles.length === 0) {
      return;
    }

    const effectiveDecimals =
      typeof visualSettings.pricePrecision === 'number' &&
      visualSettings.pricePrecision >= 0 &&
      visualSettings.pricePrecision <= 8
        ? visualSettings.pricePrecision
        : instrument.decimals;

    const percentBasePrice =
      displayCandles[startIndex]?.open ??
      displayCandles[startIndex]?.close ??
      displayCandles[0]?.close ??
      instrument.price;

    const formatYAxisPrice = (val: number) => {
      if (
        visualSettings.percentScale &&
        typeof percentBasePrice === 'number' &&
        Number.isFinite(percentBasePrice) &&
        percentBasePrice > 0
      ) {
        const pct = ((val - percentBasePrice) / percentBasePrice) * 100;
        return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
      }
      return formatPrice(val, effectiveDecimals);
    };

    const showHorzGrid = visualSettings.showGrid && (visualSettings.horzGridVisible ?? true);
    const showVertGrid = visualSettings.showGrid && (visualSettings.vertGridVisible ?? true);
    const horzGridColor = visualSettings.horzGridColor?.trim() || palette.grid;
    const vertGridColor = visualSettings.vertGridColor?.trim() || palette.grid;
    const scaleTextColor = visualSettings.scaleTextColor?.trim() || palette.axisText;
    const scaleFontSize = Math.max(10, Math.min(14, Math.round(visualSettings.scaleFontSize ?? 11)));
    const scaleLinesColor = visualSettings.scaleLinesColor?.trim() || palette.axisBorder;

    // Optional Watermark behind grid and candles
    const showWatermark =
      visualSettings.watermarkMode === 'symbol' ||
      (visualSettings.watermarkMode === 'replay' && replayMode === 'active');
    if (showWatermark) {
      ctx.save();
      ctx.fillStyle = visualSettings.watermarkColor || '#787B86';
      ctx.globalAlpha = 0.14;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const wmCenterX = plotWidth / 2;
      const wmCenterY = topPad + mainPaneHeight / 2;
      const mainSize = Math.max(28, Math.min(64, Math.floor(plotWidth * 0.08)));
      ctx.font = `700 ${mainSize}px system-ui, -apple-system, sans-serif`;
      if (visualSettings.watermarkMode === 'replay') {
        ctx.fillText('REPLAY MODE', wmCenterX, wmCenterY);
      } else {
        ctx.fillText(`${instrument.symbol}  ${timeframe}`, wmCenterX, wmCenterY - 12);
        ctx.font = `600 ${Math.max(14, Math.floor(mainSize * 0.36))}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(instrument.name, wmCenterX, wmCenterY + mainSize * 0.45);
      }
      ctx.restore();
    }

    // Grid & Y-axis labels
    const gridRows = 6;
    ctx.font = `${scaleFontSize}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let r = 0; r <= gridRows; r++) {
      const y = topPad + (mainPaneHeight / gridRows) * r;
      const priceAtY = yToPrice(y);

      if (showHorzGrid) {
        ctx.strokeStyle = horzGridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(plotWidth, Math.round(y) + 0.5);
        ctx.stroke();
      }

      ctx.fillStyle = scaleTextColor;
      ctx.fillText(formatYAxisPrice(priceAtY), plotWidth + 8, y);
    }

    // Optional Currency & Unit header on Y-axis
    const currencyMode = visualSettings.scaleCurrencyAndUnit ?? 'hover';
    if (currencyMode === 'always' || (currencyMode === 'hover' && isHoveringPriceAxis)) {
      const unitLabel = instrument.symbol.includes('/')
        ? instrument.symbol.split('/')[1]
        : 'USD';
      ctx.save();
      ctx.fillStyle = effectiveChartTheme === 'light' ? '#EEF1F7' : '#1E222D';
      ctx.fillRect(plotWidth + 4, 2, priceAxisWidth - 8, 16);
      ctx.fillStyle = scaleTextColor;
      ctx.font = `600 9.5px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unitLabel, plotWidth + priceAxisWidth / 2, 10);
      ctx.restore();
    }

    // Time grid & X-axis labels (including future whitespace past latest candle)
    const xLabelEvery = Math.max(6, Math.floor(actualCount / 7));
    const futureEndIdx = Math.max(endIndex, Math.ceil(viewEnd));
    ctx.font = `${scaleFontSize}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = startIndex; i < futureEndIdx; i++) {
      if (i % xLabelEvery !== 0) continue;
      const x = indexToX(i);
      if (x < 0 || x > plotWidth) continue;
      const barTimeSec =
        i < displayCandles.length
          ? displayCandles[i]?.time
          : indexToTimeSec(i, displayCandles, timeframe);
      if (!barTimeSec) continue;

      if (showVertGrid) {
        ctx.strokeStyle = vertGridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, topPad);
        ctx.lineTo(Math.round(x) + 0.5, size.height - timeAxisHeight);
        ctx.stroke();
      }

      const label = formatAxisTimestamp(barTimeSec, timeframe, effectiveTimeZone);
      ctx.fillStyle = scaleTextColor;
      ctx.fillText(label, x, size.height - timeAxisHeight + 7);
    }

    // Optional Session Breaks (vertical lines at each trading-day boundary in effectiveTimeZone)
    if (
      visualSettings.sessionBreaksVisible &&
      timeframe !== '1D' &&
      timeframe !== '1W' &&
      timeframe !== '1M'
    ) {
      const dayFmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: effectiveTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      ctx.save();
      ctx.strokeStyle = visualSettings.sessionBreaksColor || '#2962FF';
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      applyLineStyle(ctx, visualSettings.sessionBreaksStyle ?? 'dashed');
      let prevDay = startIndex > 0 && displayCandles[startIndex - 1]
        ? dayFmt.format(new Date(displayCandles[startIndex - 1].time * 1000))
        : '';
      for (let i = startIndex; i < endIndex; i++) {
        const c = displayCandles[i];
        if (!c) continue;
        const curDay = dayFmt.format(new Date(c.time * 1000));
        if (prevDay && curDay !== prevDay) {
          const sx = Math.round(indexToX(i)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(sx, topPad);
          ctx.lineTo(sx, topPad + mainPaneHeight);
          ctx.stroke();
        }
        prevDay = curDay;
      }
      ctx.restore();
    }

    // TradingView-style Dashed Vertical Lines for Upcoming Economic Events
    // (automatically disappear once live price/time passes the vertical line)
    if (replayMode !== 'active' && timelineNewsMarkers.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      for (const marker of timelineNewsMarkers) {
        if (!marker.drawVerticalLine) continue;
        if (marker.lineX < 2 || marker.lineX > plotWidth - 2) continue;
        const isHighlighted = activeTimelineNewsId === marker.id;
        ctx.strokeStyle = isHighlighted
          ? marker.highestImpact === 'High'
            ? 'rgba(242, 54, 69, 0.85)'
            : marker.highestImpact === 'Medium'
            ? 'rgba(245, 158, 11, 0.85)'
            : 'rgba(100, 116, 139, 0.85)'
          : effectiveChartTheme === 'light'
          ? 'rgba(71, 85, 105, 0.55)'
          : 'rgba(148, 163, 184, 0.42)';
        const lx = Math.round(marker.lineX) + 0.5;
        ctx.beginPath();
        ctx.moveTo(lx, topPad);
        ctx.lineTo(lx, size.height - timeAxisHeight);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Pine Script Background Layers: Session Range Boxes & Daily Vertical Dividers (drawn behind candles)
    if (evaluatedPineScripts.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, topPad, plotWidth, mainPaneHeight);
      ctx.clip();
      const slotW = plotWidth / Math.max(1, actualCount);

      for (const { script, result } of evaluatedPineScripts) {
        if (!script.visible || !result.ok) continue;

        // 1. Daily vertical divider lines (extend === 'both')
        for (const ln of result.lines) {
          if (ln.extend !== 'both') continue;
          const lx = indexToX(ln.x1Index);
          if (lx < -2 || lx > plotWidth + 2) continue;
          ctx.save();
          ctx.strokeStyle = ln.color;
          ctx.globalAlpha = effectiveChartTheme === 'light' ? 0.5 : 0.45;
          ctx.lineWidth = ln.width || 1;
          applyLineStyle(ctx, ln.style);
          ctx.beginPath();
          ctx.moveTo(Math.round(lx) + 0.5, topPad);
          ctx.lineTo(Math.round(lx) + 0.5, topPad + mainPaneHeight);
          ctx.stroke();
          ctx.restore();
        }

        // 2. Session range boxes (fill + dotted outline + top session label)
        for (const box of result.boxes) {
          const xLeft = indexToX(box.startIndex) - slotW * 0.4;
          const xRight = indexToX(box.endIndex) + slotW * 0.4;
          if (xRight < 0 || xLeft > plotWidth) continue;
          const yTop = priceToY(box.top);
          const yBottom = priceToY(box.bottom);
          const ry = Math.min(yTop, yBottom);
          const rh = Math.max(1, Math.abs(yBottom - yTop));
          const rx = Math.max(-2, xLeft);
          const rw = Math.min(plotWidth + 2, xRight) - rx;
          if (rw <= 0) continue;

          ctx.fillStyle = hexToRgba(box.fillColor, box.fillAlpha);
          ctx.fillRect(rx, ry, rw, rh);

          if (box.borderColor) {
            ctx.save();
            ctx.strokeStyle = box.borderColor;
            ctx.lineWidth = 1;
            applyLineStyle(ctx, box.borderStyle);
            ctx.strokeRect(
              Math.round(xLeft) + 0.5,
              Math.round(ry) + 0.5,
              Math.max(1, Math.round(xRight - xLeft)),
              Math.max(1, Math.round(rh))
            );
            ctx.restore();
          }

          if (box.label) {
            const midX = (xLeft + xRight) / 2;
            if (midX >= 0 && midX <= plotWidth) {
              ctx.save();
              ctx.fillStyle = box.labelColor || box.fillColor;
              ctx.font = '600 10px Inter, system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(box.label, midX, Math.max(topPad + 12, ry - 3));
              ctx.restore();
            }
          }
        }
      }
      ctx.restore();
    }

    // Resolved candle appearance settings (with backwards-compatible defaults)
    const colorByPrevClose = visualSettings.colorByPrevClose ?? false;
    const bodyVisible = visualSettings.bodyVisible ?? true;
    const borderVisible = visualSettings.borderVisible ?? true;
    const wickVisible = visualSettings.wickVisible ?? true;
    const bodyUp = visualSettings.bodyUp || '#089981';
    const bodyDown = visualSettings.bodyDown || '#F23645';
    const borderUp = visualSettings.borderUp || '#089981';
    const borderDown = visualSettings.borderDown || '#F23645';
    const wickUp = visualSettings.wickUp || '#089981';
    const wickDown = visualSettings.wickDown || '#F23645';

    const isCandleUp = (index: number): boolean => {
      const c = displayCandles[index];
      if (!c) return true;
      if (colorByPrevClose && index > 0 && displayCandles[index - 1]) {
        return c.close >= displayCandles[index - 1].close;
      }
      return c.close >= c.open;
    };

    // Volume Histogram
    if (visualSettings.showVolume && indicatorSeries.volumeEnabled) {
      let maxVol = 1;
      for (let i = startIndex; i < endIndex; i++) {
        if (displayCandles[i]?.volume > maxVol) maxVol = displayCandles[i].volume;
      }
      const volMaxH = mainPaneHeight * 0.18;
      const barW = Math.max(1.5, (plotWidth / actualCount) * 0.68);
      ctx.save();
      ctx.globalAlpha = 0.25;
      for (let i = startIndex; i < endIndex; i++) {
        const c = displayCandles[i];
        if (!c) continue;
        const x = indexToX(i);
        const h = (c.volume / maxVol) * volMaxH;
        const isUp = isCandleUp(i);
        ctx.fillStyle = isUp ? bodyUp : bodyDown;
        ctx.fillRect(x - barW / 2, topPad + mainPaneHeight - h, barW, h);
      }
      ctx.restore();
    }

    // Clip main price region
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topPad, plotWidth, mainPaneHeight);
    ctx.clip();

    // Bollinger Bands
    if (indicatorSeries.bb) {
      const { upper, middle, lower } = indicatorSeries.bb;
      ctx.beginPath();
      let started = false;
      for (let i = startIndex; i < endIndex; i++) {
        const val = upper[i];
        if (val === null) continue;
        const x = indexToX(i);
        const y = priceToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      for (let i = endIndex - 1; i >= startIndex; i--) {
        const val = lower[i];
        if (val === null) continue;
        ctx.lineTo(indexToX(i), priceToY(val));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(41, 98, 255, 0.08)';
      ctx.fill();

      const drawLineArr = (arr: (number | null)[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let active = false;
        for (let i = startIndex; i < endIndex; i++) {
          const v = arr[i];
          if (v === null) continue;
          const x = indexToX(i);
          const y = priceToY(v);
          if (!active) {
            ctx.moveTo(x, y);
            active = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawLineArr(upper, 'rgba(41, 98, 255, 0.55)');
      drawLineArr(middle, 'rgba(41, 98, 255, 0.85)');
      drawLineArr(lower, 'rgba(41, 98, 255, 0.55)');
    }

    // Candles / Hollow / Line / Area (TradingView-style ~76% body width of bar spacing)
    const { slotWidth: slotW, bodyWidth: candleW } = computeCandleGeometry(plotWidth, actualCount);

    if (chartStyle === 'line' || chartStyle === 'area') {
      ctx.beginPath();
      for (let i = startIndex; i < endIndex; i++) {
        const c = displayCandles[i];
        if (!c) continue;
        const x = indexToX(i);
        const y = priceToY(c.close);
        if (i === startIndex) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 2;
      ctx.stroke();

      if (chartStyle === 'area') {
        const lastX = indexToX(endIndex - 1);
        const firstX = indexToX(startIndex);
        ctx.lineTo(lastX, topPad + mainPaneHeight);
        ctx.lineTo(firstX, topPad + mainPaneHeight);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, topPad, 0, topPad + mainPaneHeight);
        grad.addColorStop(0, 'rgba(41, 98, 255, 0.28)');
        grad.addColorStop(1, 'rgba(41, 98, 255, 0.01)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    } else {
      for (let i = startIndex; i < endIndex; i++) {
        const c = displayCandles[i];
        if (!c) continue;
        const x = indexToX(i);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const isUp = isCandleUp(i);

        if (wickVisible) {
          ctx.strokeStyle = isUp ? wickUp : wickDown;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, yHigh);
          ctx.lineTo(Math.round(x) + 0.5, yLow);
          ctx.stroke();
        }

        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
        if (chartStyle === 'hollow' && isUp) {
          if (borderVisible) {
            ctx.strokeStyle = borderUp;
            ctx.lineWidth = 1.25;
            ctx.strokeRect(x - candleW / 2, bodyTop, candleW, bodyH);
          }
        } else {
          if (bodyVisible) {
            ctx.fillStyle = isUp ? bodyUp : bodyDown;
            ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
          }
          if (borderVisible) {
            ctx.strokeStyle = isUp ? borderUp : borderDown;
            ctx.lineWidth = 1;
            ctx.strokeRect(x - candleW / 2, bodyTop, candleW, bodyH);
          }
        }
      }
    }

    // Moving Averages
    const drawMA = (arr: (number | null)[] | null, color: string) => {
      if (!arr) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let i = startIndex; i < endIndex; i++) {
        const val = arr[i];
        if (val === null) continue;
        const x = indexToX(i);
        const y = priceToY(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawMA(indicatorSeries.ema20, '#F0B90B');
    drawMA(indicatorSeries.ema50, '#2962FF');
    drawMA(indicatorSeries.sma200, '#AB47BC');

    // Pine Script Foreground Layers: Trendlines, Means, Plot Series, HLines, Weekday Labels & Bottom Dividers
    if (evaluatedPineScripts.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, topPad, plotWidth, mainPaneHeight);
      ctx.clip();

      for (const { script, result } of evaluatedPineScripts) {
        if (!script.visible || !result.ok) continue;

        // Session trendlines & running means (non-extended lines)
        for (const ln of result.lines) {
          if (ln.extend === 'both') continue;
          const x1 = indexToX(ln.x1Index);
          const x2 = indexToX(ln.x2Index);
          if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > plotWidth) continue;
          ctx.save();
          ctx.strokeStyle = ln.color;
          ctx.lineWidth = ln.width || 1.3;
          applyLineStyle(ctx, ln.style);
          ctx.beginPath();
          ctx.moveTo(x1, priceToY(ln.y1));
          ctx.lineTo(x2, priceToY(ln.y2));
          ctx.stroke();
          ctx.restore();
        }

        // Plot series (overlay lines / VWAP / Max-Min / EMA / SMA / Highest / Lowest)
        for (const s of result.series) {
          if (!script.overlay) continue;
          ctx.save();
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.width || 1.5;
          ctx.beginPath();
          let started = false;
          let prevX = 0;
          let prevY = 0;
          for (let i = startIndex; i < endIndex; i++) {
            const val = s.values[i];
            if (val == null || !Number.isFinite(val)) {
              started = false;
              continue;
            }
            const x = indexToX(i);
            const y = priceToY(val);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else if (s.style === 'stepline') {
              ctx.lineTo(x, prevY);
              ctx.lineTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
            prevX = x;
            prevY = y;
          }
          void prevX;
          ctx.stroke();
          ctx.restore();
        }

        // Horizontal lines (hline) for overlay scripts
        if (script.overlay) {
          for (const hl of result.hlines) {
            const hy = priceToY(hl.price);
            if (hy < topPad || hy > topPad + mainPaneHeight) continue;
            ctx.save();
            ctx.strokeStyle = hl.color;
            ctx.lineWidth = 1;
            applyLineStyle(ctx, hl.style);
            ctx.beginPath();
            ctx.moveTo(0, Math.round(hy) + 0.5);
            ctx.lineTo(plotWidth, Math.round(hy) + 0.5);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Top weekday labels (e.g., Monday, Tuesday, Wednesday...)
        if (result.topLabels.length > 0) {
          ctx.save();
          ctx.font = '500 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          for (const lbl of result.topLabels) {
            const lx = indexToX(lbl.index);
            if (lx < 16 || lx > plotWidth - 16) continue;
            ctx.fillStyle = lbl.color;
            ctx.fillText(lbl.text, lx, topPad + 6);
          }
          ctx.restore();
        }

        // Bottom session divider markers ('.' / '❚')
        if (result.bottomMarkers.length > 0) {
          ctx.save();
          ctx.font = '700 11px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          for (const bm of result.bottomMarkers) {
            const bx = indexToX(bm.index);
            if (bx < 4 || bx > plotWidth - 4) continue;
            ctx.fillStyle = bm.color;
            ctx.fillText(bm.text, bx, topPad + mainPaneHeight - 4);
          }
          ctx.restore();
        }
      }
      ctx.restore();
    }

    // Compare Instrument
    if (compareInstrument && compareCandles && compareCandles.length === displayCandles.length) {
      const baseMain = displayCandles[startIndex]?.close || 1;
      const baseComp = compareCandles[startIndex]?.close || 1;
      ctx.strokeStyle = palette.compare;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = startIndex; i < endIndex; i++) {
        const compPrice = compareCandles[i]?.close;
        if (!compPrice) continue;
        const scaledPrice = (compPrice / baseComp) * baseMain;
        const x = indexToX(i);
        const y = priceToY(scaledPrice);
        if (i === startIndex) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Previous Day Close Line
    const prevDayMode = visualSettings.prevDayCloseMode ?? 'hidden';
    const prevDayColor = visualSettings.prevDayCloseColor || '#787B86';
    if (prevDayMode !== 'hidden' && instrument.prevClose > 0) {
      const yPrev = priceToY(instrument.prevClose);
      if (yPrev >= topPad && yPrev <= topPad + mainPaneHeight) {
        ctx.save();
        ctx.strokeStyle = prevDayColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(yPrev) + 0.5);
        ctx.lineTo(plotWidth, Math.round(yPrev) + 0.5);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Current Price Line
    const latestCandle = displayCandles[displayCandles.length - 1];
    const symbolLabelMode = !visualSettings.showPriceLine
      ? 'hidden'
      : visualSettings.symbolPriceLabelMode ?? 'name_value_line';
    const customSymbolLineColor = visualSettings.symbolPriceLineColor?.trim();
    if (symbolLabelMode !== 'hidden' && latestCandle) {
      const yCur = priceToY(latestCandle.close);
      const isUp = isCandleUp(displayCandles.length - 1);
      const lineColor = customSymbolLineColor || (isUp ? bodyUp : bodyDown);
      ctx.save();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(yCur) + 0.5);
      ctx.lineTo(plotWidth, Math.round(yCur) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // Comprehensive Drawing Renderer (Categories A - J)
    const drawArrowHead = (x1: number, y1: number, x2: number, y2: number, color: string, sizePx = 9) => {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - sizePx * Math.cos(angle - Math.PI / 6), y2 - sizePx * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - sizePx * Math.cos(angle + Math.PI / 6), y2 - sizePx * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawLabelPill = (text: string, bx: number, by: number, bg: string, fg = '#FFFFFF') => {
      ctx.save();
      ctx.font = '10px "IBM Plex Mono", monospace';
      const w = ctx.measureText(text).width + 12;
      const clampedX = Math.max(4, Math.min(plotWidth - w - 4, bx));
      const clampedY = Math.max(topPad + 4, Math.min(topPad + mainPaneHeight - 22, by));
      ctx.fillStyle = bg;
      ctx.fillRect(clampedX, clampedY, w, 18);
      ctx.fillStyle = fg;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, clampedX + 6, clampedY + 9);
      ctx.restore();
    };

    const renderDrawing = (
      d: Partial<ChartDrawing> & {
        tool: Exclude<DrawingTool, 'cursor'>;
        points: { index: number; price: number }[];
        color: string;
        lineWidth: number;
        lineStyle: LineStyle;
        opacity: number;
      },
      isSelected = false,
      isHovered = false,
      isDraft = false
    ) => {
      if (d.points.length === 0) return;
      ctx.save();
      const alpha = isDraft ? 0.85 : d.opacity ?? 1;
      const strokeColor = hexToRgba(d.color, alpha);
      const baseFillHex = d.fillColor || d.color;
      const fillAlpha = d.fillOpacity !== undefined ? d.fillOpacity : Math.max(0.08, alpha * 0.14);
      const fillColor = hexToRgba(baseFillHex, fillAlpha);
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = strokeColor;
      ctx.lineWidth = (d.lineWidth || 1.5) + (isHovered && !isSelected ? 0.8 : 0);
      applyLineStyle(ctx, d.lineStyle || 'solid');

      const p0 = d.points[0];
      const p1 = d.points[1];
      const p2 = d.points[2];
      const x0 = pointToX(p0);
      const y0 = priceToY(p0.price);
      const x1 = p1 ? pointToX(p1) : x0;
      const y1 = p1 ? priceToY(p1.price) : y0;
      const x2 = p2 ? pointToX(p2) : x1;
      const y2 = p2 ? priceToY(p2.price) : y1;

      const drawLineMidpointText = (
        midX: number,
        midY: number,
        angleRad = 0,
        verticalOffset?: number
      ) => {
        const drawingId = 'id' in d ? d.id : undefined;
        // Hide canvas label while live inline HTML input is actively editing this drawing
        if (drawingId && inlineLabelEdit?.drawingId === drawingId) return;

        const rawText = getDrawingLabelText(d);
        const isPlaceholder = !rawText;
        if (isPlaceholder && (!isSelected || isDraft)) return;

        const label = isPlaceholder ? 'Add text' : rawText;
        const fontSize = d.fontSize || 12;
        const fontFamily = d.fontFamily || 'Inter';
        const align: CanvasTextAlign =
          d.textAlign === 'left' ? 'left' : d.textAlign === 'right' ? 'right' : 'center';
        const vAlign = d.textVAlign ?? 'top';
        const effectiveOffset =
          verticalOffset !== undefined
            ? verticalOffset
            : vAlign === 'bottom'
            ? 8
            : vAlign === 'middle'
            ? 0
            : -7;
        const baseline: CanvasTextBaseline =
          vAlign === 'bottom' ? 'top' : vAlign === 'middle' ? 'middle' : 'bottom';

        // Normalize angle so text is always upright and readable left-to-right
        let normAngle = angleRad;
        if (normAngle > Math.PI / 2) normAngle -= Math.PI;
        if (normAngle < -Math.PI / 2) normAngle += Math.PI;

        ctx.save();
        ctx.translate(midX, midY);
        if (Math.abs(normAngle) > 0.001) {
          ctx.rotate(normAngle);
        }
        ctx.setLineDash([]);
        ctx.font = `${isPlaceholder ? '500 ' : '600 '}${fontSize}px "${fontFamily}", -apple-system, sans-serif`;
        ctx.textAlign = align;
        ctx.textBaseline = baseline;

        const metrics = ctx.measureText(label);
        const padX = 6;
        const boxW = metrics.width + padX * 2;
        const boxH = fontSize + 8;
        const boxX =
          align === 'left' ? -padX : align === 'right' ? -boxW + padX : -boxW / 2;
        const boxY =
          baseline === 'top'
            ? effectiveOffset - 2
            : baseline === 'middle'
            ? -boxH / 2
            : effectiveOffset - boxH + 2;

        // Record clickable screen hitbox for the selected drawing's label / "Add text" prompt
        if (isSelected && !isDraft && drawingId) {
          const localCenterX = boxX + boxW / 2;
          const localCenterY = boxY + boxH / 2;
          const cos = Math.cos(normAngle);
          const sin = Math.sin(normAngle);
          const worldCx = midX + localCenterX * cos - localCenterY * sin;
          const worldCy = midY + localCenterX * sin + localCenterY * cos;
          const halfW = Math.max(boxW / 2, 36);
          const halfH = Math.max(boxH / 2, 14);
          selectedLabelHitRef.current = {
            drawingId,
            cx: worldCx,
            cy: worldCy,
            left: worldCx - halfW,
            right: worldCx + halfW,
            top: worldCy - halfH,
            bottom: worldCy + halfH,
          };
        }

        if (isPlaceholder) {
          ctx.fillStyle =
            effectiveChartTheme === 'dark'
              ? 'rgba(30, 34, 45, 0.94)'
              : 'rgba(255, 255, 255, 0.96)';
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, 4);
          ctx.fill();
          ctx.strokeStyle = 'rgba(41, 98, 255, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = effectiveChartTheme === 'dark' ? '#9CA3AF' : '#475569';
          ctx.fillText(label, 0, effectiveOffset);
        } else {
          if (d.backgroundColor) {
            ctx.fillStyle = hexToRgba(d.backgroundColor, 0.94);
            ctx.beginPath();
            ctx.roundRect(boxX, boxY, boxW, boxH, 3);
            ctx.fill();
            if (d.borderColor) {
              ctx.strokeStyle = d.borderColor;
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          } else if (vAlign === 'middle') {
            // Crisp canvas knockout behind middle-aligned text so the trendline never strikes through letters
            ctx.fillStyle = customBg || palette.bg;
            ctx.beginPath();
            ctx.roundRect(boxX, boxY, boxW, boxH, 3);
            ctx.fill();
          } else {
            // Subtle crisp canvas halo keeps text razor-sharp over candles & gridlines without a muddy box
            ctx.lineWidth = 3;
            ctx.lineJoin = 'round';
            ctx.strokeStyle = customBg || palette.bg;
            ctx.strokeText(label, 0, effectiveOffset);
          }
          ctx.fillStyle =
            d.textColor || d.color || (effectiveChartTheme === 'dark' ? '#E5E7EB' : '#131722');
          ctx.fillText(label, 0, effectiveOffset);
        }
        ctx.restore();
      };

      const drawRectInlineText = (
        rx: number,
        ry: number,
        rw: number,
        rh: number
      ) => {
        const drawingId = 'id' in d ? d.id : undefined;
        if (drawingId && inlineLabelEdit?.drawingId === drawingId) return;

        const rawText = getDrawingLabelText(d);
        const isPlaceholder = !rawText;
        if (isPlaceholder && (!isSelected || isDraft)) return;

        const label = isPlaceholder ? 'Add text' : rawText;
        const fontSize = d.fontSize || 12;
        const fontFamily = d.fontFamily || 'Plus Jakarta Sans';
        const hAlign = d.textAlign || 'center';
        const vAlign = d.textVAlign || 'middle';

        const padX = 10;
        const padY = 8;
        const anchorX =
          hAlign === 'left'
            ? rx + padX
            : hAlign === 'right'
            ? rx + rw - padX
            : rx + rw / 2;
        const anchorY =
          vAlign === 'top'
            ? ry + padY + fontSize / 2
            : vAlign === 'bottom'
            ? ry + rh - padY - fontSize / 2
            : ry + rh / 2;

        ctx.save();
        ctx.setLineDash([]);
        ctx.font = `${isPlaceholder ? '500 ' : '600 '}${fontSize}px "${fontFamily}", sans-serif`;
        ctx.textAlign = hAlign;
        ctx.textBaseline = 'middle';

        const metrics = ctx.measureText(label);
        const boxW = metrics.width + 12;
        const boxH = fontSize + 8;
        const boxX =
          hAlign === 'left'
            ? anchorX - 6
            : hAlign === 'right'
            ? anchorX - boxW + 6
            : anchorX - boxW / 2;
        const boxY = anchorY - boxH / 2;

        if (isSelected && !isDraft && drawingId) {
          const cx = boxX + boxW / 2;
          const cy = boxY + boxH / 2;
          const halfW = Math.max(boxW / 2, 34);
          const halfH = Math.max(boxH / 2, 13);
          selectedLabelHitRef.current = {
            drawingId,
            cx,
            cy,
            left: cx - halfW,
            right: cx + halfW,
            top: cy - halfH,
            bottom: cy + halfH,
          };
        }

        if (isPlaceholder) {
          ctx.fillStyle =
            effectiveChartTheme === 'dark'
              ? 'rgba(30, 34, 45, 0.85)'
              : 'rgba(255, 255, 255, 0.9)';
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, 3);
          ctx.fill();
          ctx.strokeStyle = 'rgba(41, 98, 255, 0.45)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = effectiveChartTheme === 'dark' ? '#9CA3AF' : '#64748B';
          ctx.fillText(label, anchorX, anchorY);
        } else {
          if (d.backgroundColor) {
            ctx.fillStyle = hexToRgba(d.backgroundColor, 0.86);
            ctx.beginPath();
            ctx.roundRect(boxX, boxY, boxW, boxH, 3);
            ctx.fill();
            if (d.borderColor) {
              ctx.strokeStyle = d.borderColor;
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          }
          ctx.fillStyle =
            d.textColor || d.color || (effectiveChartTheme === 'dark' ? '#E5E7EB' : '#131722');
          ctx.fillText(label, anchorX, anchorY);
        }
        ctx.restore();
      };

      switch (d.tool) {
        // --- CATEGORY A: LINES ---
        case 'horizontal': {
          ctx.beginPath();
          ctx.moveTo(0, y0);
          ctx.lineTo(plotWidth, y0);
          ctx.stroke();
          const hMidX =
            d.textAlign === 'left'
              ? 18
              : d.textAlign === 'right'
              ? Math.max(18, plotWidth - 18)
              : plotWidth / 2;
          drawLineMidpointText(hMidX, y0, 0, -6);
          break;
        }
        case 'horizontal_ray': {
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(plotWidth, y0);
          ctx.stroke();
          const startVis = Math.max(0, Math.min(plotWidth, x0));
          const hrMidX =
            d.textAlign === 'left'
              ? startVis + 14
              : d.textAlign === 'right'
              ? Math.max(startVis + 14, plotWidth - 18)
              : (startVis + plotWidth) / 2;
          drawLineMidpointText(hrMidX, y0, 0, -6);
          break;
        }
        case 'vertical': {
          ctx.beginPath();
          ctx.moveTo(x0, topPad);
          ctx.lineTo(x0, topPad + mainPaneHeight);
          ctx.stroke();
          break;
        }
        case 'cross_line': {
          ctx.beginPath();
          ctx.moveTo(0, y0);
          ctx.lineTo(plotWidth, y0);
          ctx.moveTo(x0, topPad);
          ctx.lineTo(x0, topPad + mainPaneHeight);
          ctx.stroke();
          break;
        }
        case 'trendline':
        case 'ray':
        case 'extended_line':
        case 'info_line':
        case 'trend_angle': {
          if (!p1) break;
          let sx = x0;
          let sy = y0;
          let ex = x1;
          let ey = y1;
          const dx = x1 - x0;
          const dy = y1 - y0;
          if (Math.abs(dx) > 0.5) {
            const slope = dy / dx;
            if (d.tool === 'extended_line' || (d.extendLeft && d.extendRight)) {
              sx = 0;
              sy = y0 + slope * (0 - x0);
              ex = plotWidth;
              ey = y0 + slope * (plotWidth - x0);
            } else {
              if (d.extendLeft) {
                const targetX = dx >= 0 ? 0 : plotWidth;
                sx = targetX;
                sy = y0 + slope * (targetX - x0);
              }
              if (d.tool === 'ray' || d.extendRight) {
                const targetX = dx >= 0 ? plotWidth : 0;
                ex = targetX;
                ey = y0 + slope * (targetX - x0);
              }
            }
          }
          // Snap nearly-horizontal trendlines to crisp pixel boundaries to eliminate anti-alias blur
          const isNearlyHorizontal = Math.abs(ey - sy) < 0.75;
          const snapY = (val: number) =>
            Math.round(ctx.lineWidth) % 2 === 1 ? Math.round(val) + 0.5 : Math.round(val);
          const drawSy = isNearlyHorizontal ? snapY(sy) : sy;
          const drawEy = isNearlyHorizontal ? drawSy : ey;

          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(sx, drawSy);
          ctx.lineTo(ex, drawEy);
          ctx.stroke();

          // Anchor label along the trendline based on horizontal alignment (Left / Center / Right)
          const leftPt = x0 <= x1 ? { x: x0, y: y0 } : { x: x1, y: y1 };
          const rightPt = x0 <= x1 ? { x: x1, y: y1 } : { x: x0, y: y0 };
          const segLen = Math.hypot(rightPt.x - leftPt.x, rightPt.y - leftPt.y);
          const edgeInset = segLen > 36 ? 12 / segLen : 0.12;
          const tAnchor =
            d.textAlign === 'left'
              ? edgeInset
              : d.textAlign === 'right'
              ? 1 - edgeInset
              : 0.5;
          const labelX = leftPt.x + (rightPt.x - leftPt.x) * tAnchor;
          const labelY = leftPt.y + (rightPt.y - leftPt.y) * tAnchor;

          drawLineMidpointText(
            labelX,
            labelY,
            Math.atan2(rightPt.y - leftPt.y, rightPt.x - leftPt.x),
            d.tool === 'info_line' ? 18 : undefined
          );

          if (d.tool === 'info_line') {
            const delta = p1.price - p0.price;
            const pct = (delta / (p0.price || 1)) * 100;
            const bars = Math.abs(p1.index - p0.index);
            const deg = (Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI;
            drawLabelPill(
              `${delta >= 0 ? '+' : ''}${formatPrice(delta, instrument.decimals)} (${pct.toFixed(2)}%) · ${bars}b · ${deg.toFixed(1)}°`,
              (x0 + x1) / 2 - 50,
              (y0 + y1) / 2 - 22,
              d.color
            );
          } else if (d.tool === 'trend_angle') {
            const deg = (Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI;
            ctx.save();
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x0 + 55, y0);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(x0, y0, 26, Math.min(0, -deg * (Math.PI / 180)), Math.max(0, -deg * (Math.PI / 180)));
            ctx.stroke();
            ctx.restore();
            drawLabelPill(`${deg.toFixed(1)}°`, x0 + 32, y0 - 20, d.color);
          }
          break;
        }

        // --- CATEGORY B: CHANNELS ---
        case 'parallel_channel': {
          if (!p1) break;
          const offsetY = p2 ? y2 - (y0 + ((y1 - y0) / (x1 - x0 || 1)) * (x2 - x0)) : -48;
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1, y1 + offsetY);
          ctx.lineTo(x0, y0 + offsetY);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.moveTo(x0, y0 + offsetY);
          ctx.lineTo(x1, y1 + offsetY);
          ctx.stroke();

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x0, y0 + offsetY / 2);
          ctx.lineTo(x1, y1 + offsetY / 2);
          ctx.stroke();
          ctx.restore();

          drawLineMidpointText(
            (x0 + x1) / 2,
            (y0 + y1) / 2 + offsetY / 2,
            Math.atan2(y1 - y0, x1 - x0),
            -6
          );
          break;
        }
        case 'regression_trend': {
          if (!p1) break;
          const sIdx = Math.min(p0.index, p1.index);
          const eIdx = Math.max(p0.index, p1.index);
          const n = Math.max(2, eIdx - sIdx + 1);
          let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
          for (let i = 0; i < n; i++) {
            const c = displayCandles[sIdx + i];
            if (!c) continue;
            sumX += i;
            sumY += c.close;
            sumXY += i * c.close;
            sumX2 += i * i;
          }
          const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX || 1);
          const intercept = (sumY - slope * sumX) / n;
          let sqErr = 0;
          for (let i = 0; i < n; i++) {
            const c = displayCandles[sIdx + i];
            if (!c) continue;
            const pred = intercept + slope * i;
            sqErr += (c.close - pred) ** 2;
          }
          const std = Math.sqrt(sqErr / n) * 2;
          const rx0 = indexToX(sIdx);
          const rx1 = indexToX(eIdx);
          const ry0 = priceToY(intercept);
          const ry1 = priceToY(intercept + slope * (n - 1));
          const ry0Up = priceToY(intercept + std);
          const ry1Up = priceToY(intercept + slope * (n - 1) + std);
          const ry0Lo = priceToY(intercept - std);
          const ry1Lo = priceToY(intercept + slope * (n - 1) - std);

          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(rx0, ry0Up);
          ctx.lineTo(rx1, ry1Up);
          ctx.lineTo(rx1, ry1Lo);
          ctx.lineTo(rx0, ry0Lo);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(rx0, ry0Up);
          ctx.lineTo(rx1, ry1Up);
          ctx.moveTo(rx0, ry0Lo);
          ctx.lineTo(rx1, ry1Lo);
          ctx.stroke();

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(rx0, ry0);
          ctx.lineTo(rx1, ry1);
          ctx.stroke();
          ctx.restore();
          break;
        }
        case 'flat_top_bottom': {
          if (!p1) break;
          const flatY = p2 ? y2 : Math.min(y0, y1) - 40;
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1, flatY);
          ctx.lineTo(x0, flatY);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.moveTo(x0, flatY);
          ctx.lineTo(x1, flatY);
          ctx.stroke();
          break;
        }
        case 'disjoint_channel': {
          if (!p1) break;
          const dyBase = y1 - y0;
          const offsetY = p2 ? y2 - y0 : -50;
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1, y0 + offsetY - dyBase);
          ctx.lineTo(x0, y0 + offsetY);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.moveTo(x0, y0 + offsetY);
          ctx.lineTo(x1, y0 + offsetY - dyBase);
          ctx.stroke();
          break;
        }

        // --- CATEGORY C: PITCHFORKS ---
        case 'pitchfork':
        case 'schiff_pitchfork':
        case 'modified_schiff_pitchfork': {
          if (!p1) break;
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2;
          let origX = x0;
          let origY = y0;
          if (d.tool === 'schiff_pitchfork') {
            origY = (y0 + y1) / 2;
          } else if (d.tool === 'modified_schiff_pitchfork') {
            origX = (x0 + x1) / 2;
            origY = (y0 + y1) / 2;
          }
          const dx = midX - origX || 1;
          const dy = midY - origY;
          const extX = plotWidth;
          const slope = dy / dx;
          const endMidY = origY + slope * (extX - origX);
          const off1X = x1 - midX;
          const off1Y = y1 - midY;
          const off2X = x2 - midX;
          const off2Y = y2 - midY;

          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(extX + off1X, endMidY + off1Y);
          ctx.lineTo(extX + off2X, endMidY + off2Y);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(origX, origY);
          ctx.lineTo(extX, endMidY);
          ctx.moveTo(x1, y1);
          ctx.lineTo(extX + off1X, endMidY + off1Y);
          ctx.moveTo(x2, y2);
          ctx.lineTo(extX + off2X, endMidY + off2Y);
          ctx.stroke();
          break;
        }

        // --- CATEGORY D: FIBONACCI TOOLS ---
        case 'fibonacci': {
          if (!p1) break;
          const levels = d.fibLevels ?? DEFAULT_FIB_LEVELS;
          const xStart = Math.min(x0, x1);
          const xEnd = Math.max(x0, x1, xStart + 130);
          const diff = p1.price - p0.price;
          ctx.font = '10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';

          levels
            .filter((l) => l.enabled)
            .forEach((lvl) => {
              const lvlPrice = p1.price - diff * lvl.ratio;
              const y = priceToY(lvlPrice);
              ctx.strokeStyle = hexToRgba(lvl.color, alpha);
              ctx.beginPath();
              ctx.moveTo(xStart, y);
              ctx.lineTo(Math.min(plotWidth, xEnd), y);
              ctx.stroke();
              if (d.showLabels ?? true) {
                ctx.fillStyle = hexToRgba(lvl.color, alpha);
                ctx.fillText(
                  `${(lvl.ratio * 100).toFixed(1)}% (${formatPrice(lvlPrice, instrument.decimals)})`,
                  xStart + 4,
                  y - 2
                );
              }
            });
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = strokeColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
          ctx.restore();
          break;
        }
        case 'fib_extension': {
          if (!p1) break;
          const leg = p1.price - p0.price;
          const anchorPrice = p2 ? p2.price : p1.price;
          const anchorX = p2 ? x2 : x1;
          const xEnd = Math.min(plotWidth, Math.max(anchorX + 140, x1 + 80));
          const extRatios = [0, 0.382, 0.618, 1.0, 1.618, 2.618];
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          if (p2) ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.restore();
          ctx.font = '10px "IBM Plex Mono", monospace';
          extRatios.forEach((r) => {
            const p = anchorPrice + leg * r;
            const y = priceToY(p);
            ctx.beginPath();
            ctx.moveTo(anchorX, y);
            ctx.lineTo(xEnd, y);
            ctx.stroke();
            ctx.fillText(`${r.toFixed(3)} (${formatPrice(p, instrument.decimals)})`, anchorX + 4, y - 3);
          });
          break;
        }
        case 'fib_channel': {
          if (!p1) break;
          const offsetY = p2 ? y2 - y0 : -60;
          [0, 0.382, 0.5, 0.618, 1].forEach((r) => {
            ctx.beginPath();
            ctx.moveTo(x0, y0 + offsetY * r);
            ctx.lineTo(x1, y1 + offsetY * r);
            ctx.stroke();
          });
          break;
        }
        case 'fib_time_zone':
        case 'trend_fib_time': {
          const span = Math.max(1, Math.abs(x1 - x0) || slotW * 3);
          const seq = [0, 1, 2, 3, 5, 8, 13, 21, 34];
          ctx.font = '10px "IBM Plex Mono", monospace';
          seq.forEach((f) => {
            const fx = x0 + f * span;
            if (fx > plotWidth) return;
            ctx.beginPath();
            ctx.moveTo(fx, topPad);
            ctx.lineTo(fx, topPad + mainPaneHeight);
            ctx.stroke();
            ctx.fillText(String(f), fx + 3, topPad + 14);
          });
          break;
        }
        case 'fib_speed_resistance':
        case 'fib_fan': {
          if (!p1) break;
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
          ctx.restore();
          [0.382, 0.5, 0.618].forEach((r) => {
            const targetY = y0 + (y1 - y0) * r;
            const slope = (targetY - y0) / (x1 - x0 || 1);
            const extX = x1 >= x0 ? plotWidth : 0;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(extX, y0 + slope * (extX - x0));
            ctx.stroke();
          });
          break;
        }
        case 'fib_circles': {
          if (!p1) break;
          const rad = Math.max(8, Math.hypot(x1 - x0, y1 - y0));
          [0.382, 0.5, 0.618, 1, 1.618].forEach((r) => {
            ctx.beginPath();
            ctx.arc(x0, y0, rad * r, 0, Math.PI * 2);
            ctx.stroke();
          });
          break;
        }
        case 'fib_spirals': {
          if (!p1) break;
          const maxR = Math.max(20, Math.hypot(x1 - x0, y1 - y0));
          ctx.beginPath();
          for (let a = 0; a <= Math.PI * 6; a += 0.1) {
            const r = (a / (Math.PI * 6)) * maxR;
            const sx = x0 + Math.cos(a) * r;
            const sy = y0 + Math.sin(a) * r;
            if (a === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
          break;
        }
        case 'fib_wedge': {
          if (!p1) break;
          const rad = Math.max(12, Math.hypot(x1 - x0, y1 - y0));
          const baseAng = Math.atan2(y1 - y0, x1 - x0);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 + Math.cos(baseAng + 0.6) * rad, y0 + Math.sin(baseAng + 0.6) * rad);
          ctx.stroke();
          [0.382, 0.618, 1].forEach((r) => {
            ctx.beginPath();
            ctx.arc(x0, y0, rad * r, baseAng, baseAng + 0.6);
            ctx.stroke();
          });
          break;
        }

        // --- CATEGORY E: GANN TOOLS ---
        case 'gann_box':
        case 'gann_square':
        case 'gann_square_fixed': {
          if (!p1) break;
          const gx = Math.min(x0, x1);
          const gy = Math.min(y0, y1);
          const gw = Math.abs(x1 - x0);
          const gh = d.tool === 'gann_square_fixed' ? gw : Math.abs(y1 - y0);
          ctx.fillStyle = fillColor;
          ctx.fillRect(gx, gy, gw, gh);
          ctx.strokeRect(gx, gy, gw, gh);
          [0.25, 0.5, 0.75].forEach((r) => {
            ctx.beginPath();
            ctx.moveTo(gx, gy + gh * r);
            ctx.lineTo(gx + gw, gy + gh * r);
            ctx.moveTo(gx + gw * r, gy);
            ctx.lineTo(gx + gw * r, gy + gh);
            ctx.stroke();
          });
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.lineTo(gx + gw, gy + gh);
          ctx.moveTo(gx, gy + gh);
          ctx.lineTo(gx + gw, gy);
          ctx.stroke();
          break;
        }

        // --- CATEGORY F: FORECASTING (INDEPENDENT TP/SL/ENTRY + TWO-TONE CANDLE REACH) ---
        case 'long_position':
        case 'short_position': {
          const pos = resolvePositionData(d);
          if (!pos) break;
          const isLongPos = d.tool === 'long_position';
          const left = indexToX(pos.startIndex);
          const right = Math.max(left + 20, indexToX(pos.endIndex));
          const width = right - left;
          const entryY = priceToY(pos.entryPrice);
          const tpY = priceToY(pos.takeProfit);
          const slY = priceToY(pos.stopLoss);

          // TradingView Two-Tone Shading:
          // 1) Soft translucent base fill (~14% opacity) across the full projected target/stop zones
          const baseZoneAlpha = Math.max(0.12, Math.min(0.18, alpha * 0.15));
          const boldReachAlpha = Math.max(0.32, Math.min(0.42, alpha * 0.36));

          const tpTop = Math.min(entryY, tpY);
          const tpHeight = Math.abs(tpY - entryY);
          ctx.fillStyle = hexToRgba(pos.profitColor, baseZoneAlpha);
          ctx.fillRect(left, tpTop, width, tpHeight);

          const slTop = Math.min(entryY, slY);
          const slHeight = Math.abs(slY - entryY);
          ctx.fillStyle = hexToRgba(pos.lossColor, baseZoneAlpha);
          ctx.fillRect(left, slTop, width, slHeight);

          // 2) Live candle-driven bold fill & diagonal trajectory (exact TradingView behavior):
          //    - Trade activates ONLY when a candle at or after the box's left edge touches entryPrice.
          //    - Dashed diagonal starts at that entry-touch candle (entryX, entryY) and ends where
          //      TP or SL is first hit (or at the latest candle close if neither is hit).
          //    - Darker shading fills the exact rectangle between (entryX, entryY) and (exitX, exitY).
          //    - If price never touches entry, NO diagonal line and NO darker shading are drawn.
          const reach = computePositionCandleReach(isLongPos, pos, displayCandlesLocal);

          const entryTouchX = reach.entered
            ? Math.max(left, Math.min(right, indexToX(reach.entryIndex)))
            : left;
          const exitTouchX = reach.entered
            ? Math.max(entryTouchX, Math.min(right, indexToX(reach.exitIndex)))
            : left;

          if (reach.entered) {
            const clampedExitPrice = isLongPos
              ? Math.max(pos.stopLoss, Math.min(pos.takeProfit, reach.exitPrice))
              : Math.max(pos.takeProfit, Math.min(pos.stopLoss, reach.exitPrice));
            const exitY = priceToY(clampedExitPrice);
            const isFavorable = isLongPos
              ? clampedExitPrice >= pos.entryPrice
              : clampedExitPrice <= pos.entryPrice;

            const boldTop = Math.min(entryY, exitY);
            const boldH = Math.abs(exitY - entryY);
            const boldW = Math.max(2, exitTouchX - entryTouchX);
            if (boldH > 0.5) {
              ctx.fillStyle = hexToRgba(
                isFavorable ? pos.profitColor : pos.lossColor,
                boldReachAlpha
              );
              ctx.fillRect(entryTouchX, boldTop, boldW, boldH);
            }
          }

          // Profit & Loss zone borders
          ctx.lineWidth = isSelected || isHovered ? 1.25 : 1;
          ctx.strokeStyle = hexToRgba(pos.profitColor, isHovered || isSelected ? 0.8 : 0.45);
          ctx.strokeRect(left, tpTop, width, tpHeight);
          ctx.strokeStyle = hexToRgba(pos.lossColor, isHovered || isSelected ? 0.8 : 0.45);
          ctx.strokeRect(left, slTop, width, slHeight);

          // Single clean dashed diagonal strictly from entry-touch candle to TP/SL hit or latest price
          if (reach.entered) {
            const clampedExitPrice = isLongPos
              ? Math.max(pos.stopLoss, Math.min(pos.takeProfit, reach.exitPrice))
              : Math.max(pos.takeProfit, Math.min(pos.stopLoss, reach.exitPrice));
            const exitY = priceToY(clampedExitPrice);
            if (Math.hypot(exitTouchX - entryTouchX, exitY - entryY) > 1.5) {
              ctx.save();
              ctx.setLineDash([4, 4]);
              ctx.strokeStyle =
                effectiveChartTheme === 'light'
                  ? 'rgba(120, 123, 134, 0.82)'
                  : 'rgba(178, 181, 190, 0.78)';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(entryTouchX, entryY);
              ctx.lineTo(exitTouchX, exitY);
              ctx.stroke();
              ctx.restore();
            }
          }

          // Crisp Entry Horizontal Line
          ctx.strokeStyle = hexToRgba(pos.entryColor, alpha);
          ctx.lineWidth = Math.max(1.5, d.lineWidth || 1.5);
          ctx.beginPath();
          ctx.moveTo(left, entryY);
          ctx.lineTo(right, entryY);
          ctx.stroke();

          // TradingView-style inline Target / Entry / Stop pills:
          // Shown only when selected (or when `alwaysShowStats` is checked in Style settings)
          if (isSelected || pos.alwaysShowStats) {
            const metrics = computePositionMetrics(isLongPos, pos, instrument);
            const centerX = left + width / 2;
            const compact = Boolean(pos.compactStats);

            const drawMultilineBanner = (
              lines: string[],
              cx: number,
              cy: number,
              bgColor: string,
              textColor = '#FFFFFF'
            ) => {
              ctx.save();
              ctx.font = '600 10.5px "Inter", -apple-system, sans-serif';
              const maxLineW = Math.max(...lines.map((ln) => ctx.measureText(ln).width));
              const padX = 10;
              const padY = 5;
              const lineH = 14;
              const tw = maxLineW + padX * 2;
              const bh = lines.length * lineH + padY * 2;
              const bx = Math.max(4, Math.min(plotWidth - tw - 4, cx - tw / 2));
              const by = Math.max(topPad + 2, Math.min(topPad + mainPaneHeight - bh - 2, cy - bh / 2));
              ctx.fillStyle = bgColor;
              ctx.beginPath();
              ctx.roundRect(bx, by, tw, bh, 4);
              ctx.fill();
              ctx.fillStyle = textColor;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              lines.forEach((ln, idx) => {
                ctx.fillText(ln, bx + tw / 2, by + padY + lineH * idx + lineH / 2);
              });
              ctx.restore();
            };

            const riskPct = pos.entryPrice > 0 ? (metrics.riskDistance / pos.entryPrice) * 100 : 0;
            const rewardPct = pos.entryPrice > 0 ? (metrics.rewardDistance / pos.entryPrice) * 100 : 0;
            const markPrice = reach.hasCandles
              ? reach.exitPrice
              : displayCandles[displayCandles.length - 1]?.close ?? instrument.price;
            const pnlRaw =
              (isLongPos ? markPrice - pos.entryPrice : pos.entryPrice - markPrice) * pos.positionSize;
            const pnlLabel = reach.outcome === 'open' ? 'Open P&L' : 'Closed P&L';
            const pnlStr = `${pnlRaw >= 0 ? '+' : '-'}${Math.abs(pnlRaw).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`;

            const stopLines = compact
              ? [
                  `${formatPrice(metrics.riskDistance, instrument.decimals)} (${riskPct.toFixed(2)}%) ${formatMetricNumber(metrics.riskPips)}`,
                ]
              : [
                  `Stop: ${formatPrice(metrics.riskDistance, instrument.decimals)} (${riskPct.toFixed(2)}%) ${formatMetricNumber(metrics.riskPips)}`,
                ];
            const targetLines = compact
              ? [
                  `${formatPrice(metrics.rewardDistance, instrument.decimals)} (${rewardPct.toFixed(2)}%) ${formatMetricNumber(metrics.rewardPips)}`,
                ]
              : [
                  `Target: ${formatPrice(metrics.rewardDistance, instrument.decimals)} (${rewardPct.toFixed(2)}%) ${formatMetricNumber(metrics.rewardPips)}`,
                ];
            const entryLines = compact
              ? [`R/R: ${metrics.rrRatio.toFixed(2)} · ${pnlStr}`]
              : [
                  `${pnlLabel}: ${pnlStr}, Qty: ${pos.positionSize}`,
                  `Risk/reward ratio: ${metrics.rrRatio.toFixed(2)}`,
                ];

            const slBannerY = isLongPos ? slY + 15 : slY - 15;
            const tpBannerY = isLongPos ? tpY - 15 : tpY + 15;
            const entryBannerOffset = entryLines.length > 1 ? 21 : 14;
            drawMultilineBanner(stopLines, centerX, slBannerY, pos.lossColor);
            drawMultilineBanner(
              entryLines,
              centerX,
              entryY + (isLongPos ? -entryBannerOffset : entryBannerOffset),
              pos.entryColor
            );
            drawMultilineBanner(targetLines, centerX, tpBannerY, pos.profitColor);
          }
          break;
        }
        case 'bar_pattern': {
          if (!p1) break;
          const sIdx = Math.min(p0.index, p1.index);
          const eIdx = Math.max(p0.index, p1.index);
          const count = Math.max(2, eIdx - sIdx + 1);
          const baseOpen = displayCandles[sIdx]?.open || p0.price;
          const anchorEndX = eIdx + 2;
          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.fillStyle = fillColor;
          for (let k = 0; k < count; k++) {
            const c = displayCandles[sIdx + k];
            if (!c) continue;
            const px = indexToX(anchorEndX + k);
            if (px > plotWidth) break;
            const dyOpen = priceToY(c.open) - priceToY(baseOpen);
            const dyClose = priceToY(c.close) - priceToY(baseOpen);
            const dyHigh = priceToY(c.high) - priceToY(baseOpen);
            const dyLow = priceToY(c.low) - priceToY(baseOpen);
            ctx.beginPath();
            ctx.moveTo(px, y1 + dyHigh);
            ctx.lineTo(px, y1 + dyLow);
            ctx.stroke();
            ctx.fillRect(px - candleW * 0.4, y1 + Math.min(dyOpen, dyClose), candleW * 0.8, Math.max(2, Math.abs(dyClose - dyOpen)));
          }
          ctx.restore();
          break;
        }
        case 'ghost_feed': {
          if (!p1) break;
          const steps = Math.max(4, Math.min(20, Math.abs(p1.index - p0.index) || 8));
          for (let k = 0; k <= steps; k++) {
            const t = k / steps;
            const gx = x0 + (x1 - x0) * t;
            const wave = Math.sin(k * 1.4) * 14;
            const gy = y0 + (y1 - y0) * t + wave;
            ctx.fillStyle = k % 2 === 0 ? 'rgba(8,153,129,0.4)' : 'rgba(242,54,69,0.4)';
            ctx.fillRect(gx - 3, gy - 7, 6, 14);
          }
          break;
        }
        case 'projection': {
          if (!p1) break;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(x1, y1, p2 ? x2 : x1 + 40, p2 ? y2 : y1);
          ctx.stroke();
          if (p2) drawArrowHead(x1, y1, x2, y2, strokeColor);
          break;
        }

        // --- CATEGORY G: VOLUME-BASED TOOLS ---
        case 'anchored_vwap': {
          let cumPV = 0;
          let cumV = 0;
          ctx.beginPath();
          let started = false;
          for (let i = p0.index; i < displayCandles.length; i++) {
            const c = displayCandles[i];
            if (!c) continue;
            const tp = (c.high + c.low + c.close) / 3;
            cumPV += tp * c.volume;
            cumV += c.volume;
            const vwap = cumPV / (cumV || 1);
            if (i >= startIndex && i < endIndex) {
              const vx = indexToX(i);
              const vy = priceToY(vwap);
              if (!started) {
                ctx.moveTo(vx, vy);
                started = true;
              } else ctx.lineTo(vx, vy);
            }
          }
          ctx.stroke();
          drawLabelPill('AVWAP', x0 + 4, y0 - 18, d.color);
          break;
        }
        case 'fixed_range_vp':
        case 'anchored_vp': {
          const sIdx = p0.index;
          const eIdx = d.tool === 'fixed_range_vp' && p1 ? Math.max(sIdx + 1, p1.index) : displayCandles.length - 1;
          const leftIdx = Math.min(sIdx, eIdx);
          const rightIdx = Math.max(sIdx, eIdx);
          const buckets = 18;
          let lo = Infinity;
          let hi = -Infinity;
          for (let i = leftIdx; i <= rightIdx; i++) {
            const c = displayCandles[i];
            if (!c) continue;
            lo = Math.min(lo, c.low);
            hi = Math.max(hi, c.high);
          }
          if (!Number.isFinite(lo) || hi <= lo) break;
          const vols = new Array(buckets).fill(0);
          for (let i = leftIdx; i <= rightIdx; i++) {
            const c = displayCandles[i];
            if (!c) continue;
            const b = Math.min(buckets - 1, Math.floor(((c.close - lo) / (hi - lo)) * buckets));
            vols[b] += c.volume;
          }
          const maxV = Math.max(...vols, 1);
          const pocIdx = vols.indexOf(maxV);
          const boxLeft = indexToX(leftIdx);
          const boxRight = indexToX(rightIdx);
          const profileW = Math.max(48, Math.min(140, (boxRight - boxLeft) * 0.55));
          const topY = priceToY(hi);
          const botY = priceToY(lo);
          const rowH = Math.max(2, (botY - topY) / buckets);

          vols.forEach((v, b) => {
            const y = botY - (b + 1) * rowH;
            const w = (v / maxV) * profileW;
            ctx.fillStyle = b === pocIdx ? 'rgba(240, 185, 11, 0.72)' : hexToRgba(d.color, 0.35);
            ctx.fillRect(boxLeft, y, w, Math.max(1.5, rowH - 1));
          });
          const pocY = botY - (pocIdx + 0.5) * rowH;
          ctx.strokeStyle = '#F0B90B';
          ctx.beginPath();
          ctx.moveTo(boxLeft, pocY);
          ctx.lineTo(Math.max(boxRight, boxLeft + profileW), pocY);
          ctx.stroke();
          break;
        }

        // --- CATEGORY H: MEASUREMENT TOOLS (TRADINGVIEW DIRECTIONAL ARROWS) ---
        case 'price_range':
        case 'date_range':
        case 'date_price_range':
        case 'measure': {
          if (!p1) break;
          const delta = p1.price - p0.price;
          const pct = (delta / (p0.price || 1)) * 100;
          const bars = Math.abs(p1.index - p0.index);
          const meta = getInstrumentTickMeta(instrument);
          const pips = Math.abs(delta) / meta.pipSize;
          const duration = formatMeasurementDuration(
            displayCandles[p0.index]?.time,
            displayCandles[p1.index]?.time,
            bars,
            timeframe
          );

          const minX = Math.min(x0, x1);
          const maxX = Math.max(x0, x1);
          const minY = Math.min(y0, y1);
          const maxY = Math.max(y0, y1);
          const spanW = Math.max(24, maxX - minX);
          const spanH = Math.max(16, maxY - minY);
          const midX = (x0 + x1) / 2;
          const midY = (y0 + y1) / 2;

          // TradingView blue tint for Price Range / Date Range; directional up/down tint for Measure
          const accentColor =
            d.tool === 'measure'
              ? delta >= 0
                ? '#2962FF'
                : '#F23645'
              : d.color || '#2962FF';
          const tintFill = hexToRgba(d.fillColor || accentColor, d.fillOpacity ?? 0.12);
          const lineStroke = hexToRgba(accentColor, alpha);

          const drawMeasurementCallout = (lines: string[], cx: number, cy: number) => {
            ctx.save();
            ctx.setLineDash([]);
            ctx.font = '600 11px "IBM Plex Mono", monospace';
            const maxLineW = Math.max(...lines.map((ln) => ctx.measureText(ln).width));
            const padX = 10;
            const padY = 5;
            const lineH = 15;
            const boxW = maxLineW + padX * 2;
            const boxH = lines.length * lineH + padY * 2 - 2;
            const bx = Math.max(4, Math.min(plotWidth - boxW - 4, cx - boxW / 2));
            const by = Math.max(
              topPad + 4,
              Math.min(topPad + mainPaneHeight - boxH - 4, cy - boxH / 2)
            );
            ctx.fillStyle = accentColor;
            ctx.beginPath();
            ctx.roundRect(bx, by, boxW, boxH, 4);
            ctx.fill();
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            lines.forEach((ln, idx) => {
              ctx.fillText(ln, bx + boxW / 2, by + padY + lineH * idx + lineH / 2 - 1);
            });
            ctx.restore();
          };

          const drawCrispArrowhead = (
            fromX: number,
            fromY: number,
            toX: number,
            toY: number,
            headLen = 8
          ) => {
            const ang = Math.atan2(toY - fromY, toX - fromX);
            ctx.save();
            ctx.setLineDash([]);
            ctx.strokeStyle = lineStroke;
            ctx.lineWidth = Math.max(1.5, d.lineWidth || 1.5);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(
              toX - headLen * Math.cos(ang - Math.PI / 6),
              toY - headLen * Math.sin(ang - Math.PI / 6)
            );
            ctx.lineTo(toX, toY);
            ctx.lineTo(
              toX - headLen * Math.cos(ang + Math.PI / 6),
              toY - headLen * Math.sin(ang + Math.PI / 6)
            );
            ctx.stroke();
            ctx.restore();
          };

          const priceLineText = `${delta >= 0 ? '+' : ''}${formatPrice(delta, instrument.decimals)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) ${formatMetricNumber(pips)}`;
          const timeLineText = `${bars} bars, ${duration}`;

          if (d.tool === 'price_range') {
            const leftEdge = maxX - minX < 12 ? midX - 18 : minX;
            const rightEdge = maxX - minX < 12 ? midX + 18 : maxX;

            // Soft translucent tint between the two horizontal price boundaries
            ctx.fillStyle = tintFill;
            ctx.fillRect(leftEdge, minY, rightEdge - leftEdge, maxY - minY);

            // Top and bottom horizontal boundary lines
            ctx.strokeStyle = lineStroke;
            ctx.lineWidth = Math.max(1.25, d.lineWidth || 1.5);
            ctx.beginPath();
            ctx.moveTo(leftEdge, y0);
            ctx.lineTo(rightEdge, y0);
            ctx.moveTo(leftEdge, y1);
            ctx.lineTo(rightEdge, y1);
            ctx.stroke();

            // Centered vertical directional arrow from point 1 price to point 2 price
            ctx.beginPath();
            ctx.moveTo(midX, y0);
            ctx.lineTo(midX, y1);
            ctx.stroke();
            if (Math.abs(y1 - y0) > 4) {
              drawCrispArrowhead(midX, y0, midX, y1, 8);
            }

            // Floating callout pill above (if pointing up) or below (if pointing down)
            const calloutY = y1 <= y0 ? minY - 18 : maxY + 18;
            drawMeasurementCallout([priceLineText], midX, calloutY);
          } else if (d.tool === 'date_range') {
            const topEdge = maxY - minY < 12 ? midY - 18 : minY;
            const botEdge = maxY - minY < 12 ? midY + 18 : maxY;

            // Soft translucent tint between the two vertical time boundaries
            ctx.fillStyle = tintFill;
            ctx.fillRect(minX, topEdge, maxX - minX, botEdge - topEdge);

            // Left and right vertical boundary lines
            ctx.strokeStyle = lineStroke;
            ctx.lineWidth = Math.max(1.25, d.lineWidth || 1.5);
            ctx.beginPath();
            ctx.moveTo(x0, topEdge);
            ctx.lineTo(x0, botEdge);
            ctx.moveTo(x1, topEdge);
            ctx.lineTo(x1, botEdge);
            ctx.stroke();

            // Centered horizontal directional arrow from point 1 time to point 2 time
            ctx.beginPath();
            ctx.moveTo(x0, midY);
            ctx.lineTo(x1, midY);
            ctx.stroke();
            if (Math.abs(x1 - x0) > 4) {
              drawCrispArrowhead(x0, midY, x1, midY, 8);
            }

            // Floating callout pill below/above the date range
            const calloutY = botEdge + 18 < topPad + mainPaneHeight ? botEdge + 18 : topEdge - 18;
            drawMeasurementCallout([timeLineText], midX, calloutY);
          } else {
            // Date and Price Range / Measure: combined vertical price arrow + horizontal time arrow
            ctx.fillStyle = tintFill;
            ctx.fillRect(minX, minY, spanW, spanH);

            // Subtle perimeter hairlines
            ctx.save();
            ctx.strokeStyle = hexToRgba(accentColor, 0.35);
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
            ctx.restore();

            // Vertical price arrow (centered horizontally) + Horizontal time arrow (centered vertically)
            ctx.strokeStyle = lineStroke;
            ctx.lineWidth = Math.max(1.25, d.lineWidth || 1.5);
            ctx.beginPath();
            ctx.moveTo(midX, y0);
            ctx.lineTo(midX, y1);
            ctx.moveTo(x0, midY);
            ctx.lineTo(x1, midY);
            ctx.stroke();

            if (Math.abs(y1 - y0) > 4) {
              drawCrispArrowhead(midX, y0, midX, y1, 8);
            }
            if (Math.abs(x1 - x0) > 4) {
              drawCrispArrowhead(x0, midY, x1, midY, 8);
            }

            // Two-line TradingView floating callout pill
            const calloutY = y1 <= y0 ? minY - 24 : maxY + 24;
            drawMeasurementCallout([priceLineText, timeLineText], midX, calloutY);
          }
          break;
        }

        // --- CATEGORY I: GEOMETRIC SHAPES ---
        case 'brush':
        case 'highlighter': {
          if (d.points.length < 2) break;
          ctx.save();
          if (d.tool === 'highlighter') {
            ctx.lineWidth = Math.max(10, (d.lineWidth || 2) * 5);
            ctx.strokeStyle = hexToRgba(d.color, 0.28);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
          }
          ctx.beginPath();
          d.points.forEach((pt, idx) => {
            const px = pointToX(pt);
            const py = priceToY(pt.price);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
          ctx.restore();
          break;
        }
        case 'arrow':
        case 'arrow_marker': {
          if (!p1) break;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
          drawArrowHead(x0, y0, x1, y1, strokeColor, d.tool === 'arrow_marker' ? 12 : 9);
          break;
        }
        case 'arrow_up': {
          drawArrowHead(x0, y0 + 20, x0, y0, strokeColor, 12);
          ctx.beginPath();
          ctx.moveTo(x0, y0 + 18);
          ctx.lineTo(x0, y0 + 6);
          ctx.stroke();
          break;
        }
        case 'arrow_down': {
          drawArrowHead(x0, y0 - 20, x0, y0, strokeColor, 12);
          ctx.beginPath();
          ctx.moveTo(x0, y0 - 18);
          ctx.lineTo(x0, y0 - 6);
          ctx.stroke();
          break;
        }
        case 'rectangle': {
          if (!p1) break;
          const rawLeft = Math.min(x0, x1);
          const rawRight = Math.max(x0, x1);
          const rx = d.extendLeft ? 0 : rawLeft;
          const rxRight = d.extendRight ? plotWidth : rawRight;
          const ry = Math.min(y0, y1);
          const rw = Math.max(0, rxRight - rx);
          const rh = Math.abs(y1 - y0);

          if (d.showBackground !== false) {
            ctx.fillStyle = fillColor;
            ctx.fillRect(rx, ry, rw, rh);
          }

          if (d.showBorder !== false) {
            ctx.beginPath();
            // Always draw top and bottom edges across extended width
            ctx.moveTo(rx, ry);
            ctx.lineTo(rxRight, ry);
            ctx.moveTo(rx, ry + rh);
            ctx.lineTo(rxRight, ry + rh);
            // Draw left/right vertical borders only if not extended to that chart edge
            if (!d.extendLeft) {
              ctx.moveTo(rx, ry);
              ctx.lineTo(rx, ry + rh);
            }
            if (!d.extendRight) {
              ctx.moveTo(rxRight, ry);
              ctx.lineTo(rxRight, ry + rh);
            }
            ctx.stroke();
          }

          // Optional TradingView horizontal Middle Line across rectangle vertical center
          if (d.showMiddleLine) {
            ctx.save();
            const midY = ry + rh / 2;
            ctx.strokeStyle = hexToRgba(d.middleLineColor || d.color, alpha);
            ctx.lineWidth = d.middleLineWidth || 1;
            applyLineStyle(ctx, d.middleLineStyle || 'dashed');
            ctx.beginPath();
            ctx.moveTo(rx, midY);
            ctx.lineTo(rxRight, midY);
            ctx.stroke();
            ctx.restore();
          }

          drawRectInlineText(rawLeft, ry, Math.max(1, rawRight - rawLeft), rh);
          break;
        }
        case 'rotated_rectangle': {
          if (!p1) break;
          const vx = x1 - x0;
          const vy = y1 - y0;
          const len = Math.hypot(vx, vy) || 1;
          const nx = -vy / len;
          const ny = vx / len;
          const proj = p2 ? (x2 - x0) * nx + (y2 - y0) * ny : 45;
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x1 + nx * proj, y1 + ny * proj);
          ctx.lineTo(x0 + nx * proj, y0 + ny * proj);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          drawLineMidpointText(
            (x0 + x1) / 2 + (nx * proj) / 2,
            (y0 + y1) / 2 + (ny * proj) / 2,
            Math.atan2(vy, vx),
            4
          );
          break;
        }
        case 'circle': {
          if (!p1) break;
          const r = Math.max(6, Math.hypot(x1 - x0, y1 - y0));
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.arc(x0, y0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          break;
        }
        case 'ellipse': {
          if (!p1) break;
          const cx = (x0 + x1) / 2;
          const cy = (y0 + y1) / 2;
          const rx = Math.max(8, Math.abs(x1 - x0) / 2);
          const ry = Math.max(8, Math.abs(y1 - y0) / 2);
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          break;
        }
        case 'triangle': {
          if (!p1) break;
          ctx.fillStyle = fillColor;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(p2 ? x2 : x0, p2 ? y2 : y1);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          break;
        }
        case 'arc': {
          if (!p1) break;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(p2 ? x2 : (x0 + x1) / 2, p2 ? y2 : Math.min(y0, y1) - 50, x1, y1);
          ctx.stroke();
          break;
        }
        case 'path':
        case 'polyline': {
          if (d.points.length < 2) break;
          ctx.beginPath();
          d.points.forEach((pt, idx) => {
            const px = pointToX(pt);
            const py = priceToY(pt.price);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          if (d.tool === 'polyline') {
            ctx.closePath();
            ctx.fillStyle = fillColor;
            ctx.fill();
          }
          ctx.stroke();
          if (d.tool === 'path') {
            const prevPt = d.points[d.points.length - 2];
            const lastPt = d.points[d.points.length - 1];
            drawArrowHead(pointToX(prevPt), priceToY(prevPt.price), pointToX(lastPt), priceToY(lastPt.price), strokeColor);
          }
          break;
        }

        // --- CATEGORY J: ANNOTATIONS ---
        case 'text': {
          const fSize = d.fontSize || 12;
          const fFamily = d.fontFamily || 'Inter';
          ctx.font = `600 ${fSize}px "${fFamily}", sans-serif`;
          ctx.textAlign = d.textAlign || 'left';
          ctx.textBaseline = 'top';
          const content = d.text || 'Text';
          if (d.backgroundColor) {
            const tw = ctx.measureText(content).width + 12;
            const bx =
              ctx.textAlign === 'center'
                ? x0 - tw / 2
                : ctx.textAlign === 'right'
                ? x0 - tw
                : x0 - 4;
            ctx.fillStyle = hexToRgba(d.backgroundColor, alpha);
            ctx.fillRect(bx, y0 - 2, tw, fSize + 8);
            if (d.borderColor) {
              ctx.strokeStyle = hexToRgba(d.borderColor, alpha);
              ctx.strokeRect(bx, y0 - 2, tw, fSize + 8);
            }
          }
          ctx.fillStyle = hexToRgba(d.textColor || d.color, alpha);
          ctx.fillText(content, x0, y0 + 2);
          break;
        }
        case 'note':
        case 'comment':
        case 'signpost': {
          const msg = d.text || (d.tool === 'note' ? 'Note' : d.tool === 'comment' ? 'Comment' : 'Signpost');
          drawLabelPill(
            msg,
            x0,
            y0 - 10,
            d.backgroundColor || d.color,
            d.textColor || '#FFFFFF'
          );
          break;
        }
        case 'price_label': {
          drawLabelPill(
            `${formatPrice(p0.price, instrument.decimals)}`,
            x0 + 6,
            y0 - 9,
            d.backgroundColor || d.color,
            d.textColor || '#FFFFFF'
          );
          ctx.beginPath();
          ctx.arc(x0, y0, 3.5, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'price_note':
        case 'callout': {
          const bx = p1 ? x1 : x0 + 28;
          const by = p1 ? y1 : y0 - 28;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(bx, by);
          ctx.stroke();
          const label =
            d.tool === 'price_note'
              ? `${formatPrice(p0.price, instrument.decimals)}${d.text ? ` · ${d.text}` : ''}`
              : d.text || 'Callout';
          drawLabelPill(
            label,
            bx,
            by - 9,
            d.backgroundColor || d.color,
            d.textColor || '#FFFFFF'
          );
          break;
        }
        case 'pin':
        case 'flag_mark': {
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0, y0 - 18);
          ctx.stroke();
          if (d.tool === 'flag_mark') {
            ctx.beginPath();
            ctx.moveTo(x0, y0 - 18);
            ctx.lineTo(x0 + 13, y0 - 13);
            ctx.lineTo(x0, y0 - 8);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(x0, y0 - 20, 5, 0, Math.PI * 2);
            ctx.fill();
          }
          break;
        }
        case 'table': {
          const rows = d.tableRows ?? [
            ['Level', formatPrice(p0.price, instrument.decimals)],
            ['Status', 'Active'],
          ];
          const cellW = 74;
          const cellH = 18;
          const totalW = cellW * (rows[0]?.length || 2);
          const totalH = cellH * rows.length;
          ctx.fillStyle = d.backgroundColor || palette.cardBg;
          ctx.fillRect(x0, y0, totalW, totalH);
          ctx.strokeStyle = d.borderColor || strokeColor;
          ctx.strokeRect(x0, y0, totalW, totalH);
          ctx.font = `${d.fontSize ? Math.min(13, d.fontSize) : 10}px "${d.fontFamily || 'IBM Plex Mono'}", monospace`;
          ctx.textAlign = d.textAlign || 'left';
          ctx.textBaseline = 'middle';
          rows.forEach((row, rIdx) => {
            row.forEach((cell, cIdx) => {
              const cx = x0 + cIdx * cellW;
              const cy = y0 + rIdx * cellH;
              ctx.strokeRect(cx, cy, cellW, cellH);
              ctx.fillStyle = d.textColor || palette.cardText;
              const tx =
                ctx.textAlign === 'center'
                  ? cx + cellW / 2
                  : ctx.textAlign === 'right'
                  ? cx + cellW - 5
                  : cx + 5;
              ctx.fillText(cell.slice(0, 11), tx, cy + cellH / 2);
            });
          });
          break;
        }
        case 'image': {
          ctx.fillStyle = d.backgroundColor || palette.cardBg;
          ctx.fillRect(x0, y0, 96, 54);
          ctx.strokeStyle = d.borderColor || strokeColor;
          ctx.strokeRect(x0, y0, 96, 54);
          ctx.font = `${d.fontSize || 10}px "${d.fontFamily || 'Plus Jakarta Sans'}", sans-serif`;
          ctx.fillStyle = d.textColor || palette.cardText;
          ctx.fillText(d.text || 'Chart Snapshot', x0 + 8, y0 + 28);
          break;
        }
      }

      // Draw crisp small round handles strictly when a drawing is hovered or selected
      if ((isSelected || isHovered) && !isDraft) {
        ctx.setLineDash([]);
        if ((d.tool === 'long_position' || d.tool === 'short_position') && 'id' in d && d.id) {
          const pos = resolvePositionData(d);
          if (pos) {
            const handles = getPositionHandles(d as ChartDrawing);
            handles.forEach((h) => {
              const isHandleActive =
                (hoveredHandle?.drawingId === d.id && hoveredHandle?.handle === h.handle) ||
                (dragState?.mode === 'position_handle' &&
                  dragState.drawingId === d.id &&
                  dragState.handle === h.handle);
              const accent =
                h.handle === 'tp'
                  ? pos.profitColor
                  : h.handle === 'sl'
                  ? pos.lossColor
                  : '#2962FF';
              const radius = isHandleActive ? 5 : 4;

              ctx.fillStyle = '#FFFFFF';
              ctx.strokeStyle = accent;
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(h.x, h.y, radius, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            });
          }
        } else if (d.tool === 'rectangle' && p1) {
          // Small round handles at corners and edge midpoints
          const rectHandles = getRectangleHandles(x0, y0, x1, y1);
          rectHandles.forEach((h) => {
            const isHandleActive =
              ('id' in d &&
                hoveredHandle?.drawingId === d.id &&
                hoveredHandle?.handle === h.handle) ||
              (dragState?.mode === 'rect_handle' &&
                'id' in d &&
                dragState.drawingId === d.id &&
                dragState.handle === h.handle);
            const r = isHandleActive ? 5 : 4;
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#2962FF';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        } else {
          d.points.forEach((pt, pIdx) => {
            const ax = pointToX(pt);
            const ay = priceToY(pt.price);
            const isHandleActive =
              ('id' in d &&
                hoveredHandle?.drawingId === d.id &&
                hoveredHandle?.handle === pIdx) ||
              (dragState?.mode === 'anchor' &&
                'id' in d &&
                dragState.drawingId === d.id &&
                dragState.pointIndex === pIdx);
            const r = isHandleActive ? 5 : 4;
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#2962FF';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(ax, ay, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        }
      }

      ctx.restore();
    };

    selectedLabelHitRef.current = null;
    if (!hideAllDrawings) {
      drawings.forEach((d) => {
        if (!isDrawingVisibleOnTimeframe(d, timeframe)) return;
        renderDrawing(
          d,
          d.id === selectedDrawingId,
          d.id === hoveredDrawingId,
          false
        );
      });
    }

    // Pending Multi-Point Draft Preview (supports Shift angle snapping to 0° / 45° / 90°)
    if (pendingPoints.length > 0 && hoverPos && activeTool !== 'cursor') {
      const def = getDrawingToolDef(activeTool);
      const tplCfg = getDefaultConfigForTool(activeTool, templates, effectiveChartTheme);
      const hoverPt =
        pendingPoints.length === 1
          ? applyShiftConstraintIfNeeded(
              activeTool,
              pendingPoints[0],
              hoverPos.x,
              hoverPos.y,
              shiftKeyRef.current
            )
          : getChartPoint(hoverPos.x, hoverPos.y, true);

      let draftPositionData: PositionDrawingData | undefined;
      if (activeTool === 'long_position' || activeTool === 'short_position') {
        const isLongDraft = activeTool === 'long_position';
        const pStart = pendingPoints[0];
        const meta = getInstrumentTickMeta(instrument);
        const minSpan = Math.max(meta.pipSize * 8, (maxPrice - minPrice) * 0.1);
        const entryPrice = pStart.price;
        const takeProfit = isLongDraft
          ? Math.max(hoverPt.price, entryPrice + minSpan)
          : Math.max(0.0001, Math.min(hoverPt.price, entryPrice - minSpan));
        const stopLoss = isLongDraft
          ? Math.max(0.0001, entryPrice - Math.abs(takeProfit - entryPrice) * 0.5)
          : entryPrice + Math.abs(entryPrice - takeProfit) * 0.5;
        const sIdx = Math.min(pStart.index, hoverPt.index);
        const eIdx = Math.max(sIdx + 12, Math.max(pStart.index, hoverPt.index));
        draftPositionData = {
          entryPrice,
          takeProfit,
          stopLoss,
          startTime: indexToTimeSec(sIdx, displayCandles, timeframe),
          endTime: indexToTimeSec(eIdx, displayCandles, timeframe),
          startIndex: sIdx,
          endIndex: eIdx,
          positionSize: tplCfg.positionStyle?.positionSize ?? meta.defaultPositionSize,
          profitColor: tplCfg.positionStyle?.profitColor ?? '#089981',
          lossColor: tplCfg.positionStyle?.lossColor ?? '#F23645',
          entryColor: tplCfg.positionStyle?.entryColor ?? '#2962FF',
          showPriceLabels: tplCfg.positionStyle?.showPriceLabels,
          compactStats: tplCfg.positionStyle?.compactStats,
          alwaysShowStats: tplCfg.positionStyle?.alwaysShowStats,
        };
      }

      renderDrawing(
        {
          tool: activeTool,
          points: [...pendingPoints, hoverPt],
          color: tplCfg.color ?? def?.defaultColor ?? '#2962FF',
          fillColor: tplCfg.fillColor,
          fillOpacity: tplCfg.fillOpacity,
          lineWidth: tplCfg.lineWidth ?? 1.5,
          lineStyle: tplCfg.lineStyle ?? 'solid',
          opacity: tplCfg.opacity ?? 0.9,
          showBorder: tplCfg.showBorder,
          showBackground: tplCfg.showBackground,
          showMiddleLine: tplCfg.showMiddleLine,
          middleLineColor: tplCfg.middleLineColor,
          middleLineWidth: tplCfg.middleLineWidth,
          middleLineStyle: tplCfg.middleLineStyle,
          showLabels: tplCfg.showLabels ?? true,
          fibLevels: tplCfg.fibLevels,
          positionData: draftPositionData,
        },
        false,
        false,
        true
      );
    }

    if (brushPoints && brushPoints.length > 1 && activeTool !== 'cursor') {
      const def = getDrawingToolDef(activeTool);
      const tplCfg = getDefaultConfigForTool(activeTool, templates, effectiveChartTheme);
      renderDrawing(
        {
          tool: activeTool,
          points: brushPoints,
          color: tplCfg.color ?? def?.defaultColor ?? '#F0B90B',
          lineWidth: tplCfg.lineWidth ?? 2,
          lineStyle: tplCfg.lineStyle ?? 'solid',
          opacity: tplCfg.opacity ?? 1,
        },
        false,
        false,
        true
      );
    }

    // Price Alerts: Active (horizontal dashed lines) & Triggered (faded dotted lines + marker)
    const showAlertLines = visualSettings.alertLinesVisible ?? true;
    const onlyActiveAlerts = Boolean(visualSettings.alertOnlyActive);
    const activeAlertColor = visualSettings.alertLineColor || '#F59E0B';
    const chartAlerts = showAlertLines
      ? alerts.filter(
          (a) =>
            a.symbol === instrument.symbol &&
            (a.status === 'Active' || (!onlyActiveAlerts && a.status === 'Triggered'))
        )
      : [];
    chartAlerts.forEach((al) => {
      const effectivePrice = draggingAlert?.id === al.id ? draggingAlert.price : al.targetPrice;
      const ay = priceToY(effectivePrice);
      if (ay < topPad || ay > topPad + mainPaneHeight) return;

      ctx.save();
      if (al.status === 'Active') {
        const isHighlighted = draggingAlert?.id === al.id || hoveredAlertId === al.id;
        ctx.strokeStyle = isHighlighted ? '#2962FF' : activeAlertColor;
        ctx.lineWidth = isHighlighted ? 2 : 1.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(ay) + 0.5);
        ctx.lineTo(plotWidth, Math.round(ay) + 0.5);
        ctx.stroke();
      } else {
        // Triggered alert: faded dotted line + small completion marker
        ctx.strokeStyle = effectiveChartTheme === 'light' ? 'rgba(8, 153, 129, 0.45)' : 'rgba(8, 153, 129, 0.4)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(ay) + 0.5);
        ctx.lineTo(plotWidth, Math.round(ay) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(8, 153, 129, 0.72)';
        ctx.beginPath();
        ctx.arc(plotWidth - 10, ay, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });

    ctx.restore(); // End main price clip

    const noOverlap = visualSettings.noOverlappingLabels ?? true;
    const occupiedBadgeYs: number[] = [];
    const reserveBadgeY = (yPos: number, minGap = 18): boolean => {
      if (!noOverlap) return true;
      if (occupiedBadgeYs.some((prevY) => Math.abs(prevY - yPos) < minGap)) {
        return false;
      }
      occupiedBadgeYs.push(yPos);
      return true;
    };

    // Previous Day Close Y-axis label (when mode === 'label')
    if (prevDayMode === 'label' && instrument.prevClose > 0) {
      const yPrev = priceToY(instrument.prevClose);
      if (yPrev >= topPad && yPrev <= topPad + mainPaneHeight && reserveBadgeY(yPrev)) {
        ctx.fillStyle = prevDayColor;
        ctx.fillRect(plotWidth + 1, yPrev - 9, priceAxisWidth - 2, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatYAxisPrice(instrument.prevClose), plotWidth + 6, yPrev);
      }
    }

    // Current Price + Live Candle Countdown Badge on Y-Axis (TradingView style)
    const isReplay = replayMode === 'selecting' || replayMode === 'active';
    const showCountdown =
      !isReplay && (visualSettings.showCountdown ?? true) && Boolean(countdownLabel);
    let currentPriceLogoPos: { x: number; y: number } | null = null;
    if (symbolLabelMode !== 'hidden' && latestCandle) {
      const yCur = priceToY(latestCandle.close);
      if (yCur >= topPad && yCur <= topPad + mainPaneHeight) {
        const isUp = isCandleUp(displayCandles.length - 1);
        const badgeColor = customSymbolLineColor || (isUp ? bodyUp : bodyDown);
        occupiedBadgeYs.push(yCur);

        // Symbol tag immediately left of the Y-axis
        let symX = plotWidth - 2;
        if (symbolLabelMode === 'name_value_line') {
          const symLabel = instrument.symbol;
          ctx.font = '600 10px "IBM Plex Mono", monospace';
          const symWidth = Math.max(44, ctx.measureText(symLabel).width + 12);
          symX = plotWidth - symWidth - 2;
          ctx.fillStyle = badgeColor;
          ctx.fillRect(symX, yCur - 10, symWidth, 20);
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(symLabel, symX + symWidth / 2, yCur);
        }

        // Imperative anchor for the current instrument logo right next to the live price badge
        const logoX = Math.max(8, symX - 22);
        currentPriceLogoPos = { x: logoX, y: yCur - 9 };

        // Price + Optional Candle Countdown badge on the Y-axis
        const badgeH = showCountdown ? 30 : 20;
        const badgeTop = Math.max(topPad, Math.min(topPad + mainPaneHeight - badgeH, yCur - badgeH / 2));
        ctx.fillStyle = badgeColor;
        ctx.fillRect(plotWidth + 1, badgeTop, priceAxisWidth - 2, badgeH);

        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          formatYAxisPrice(latestCandle.close),
          plotWidth + 6,
          showCountdown ? badgeTop + 10 : badgeTop + badgeH / 2
        );

        if (showCountdown && countdownLabel) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.font = '500 9.5px "IBM Plex Mono", monospace';
          ctx.fillText(countdownLabel, plotWidth + 6, badgeTop + 22);
        }
      }
    }

    const priceLogoEl = currentPriceLogoRef.current;
    if (priceLogoEl) {
      if (currentPriceLogoPos) {
        priceLogoEl.style.opacity = '1';
        priceLogoEl.style.transform = `translate3d(${Math.round(currentPriceLogoPos.x)}px, ${Math.round(currentPriceLogoPos.y)}px, 0)`;
      } else {
        priceLogoEl.style.opacity = '0';
      }
    }

    // Alert Y-axis price tags
    chartAlerts.forEach((al) => {
      const effectivePrice = draggingAlert?.id === al.id ? draggingAlert.price : al.targetPrice;
      const ay = priceToY(effectivePrice);
      if (ay < topPad || ay > topPad + mainPaneHeight) return;
      if (!reserveBadgeY(ay)) return;

      const isActive = al.status === 'Active';
      const isHighlighted = draggingAlert?.id === al.id || hoveredAlertId === al.id;
      ctx.fillStyle = isActive
        ? isHighlighted
          ? '#2962FF'
          : activeAlertColor
        : 'rgba(8, 153, 129, 0.52)';
      ctx.fillRect(plotWidth + 1, ay - 9, priceAxisWidth - 2, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatYAxisPrice(effectivePrice), plotWidth + 6, ay);
    });

    // Long/Short Position Colored Price Tags on Y-Axis + Date Range on X-Axis (TradingView style)
    if (!hideAllDrawings) {
      const activePosDrawings = drawings.filter(
        (d) =>
          d.visible &&
          isDrawingVisibleOnTimeframe(d, timeframe) &&
          (d.tool === 'long_position' || d.tool === 'short_position')
      );
      activePosDrawings.forEach((d) => {
        const pos = resolvePositionData(d);
        if (!pos) return;
        const isFocused = d.id === selectedDrawingId || d.id === hoveredDrawingId;

        const drawAxisPriceTag = (priceVal: number, bgColor: string) => {
          const py = priceToY(priceVal);
          if (py < topPad || py > topPad + mainPaneHeight) return;
          ctx.fillStyle = bgColor;
          ctx.fillRect(plotWidth + 1, py - 9, priceAxisWidth - 2, 18);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '600 10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(formatPrice(priceVal, instrument.decimals), plotWidth + 6, py);
        };

        // Show Entry, Target, and Stop colored tags on the price axis when Price labels is enabled
        if (pos.showPriceLabels !== false) {
          drawAxisPriceTag(pos.stopLoss, pos.lossColor);
          drawAxisPriceTag(pos.entryPrice, pos.entryColor);
          drawAxisPriceTag(pos.takeProfit, pos.profitColor);
        }

        // Show X-axis time span pill when selected/hovered
        if (isFocused) {
          const leftX = Math.max(2, indexToX(pos.startIndex));
          const rightX = Math.min(plotWidth - 2, Math.max(leftX + 20, indexToX(pos.endIndex)));
          const sTime =
            pos.startTime ??
            displayCandles[Math.max(0, Math.min(displayCandles.length - 1, Math.round(pos.startIndex)))]?.time;
          const eTime =
            pos.endTime ??
            displayCandles[Math.max(0, Math.min(displayCandles.length - 1, Math.round(pos.endIndex)))]?.time;
          if (sTime !== undefined && eTime !== undefined) {
            const fmtSpan = (sec: number) =>
              formatCrosshairTimestamp(sec, timeframe, effectiveTimeZone);
            const rangeText = `${fmtSpan(sTime)} — ${fmtSpan(eTime)}`;
            ctx.font = '600 10px "IBM Plex Mono", monospace';
            const pillW = Math.max(rightX - leftX, ctx.measureText(rangeText).width + 14);
            const pillX = Math.max(2, Math.min(plotWidth - pillW - 2, (leftX + rightX) / 2 - pillW / 2));
            ctx.fillStyle = pos.profitColor;
            ctx.fillRect(pillX, size.height - timeAxisHeight + 1, pillW, timeAxisHeight - 2);
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(rangeText, pillX + pillW / 2, size.height - timeAxisHeight / 2);
          }
        }
      });
    }

    // Horizontal Drawing Price Tags on Y-Axis
    if (!hideAllDrawings) {
      drawings
        .filter(
          (d) =>
            isDrawingVisibleOnTimeframe(d, timeframe) &&
            (d.tool === 'horizontal' || d.tool === 'horizontal_ray') &&
            d.points[0]
        )
        .forEach((d) => {
          const yTag = priceToY(d.points[0].price);
          if (yTag >= topPad && yTag <= topPad + mainPaneHeight) {
            ctx.fillStyle = d.color;
            ctx.fillRect(plotWidth + 1, yTag - 8, priceAxisWidth - 3, 16);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '10px "IBM Plex Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(formatPrice(d.points[0].price, instrument.decimals), plotWidth + 7, yTag);
          }
        });
    }

    // Oscillator Sub-Panes
    let subOffsetY = topPad + mainPaneHeight + 6;
    if (indicatorSeries.rsi) {
      const rsi = indicatorSeries.rsi;
      ctx.strokeStyle = palette.axisBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, subOffsetY);
      ctx.lineTo(size.width, subOffsetY);
      ctx.stroke();

      const rsiY = (val: number) => subOffsetY + subPaneHeight - (val / 100) * subPaneHeight;
      ctx.save();
      ctx.strokeStyle = palette.grid;
      ctx.setLineDash([3, 3]);
      [70, 30].forEach((lvl) => {
        ctx.beginPath();
        ctx.moveTo(0, rsiY(lvl));
        ctx.lineTo(plotWidth, rsiY(lvl));
        ctx.stroke();
      });
      ctx.restore();

      ctx.strokeStyle = '#AB47BC';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (let i = startIndex; i < endIndex; i++) {
        const v = rsi[i];
        if (v === null) continue;
        const x = indexToX(i);
        const y = rsiY(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.fillStyle = palette.axisText;
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lastRsi = rsi[rsi.length - 1];
      ctx.fillText(
        `RSI(14) ${typeof lastRsi === 'number' && Number.isFinite(lastRsi) ? lastRsi.toFixed(1) : '—'}`,
        8,
        subOffsetY + 4
      );
      ctx.fillText('70', plotWidth + 8, rsiY(70) - 4);
      ctx.fillText('30', plotWidth + 8, rsiY(30) - 4);

      subOffsetY += subPaneHeight + 6;
    }

    if (indicatorSeries.macd) {
      const { macd, signal, histogram } = indicatorSeries.macd;
      ctx.strokeStyle = palette.axisBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, subOffsetY);
      ctx.lineTo(size.width, subOffsetY);
      ctx.stroke();

      let maxAbs = 0.0001;
      for (let i = startIndex; i < endIndex; i++) {
        const m = macd[i];
        const s = signal[i];
        const h = histogram[i];
        if (m !== null) maxAbs = Math.max(maxAbs, Math.abs(m));
        if (s !== null) maxAbs = Math.max(maxAbs, Math.abs(s));
        if (h !== null) maxAbs = Math.max(maxAbs, Math.abs(h));
      }
      const macdY = (v: number) => subOffsetY + subPaneHeight / 2 - (v / maxAbs) * (subPaneHeight * 0.42);
      const zeroY = macdY(0);

      const barW = Math.max(1.5, (plotWidth / actualCount) * 0.6);
      for (let i = startIndex; i < endIndex; i++) {
        const h = histogram[i];
        if (h === null) continue;
        const x = indexToX(i);
        const y = macdY(h);
        ctx.fillStyle = h >= 0 ? 'rgba(8, 153, 129, 0.55)' : 'rgba(242, 54, 69, 0.55)';
        ctx.fillRect(x - barW / 2, Math.min(zeroY, y), barW, Math.abs(y - zeroY));
      }

      const drawOsc = (arr: (number | null)[], color: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        let active = false;
        for (let i = startIndex; i < endIndex; i++) {
          const v = arr[i];
          if (v === null) continue;
          const x = indexToX(i);
          const y = macdY(v);
          if (!active) {
            ctx.moveTo(x, y);
            active = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      drawOsc(macd, '#2962FF');
      drawOsc(signal, '#F0B90B');

      ctx.fillStyle = palette.axisText;
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('MACD(12,26,9)', 8, subOffsetY + 4);
    }

    // Axis Dividers
    ctx.strokeStyle = scaleLinesColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotWidth + 0.5, 0);
    ctx.lineTo(plotWidth + 0.5, size.height - timeAxisHeight);
    ctx.moveTo(0, size.height - timeAxisHeight + 0.5);
    ctx.lineTo(size.width, size.height - timeAxisHeight + 0.5);
    ctx.stroke();

    // Bar Replay cut-bar selector overlay (vertical cut line + dimmed future region)
    if (
      replayMode === 'selecting' &&
      hoverPos &&
      hoverPos.x <= plotWidth &&
      hoverPos.y <= size.height - timeAxisHeight &&
      displayCandles.length > 0
    ) {
      const pickIdx = xToIndex(hoverPos.x);
      const cutX = Math.round(indexToX(pickIdx)) + 0.5;
      ctx.save();
      if (cutX < plotWidth) {
        ctx.fillStyle =
          effectiveChartTheme === 'dark'
            ? 'rgba(11, 14, 20, 0.52)'
            : 'rgba(148, 163, 184, 0.24)';
        ctx.fillRect(cutX, topPad, plotWidth - cutX, size.height - timeAxisHeight - topPad);
      }
      ctx.strokeStyle = '#2962FF';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cutX, topPad);
      ctx.lineTo(cutX, size.height - timeAxisHeight);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small "Replay from here" badge at top of cut line
      const cutLabel = 'Start replay here';
      ctx.font = '600 10px system-ui, -apple-system, sans-serif';
      const lw = ctx.measureText(cutLabel).width + 14;
      const lx = Math.max(4, Math.min(plotWidth - lw - 4, cutX - lw / 2));
      ctx.fillStyle = '#2962FF';
      ctx.fillRect(lx, topPad + 6, lw, 18);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cutLabel, lx + lw / 2, topPad + 15);
      ctx.restore();
    }

    // Zoom-In Drag Selection Band Overlay
    if (zoomBox) {
      const zx = Math.min(zoomBox.startX, zoomBox.currentX);
      const zw = Math.abs(zoomBox.currentX - zoomBox.startX);
      ctx.save();
      ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
      ctx.fillRect(zx, topPad, zw, mainPaneHeight);
      ctx.strokeStyle = '#2962FF';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(zx, topPad);
      ctx.lineTo(zx, topPad + mainPaneHeight);
      ctx.moveTo(zx + zw, topPad);
      ctx.lineTo(zx + zw, topPad + mainPaneHeight);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle Vertical Purple Dashed Guideline ONLY when the Current-Price Thunder (⚡) Marker is hovered/clicked
    if (
      activeTimelineNewsMarker &&
      activeTimelineNewsMarker.kind === 'current_price' &&
      activeTimelineNewsMarker.x >= 0 &&
      activeTimelineNewsMarker.x <= plotWidth
    ) {
      ctx.save();
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.5)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(activeTimelineNewsMarker.x) + 0.5, topPad);
      ctx.lineTo(Math.round(activeTimelineNewsMarker.x) + 0.5, size.height - timeAxisHeight);
      ctx.stroke();
      ctx.restore();
    }

    // Crosshair, Active Drawing Cursor Dot (Point 1 -> Point 2) & Magnet Indicator
    const isDrawingMode = activeTool !== 'cursor';
    const showCrosshairLines =
      crosshairEnabled && !(activeTool === 'cursor' && cursorMode === 'arrow');

    // Draw crisp blue anchor dots on already-placed pendingPoints while drawing Point 1 -> Point 2
    if (isDrawingMode && pendingPoints.length > 0) {
      ctx.save();
      for (const pt of pendingPoints) {
        const px = pointToX(pt);
        const py = priceToY(pt.price);
        if (px < -10 || px > plotWidth + 10 || py < topPad - 10 || py > topPad + mainPaneHeight + 10) {
          continue;
        }
        ctx.fillStyle = '#2962FF';
        ctx.strokeStyle = effectiveChartTheme === 'dark' ? '#FFFFFF' : '#FFFFFF';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (
      (showCrosshairLines || isDrawingMode) &&
      hoverPos &&
      hoverPos.x <= plotWidth &&
      hoverPos.y <= size.height - timeAxisHeight
    ) {
      const snapped =
        isDrawingMode && pendingPoints.length === 1
          ? applyShiftConstraintIfNeeded(
              activeTool,
              pendingPoints[0],
              hoverPos.x,
              hoverPos.y,
              shiftKeyRef.current
            )
          : resolvedMagnet !== 'off'
            ? getChartPoint(hoverPos.x, hoverPos.y)
            : null;
      const cx = snapped ? indexToX(snapped.index) : hoverPos.x;
      const cy = snapped ? priceToY(snapped.price) : hoverPos.y;

      if (showCrosshairLines) {
        ctx.save();
        ctx.strokeStyle = visualSettings.crosshairColor?.trim() || palette.crosshair;
        ctx.lineWidth = 1;
        applyLineStyle(ctx, visualSettings.crosshairStyle ?? 'dashed');
        ctx.beginPath();
        ctx.moveTo(Math.round(cx) + 0.5, topPad);
        ctx.lineTo(Math.round(cx) + 0.5, size.height - timeAxisHeight);
        if (cy <= topPad + mainPaneHeight) {
          ctx.moveTo(0, Math.round(cy) + 0.5);
          ctx.lineTo(plotWidth, Math.round(cy) + 0.5);
        }
        ctx.stroke();
        ctx.restore();
      }

      if (cy <= topPad + mainPaneHeight) {
        if (resolvedMagnet !== 'off' && snapped) {
          ctx.save();
          ctx.fillStyle = resolvedMagnet === 'strong' || isDrawingMode ? '#2962FF' : '#FFFFFF';
          ctx.strokeStyle = '#2962FF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (isDrawingMode) {
          // TradingView-style crisp blue cursor point/dot from Point 1 to Point 2
          ctx.save();
          ctx.fillStyle = '#2962FF';
          ctx.strokeStyle = effectiveChartTheme === 'dark' ? '#FFFFFF' : 'rgba(255, 255, 255, 0.9)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(cx, cy, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      if (showCrosshairLines && cy <= topPad + mainPaneHeight) {
        const hoverPrice = yToPrice(cy);
        ctx.fillStyle = palette.crosshairBadgeBg;
        ctx.fillRect(plotWidth + 1, cy - 9, priceAxisWidth - 3, 18);
        ctx.fillStyle = palette.crosshairBadgeText;
        ctx.font = '11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatYAxisPrice(hoverPrice), plotWidth + 7, cy);
      }

      if (showCrosshairLines) {
        const idx = xToIndex(snapped ? cx : hoverPos.x);
        const hc = displayCandles[idx];
        if (hc) {
          const ts = formatCrosshairTimestamp(hc.time, timeframe, effectiveTimeZone);
          const tw = ctx.measureText(ts).width + 14;
          const tx = Math.max(2, Math.min(plotWidth - tw, cx - tw / 2));
          ctx.fillStyle = palette.crosshairBadgeBg;
          ctx.fillRect(tx, size.height - timeAxisHeight + 1, tw, timeAxisHeight - 3);
          ctx.fillStyle = palette.crosshairBadgeText;
          ctx.font = '10px "IBM Plex Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ts, tx + tw / 2, size.height - timeAxisHeight / 2);
        }
      }
    }
    })(
      displayCandlesLocal,
      indicatorSeriesLocal,
      totalBarsLocal,
      frameViewEnd,
      viewStartLocal,
      startIndexLocal,
      endIndexLocal,
      minPriceLocal,
      maxPriceLocal,
      indexToXLocal,
      xToIndexLocal,
      pointToIndexLocal,
      pointToXLocal,
      priceToYLocal,
      yToPriceLocal
    );
  };

  imperativeDrawRef.current = renderCanvasFrame;

  useEffect(() => {
    renderCanvasFrame();
  }, [
    size,
    displayCandles,
    viewStart,
    viewEnd,
    startIndex,
    endIndex,
    actualCount,
    minPrice,
    maxPrice,
    indicatorSeries,
    compareInstrument,
    compareCandles,
    drawings,
    alerts,
    hoveredAlertId,
    draggingAlert,
    templates,
    selectedDrawingId,
    hoveredDrawingId,
    hoveredHandle,
    dragState,
    pendingPoints,
    brushPoints,
    magnetMode,
    resolvedMagnet,
    cursorMode,
    shiftActive,
    zoomBox,
    timelineNewsMarkers,
    activeTimelineNewsId,
    activeTimelineNewsMarker?.x,
    evaluatedPineScripts,
    inlineLabelEdit?.drawingId,
    hideAllDrawings,
    crosshairEnabled,
    visualSettings,
    theme,
    effectiveChartTheme,
    effectiveTimeZone,
    chartStyle,
    timeframe,
    instrument.decimals,
    instrument.symbol,
    instrument.name,
    instrument.prevClose,
    isHoveringPriceAxis,
    countdownLabel,
    replayMode,
    plotWidth,
    mainPaneHeight,
    subPaneHeight,
  ]);

  // B5: Subscribe to rAF-coalesced live tick/candle frames directly without React re-renders
  useEffect(() => {
    if (!liveSeriesStore) return;
    return liveSeriesStore.subscribeFrame((snapshot) => {
      if (replayMode === 'active') return;
      imperativeDrawRef.current?.(snapshot.candles);
    });
  }, [liveSeriesStore, replayMode]);

  const beginInteraction = (x: number, y: number, isTouch = false, isShift = false) => {
    if (x > plotWidth || y > topPad + mainPaneHeight) return;
    if (replayMode === 'selecting' && onReplayPick) {
      onReplayPick(xToIndex(x));
      return;
    }
    if (zoomMode) {
      setZoomBox({ startX: x, currentX: x });
      return;
    }
    if (readOnly) {
      setIsPanning(true);
      panStartRef.current = {
        x,
        y,
        startOffset: rightOffsetRef.current,
        startMinPrice: minPrice,
        startMaxPrice: maxPrice,
        verticalUnlocked: manualPriceRangeRef.current !== null || !visualSettings.autoScale,
      };
      return;
    }
    const hitRadius = isTouch ? 18 : 11;
    const pt = getChartPoint(x, y, true);

    if (activeTool === 'cursor') {
      // Eraser cursor mode: clicking any drawing removes it immediately
      if (cursorMode === 'eraser') {
        const hitId = hitTestDrawing(x, y);
        if (hitId) {
          onDeleteDrawing?.(hitId);
          return;
        }
      }

      // 0. Check if clicking the selected drawing's clickable "Add text" / label hitbox
      const labelHit = selectedLabelHitRef.current;
      if (
        labelHit &&
        selectedDrawingId &&
        labelHit.drawingId === selectedDrawingId &&
        x >= labelHit.left &&
        x <= labelHit.right &&
        y >= labelHit.top &&
        y <= labelHit.bottom
      ) {
        const sel = drawings.find((d) => d.id === selectedDrawingId);
        if (sel && !sel.locked) {
          openInlineLabelEditor(sel, { x: labelHit.cx, y: labelHit.cy });
          return;
        }
      }

      // 1. Check if clicking an anchor / rectangle / position handle of selected drawing
      if (selectedDrawingId) {
        const sel = drawings.find((d) => d.id === selectedDrawingId);
        if (sel && !sel.locked && isDrawingVisibleOnTimeframe(sel, timeframe)) {
          if (sel.tool === 'long_position' || sel.tool === 'short_position') {
            const handles = getPositionHandles(sel);
            const pos = resolvePositionData(sel);
            if (pos) {
              for (const h of handles) {
                if (Math.hypot(x - h.x, y - h.y) <= hitRadius) {
                  setDragState({
                    mode: 'position_handle',
                    drawingId: sel.id,
                    handle: h.handle as PositionHandleKind,
                    origPos: { ...pos },
                    startPt: pt,
                  });
                  return;
                }
              }
            }
          } else if (sel.tool === 'rectangle' && sel.points.length >= 2) {
            const rectHandles = getRectHandlesForDrawing(sel);
            for (const h of rectHandles) {
              if (Math.hypot(x - h.x, y - h.y) <= hitRadius) {
                setDragState({
                  mode: 'rect_handle',
                  drawingId: sel.id,
                  handle: h.handle as RectangleHandleKind,
                  origP0: { ...sel.points[0] },
                  origP1: { ...sel.points[1] },
                });
                return;
              }
            }
          } else {
            for (let i = 0; i < sel.points.length; i++) {
              const ax = pointToX(sel.points[i]);
              const ay = priceToY(sel.points[i].price);
              if (Math.hypot(x - ax, y - ay) <= hitRadius) {
                setDragState({ mode: 'anchor', drawingId: sel.id, pointIndex: i });
                return;
              }
            }
          }
        }
      }

      // 2. Check if clicking a drawing body or handle directly
      const hitId = hitTestDrawing(x, y);
      if (hitId) {
        onSelectDrawing(hitId);
        const hitObj = drawings.find((d) => d.id === hitId);
        if (hitObj && !hitObj.locked) {
          if (hitObj.tool === 'long_position' || hitObj.tool === 'short_position') {
            const pos = resolvePositionData(hitObj);
            if (pos) {
              const handles = getPositionHandles(hitObj);
              for (const h of handles) {
                if (Math.hypot(x - h.x, y - h.y) <= hitRadius) {
                  setDragState({
                    mode: 'position_handle',
                    drawingId: hitId,
                    handle: h.handle as PositionHandleKind,
                    origPos: { ...pos },
                    startPt: pt,
                  });
                  return;
                }
              }
              setDragState({
                mode: 'body',
                drawingId: hitId,
                startPt: pt,
                origPoints: hitObj.points.map((p) => ({ ...p })),
                origPos: { ...pos },
              });
              return;
            }
          }
          if (hitObj.tool === 'rectangle' && hitObj.points.length >= 2) {
            const rectHandles = getRectHandlesForDrawing(hitObj);
            for (const h of rectHandles) {
              if (Math.hypot(x - h.x, y - h.y) <= hitRadius) {
                setDragState({
                  mode: 'rect_handle',
                  drawingId: hitId,
                  handle: h.handle as RectangleHandleKind,
                  origP0: { ...hitObj.points[0] },
                  origP1: { ...hitObj.points[1] },
                });
                return;
              }
            }
          }
          for (let i = 0; i < hitObj.points.length; i++) {
            const ax = pointToX(hitObj.points[i]);
            const ay = priceToY(hitObj.points[i].price);
            if (Math.hypot(x - ax, y - ay) <= hitRadius) {
              setDragState({ mode: 'anchor', drawingId: hitId, pointIndex: i });
              return;
            }
          }
          setDragState({
            mode: 'body',
            drawingId: hitId,
            startPt: pt,
            origPoints: hitObj.points.map((p) => ({
              ...p,
              index: pointToIndex(p),
              time: p.time ?? indexToTimeSec(pointToIndex(p), displayCandles, timeframe),
            })),
          });
        }
        return;
      }

      // 3. Check if clicking an active alert horizontal line to drag its target price
      const activeSymbolAlerts = alerts.filter(
        (a) => a.symbol === instrument.symbol && a.status === 'Active'
      );
      for (const al of activeSymbolAlerts) {
        const ay = priceToY(al.targetPrice);
        if (Math.abs(y - ay) <= (isTouch ? 14 : 7)) {
          onSelectDrawing(null);
          setDraggingAlert({
            id: al.id,
            origPrice: al.targetPrice,
            price: al.targetPrice,
            version: al.version,
          });
          return;
        }
      }

      onSelectDrawing(null);
      setIsPanning(true);
      panStartRef.current = {
        x,
        y,
        startOffset: rightOffset,
        startMinPrice: minPrice,
        startMaxPrice: maxPrice,
        verticalUnlocked: manualPriceRangeRef.current !== null || !visualSettings.autoScale,
      };
      if (onChangeVisualSettings && chartStyle !== 'line' && chartStyle !== 'area') {
        candleClickCandidateRef.current = { x, y, moved: false };
      }
      return;
    }

    const def = getDrawingToolDef(activeTool);
    if (!def) return;
    const tplCfg = getDefaultConfigForTool(activeTool, templates, effectiveChartTheme);

    // Text / Note / Comment / Signpost / Image prompt on single point
    if (
      activeTool === 'text' ||
      activeTool === 'note' ||
      activeTool === 'comment' ||
      activeTool === 'signpost' ||
      activeTool === 'image'
    ) {
      setTextDraft({ tool: activeTool, index: pt.index, price: pt.price, x, y, value: '' });
      return;
    }

    if (def.pointsRequired === 'freehand') {
      setBrushPoints([pt]);
      return;
    }

    if (def.pointsRequired === 1) {
      onAddDrawing({
        symbol: instrument.symbol,
        tool: activeTool,
        category: def.category,
        points: [pt],
        color: tplCfg.color ?? def.defaultColor,
        fillColor: tplCfg.fillColor,
        fillOpacity: tplCfg.fillOpacity,
        textColor: tplCfg.textColor,
        lineWidth: tplCfg.lineWidth ?? 1.5,
        lineStyle: tplCfg.lineStyle ?? 'solid',
        opacity: tplCfg.opacity ?? 1,
        fontFamily: tplCfg.fontFamily ?? 'Inter',
        fontSize: tplCfg.fontSize,
        textAlign: tplCfg.textAlign,
        textVAlign: tplCfg.textVAlign,
        text: tplCfg.text,
        labelText: tplCfg.text,
        backgroundColor: tplCfg.backgroundColor,
        borderColor: tplCfg.borderColor,
        extendLeft: tplCfg.extendLeft,
        extendRight: tplCfg.extendRight,
        visible: true,
        visibleIntervals: tplCfg.visibleIntervals,
        locked: false,
        tableRows:
          activeTool === 'table'
            ? [
                ['Zone', 'Value'],
                ['Spot', formatPrice(pt.price, instrument.decimals)],
              ]
            : undefined,
      });
      return;
    }

    if (def.pointsRequired === 'poly') {
      setPendingPoints((prev) => [...prev, pt]);
      return;
    }

    // 2-point or 3-point tools (apply Shift angle constraint on point #2 if Shift held)
    const effectivePt =
      pendingPoints.length === 1
        ? applyShiftConstraintIfNeeded(
            activeTool,
            pendingPoints[0],
            x,
            y,
            isShift || shiftKeyRef.current
          )
        : pt;
    const nextPts = [...pendingPoints, effectivePt];
    if (nextPts.length >= def.pointsRequired) {
      if (activeTool === 'callout' || activeTool === 'price_note') {
        setTextDraft({
          tool: activeTool,
          index: nextPts[0].index,
          price: nextPts[0].price,
          x,
          y,
          value: '',
        });
        setPendingPoints(nextPts);
        return;
      }

      if (activeTool === 'long_position' || activeTool === 'short_position') {
        const isLong = activeTool === 'long_position';
        const pStart = nextPts[0];
        const pEnd = nextPts[1];
        const meta = getInstrumentTickMeta(instrument);
        const minSpan = Math.max(meta.pipSize * 8, (maxPrice - minPrice) * 0.1);
        const entryPrice = pStart.price;
        const takeProfit = isLong
          ? Math.max(pEnd.price, entryPrice + minSpan)
          : Math.max(0.0001, Math.min(pEnd.price, entryPrice - minSpan));
        const stopLoss = isLong
          ? Math.max(0.0001, entryPrice - Math.abs(takeProfit - entryPrice) * 0.5)
          : entryPrice + Math.abs(entryPrice - takeProfit) * 0.5;
        const startIdx = Math.min(pStart.index, pEnd.index);
        const endIdx = Math.max(startIdx + 12, Math.max(pStart.index, pEnd.index));
        const startTime = indexToTimeSec(startIdx, displayCandles, timeframe);
        const endTime = indexToTimeSec(endIdx, displayCandles, timeframe);

        onAddDrawing({
          symbol: instrument.symbol,
          tool: activeTool,
          category: def.category,
          points: [
            { index: startIdx, price: entryPrice, time: startTime },
            { index: endIdx, price: takeProfit, time: endTime },
          ],
          color: tplCfg.color ?? def.defaultColor,
          lineWidth: tplCfg.lineWidth ?? 1.5,
          lineStyle: tplCfg.lineStyle ?? 'solid',
          opacity: tplCfg.opacity ?? 0.9,
          visible: true,
          visibleIntervals: tplCfg.visibleIntervals,
          locked: false,
          positionData: {
            entryPrice,
            takeProfit,
            stopLoss,
            startTime,
            endTime,
            startIndex: startIdx,
            endIndex: endIdx,
            positionSize: tplCfg.positionStyle?.positionSize ?? meta.defaultPositionSize,
            profitColor: tplCfg.positionStyle?.profitColor ?? '#089981',
            lossColor: tplCfg.positionStyle?.lossColor ?? '#F23645',
            entryColor: tplCfg.positionStyle?.entryColor ?? '#2962FF',
            showPriceLabels: tplCfg.positionStyle?.showPriceLabels,
            compactStats: tplCfg.positionStyle?.compactStats,
            alwaysShowStats: tplCfg.positionStyle?.alwaysShowStats,
          },
        });
        setPendingPoints([]);
        return;
      }

      onAddDrawing({
        symbol: instrument.symbol,
        tool: activeTool,
        category: def.category,
        points: nextPts,
        color: tplCfg.color ?? def.defaultColor,
        fillColor: tplCfg.fillColor ?? def.defaultColor,
        fillOpacity: tplCfg.fillOpacity,
        textColor: tplCfg.textColor,
        lineWidth: tplCfg.lineWidth ?? 1.5,
        lineStyle: tplCfg.lineStyle ?? 'solid',
        opacity: tplCfg.opacity ?? 1,
        fontFamily: tplCfg.fontFamily ?? 'Inter',
        fontSize: tplCfg.fontSize,
        textAlign: tplCfg.textAlign,
        textVAlign: tplCfg.textVAlign,
        text: tplCfg.text,
        labelText: tplCfg.text,
        backgroundColor: tplCfg.backgroundColor,
        borderColor: tplCfg.borderColor,
        extendLeft: tplCfg.extendLeft,
        extendRight: tplCfg.extendRight,
        showBorder: tplCfg.showBorder,
        showBackground: tplCfg.showBackground,
        showMiddleLine: tplCfg.showMiddleLine,
        middleLineColor: tplCfg.middleLineColor,
        middleLineWidth: tplCfg.middleLineWidth,
        middleLineStyle: tplCfg.middleLineStyle,
        visible: true,
        visibleIntervals: tplCfg.visibleIntervals,
        locked: false,
        showLabels: tplCfg.showLabels ?? true,
        fibLevels:
          def.category === 'fibonacci'
            ? (tplCfg.fibLevels ?? DEFAULT_FIB_LEVELS).map((l) => ({ ...l }))
            : undefined,
      });
      setPendingPoints([]);
    } else {
      setPendingPoints(nextPts);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // Double-click on the price axis resets vertical scale to auto-fit
    if (x > plotWidth) {
      setPriceScaleZoom(1);
      setPriceScaleOffset(0);
      setManualPriceRange(null);
      manualPriceRangeRef.current = null;
      onAutoScaleChange?.(true);
      return;
    }

    if ((activeTool === 'path' || activeTool === 'polyline') && pendingPoints.length >= 2) {
      const def = getDrawingToolDef(activeTool);
      const tplCfg = getDefaultConfigForTool(activeTool, templates, effectiveChartTheme);
      onAddDrawing({
        symbol: instrument.symbol,
        tool: activeTool,
        category: def?.category ?? 'shapes',
        points: pendingPoints,
        color: tplCfg.color ?? def?.defaultColor ?? '#2962FF',
        fillColor: tplCfg.fillColor,
        fillOpacity: tplCfg.fillOpacity,
        lineWidth: tplCfg.lineWidth ?? 2,
        lineStyle: tplCfg.lineStyle ?? 'solid',
        opacity: tplCfg.opacity ?? 1,
        visible: true,
        locked: false,
      });
      setPendingPoints([]);
      return;
    }

    if (!readOnly && activeTool === 'cursor') {
      const hitId = hitTestDrawing(x, y) ?? selectedDrawingId;
      if (hitId) {
        const target = drawings.find((d) => d.id === hitId);
        if (target && !target.locked && isDrawingVisibleOnTimeframe(target, timeframe)) {
          // Double-click on Long/Short Position auto-resizes to a balanced 1:2 R:R framed cleanly
          if (target.tool === 'long_position' || target.tool === 'short_position') {
            const pos = resolvePositionData(target);
            if (pos) {
              const isLongPos = target.tool === 'long_position';
              const meta = getInstrumentTickMeta(instrument);
              const priceSpan = Math.max(meta.pipSize * 12, (maxPrice - minPrice) * 0.14);
              const riskSpan = priceSpan * 0.5;
              const nextTp = isLongPos
                ? pos.entryPrice + priceSpan
                : Math.max(0.0001, pos.entryPrice - priceSpan);
              const nextSl = isLongPos
                ? Math.max(0.0001, pos.entryPrice - riskSpan)
                : pos.entryPrice + riskSpan;
              const idealBars = Math.max(8, Math.min(28, Math.round(visibleCountRef.current * 0.2)));
              const nextEnd = Math.max(pos.startIndex + 4, pos.startIndex + idealBars);
              const nextStartTime = pos.startTime ?? indexToTimeSec(pos.startIndex, displayCandles, timeframe);
              const nextEndTime = indexToTimeSec(nextEnd, displayCandles, timeframe);
              const updated: PositionDrawingData = {
                ...pos,
                takeProfit: nextTp,
                stopLoss: nextSl,
                startTime: nextStartTime,
                endTime: nextEndTime,
                endIndex: nextEnd,
              };
              onUpdateDrawing(
                target.id,
                {
                  positionData: updated,
                  points: [
                    { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                    { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
                  ],
                },
                true
              );
              return;
            }
          }

          // Double-click on trendline / horizontal line / ray / rectangle / channel / annotation opens live inline text editor
          if (INLINE_TEXT_EDITABLE_TOOLS.has(target.tool)) {
            onSelectDrawing(target.id);
            const labelHit = selectedLabelHitRef.current;
            openInlineLabelEditor(
              target,
              labelHit && labelHit.drawingId === target.id
                ? { x: labelHit.cx, y: labelHit.cy }
                : undefined
            );
          }
        }
      }
    }
  };

  // Imperative crosshair + price-axis '+' button updater (zero React commits on mousemove)
  setHoverPosImperativeRef.current = (next: { x: number; y: number } | null) => {
    hoverPosRef.current = next;
    const btn = axisPlusBtnRef.current;
    if (btn) {
      const canShowPlus =
        !readOnly &&
        showPlusAxisBtn &&
        Boolean(onCreateAlertAtPrice) &&
        Boolean(next) &&
        next!.y >= topPad &&
        next!.y <= topPad + mainPaneHeight &&
        !isPanning &&
        !isDraggingPriceAxis &&
        !dragState &&
        !draggingAlert &&
        !contextMenu;
      if (canShowPlus && next) {
        const clampedTop = Math.max(topPad, Math.min(topPad + mainPaneHeight - 20, next.y - 10));
        const price = roundPriceToDecimals(yToPrice(next.y), instrument.decimals);
        const formatted = formatPrice(price, instrument.decimals);
        btn.style.display = 'flex';
        btn.style.top = `${clampedTop}px`;
        btn.title = `Add alert on ${instrument.symbol} at ${formatted}`;
        btn.setAttribute('aria-label', `Add alert at ${formatted}`);
      } else {
        btn.style.display = 'none';
      }
    }
    if (hoverRafRef.current === null && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      hoverRafRef.current = window.requestAnimationFrame(() => {
        hoverRafRef.current = null;
        imperativeDrawRef.current?.();
      });
    }
  };

  const handlePointerMove = (x: number, y: number, isShift = false) => {
    setHoverPos({ x, y });
    if (hoverPriceRef) {
      if (y >= topPad && y <= topPad + mainPaneHeight) {
        hoverPriceRef.current = roundPriceToDecimals(yToPrice(y), instrument.decimals);
      } else {
        hoverPriceRef.current = null;
      }
    }

    if (zoomBox) {
      setZoomBox((prev) =>
        prev ? { ...prev, currentX: Math.max(0, Math.min(plotWidth, x)) } : null
      );
      return;
    }

    if (draggingAlert) {
      const clampedY = Math.max(topPad, Math.min(topPad + mainPaneHeight, y));
      const nextPrice = roundPriceToDecimals(yToPrice(clampedY), instrument.decimals);
      if (nextPrice > 0) {
        setDraggingAlert((prev) => (prev ? { ...prev, price: nextPrice } : null));
      }
      return;
    }

    if (dragState) {
      const pt = getChartPoint(x, y);
      const target = drawings.find((d) => d.id === dragState.drawingId);
      if (!target) return;

      if (dragState.mode === 'position_handle') {
        const isLong = target.tool === 'long_position';
        const orig = dragState.origPos;
        const minStep = Math.pow(10, -instrument.decimals);
        const origStartTime =
          orig.startTime ?? indexToTimeSec(orig.startIndex, displayCandles, timeframe);
        const origEndTime =
          orig.endTime ?? indexToTimeSec(orig.endIndex, displayCandles, timeframe);

        if (dragState.handle === 'tp') {
          // Independent Take Profit adjustment — Entry & SL untouched!
          const nextTp = isLong
            ? Math.max(orig.entryPrice + minStep, pt.price)
            : Math.max(0.0001, Math.min(orig.entryPrice - minStep, pt.price));
          const updated: PositionDrawingData = {
            ...orig,
            startTime: origStartTime,
            endTime: origEndTime,
            takeProfit: nextTp,
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          setHoveredHandle({
            drawingId: target.id,
            handle: 'tp',
            x,
            y: priceToY(nextTp),
            label: 'Take Profit',
          });
        } else if (dragState.handle === 'sl') {
          // Independent Stop Loss adjustment — Entry & TP untouched!
          const nextSl = isLong
            ? Math.max(0.0001, Math.min(orig.entryPrice - minStep, pt.price))
            : Math.max(orig.entryPrice + minStep, pt.price);
          const updated: PositionDrawingData = {
            ...orig,
            startTime: origStartTime,
            endTime: origEndTime,
            stopLoss: nextSl,
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          setHoveredHandle({
            drawingId: target.id,
            handle: 'sl',
            x,
            y: priceToY(nextSl),
            label: 'Stop Loss',
          });
        } else if (dragState.handle === 'entry') {
          // Moving Entry preserves exact relative distances to TP & SL!
          const dPrice = pt.price - dragState.startPt.price;
          const nextEntry = Math.max(0.0001, orig.entryPrice + dPrice);
          const actualDelta = nextEntry - orig.entryPrice;
          const updated: PositionDrawingData = {
            ...orig,
            startTime: origStartTime,
            endTime: origEndTime,
            entryPrice: nextEntry,
            takeProfit: Math.max(0.0001, orig.takeProfit + actualDelta),
            stopLoss: Math.max(0.0001, orig.stopLoss + actualDelta),
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          setHoveredHandle({
            drawingId: target.id,
            handle: 'entry',
            x,
            y: priceToY(nextEntry),
            label: 'Entry Price',
          });
        } else if (dragState.handle === 'left_time') {
          const unclampedIdx = xToUnclampedIndex(x);
          const nextStart = Math.min(orig.endIndex - 1, unclampedIdx);
          const nextStartTime = indexToTimeSec(nextStart, displayCandles, timeframe);
          const updated: PositionDrawingData = {
            ...orig,
            startIndex: nextStart,
            startTime: Math.min(origEndTime - getTimeframeDurationSeconds(timeframe), nextStartTime),
            endTime: origEndTime,
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          setHoveredHandle({
            drawingId: target.id,
            handle: 'left_time',
            x: indexToX(nextStart),
            y: priceToY(orig.entryPrice),
            label: 'Start Time',
          });
        } else if (dragState.handle === 'right_time') {
          const unclampedIdx = xToUnclampedIndex(x);
          const nextEnd = Math.max(orig.startIndex + 1, unclampedIdx);
          const nextEndTime = indexToTimeSec(nextEnd, displayCandles, timeframe);
          const updated: PositionDrawingData = {
            ...orig,
            endIndex: nextEnd,
            startTime: origStartTime,
            endTime: Math.max(origStartTime + getTimeframeDurationSeconds(timeframe), nextEndTime),
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          setHoveredHandle({
            drawingId: target.id,
            handle: 'right_time',
            x: indexToX(nextEnd),
            y: priceToY(orig.entryPrice),
            label: 'End Time',
          });
        }
        return;
      }

      if (dragState.mode === 'rect_handle') {
        const origP0Resolved = { ...dragState.origP0, index: pointToIndex(dragState.origP0) };
        const origP1Resolved = { ...dragState.origP1, index: pointToIndex(dragState.origP1) };
        const [nextP0, nextP1] = applyRectangleHandleDrag(
          dragState.handle,
          origP0Resolved,
          origP1Resolved,
          pt
        );
        onUpdateDrawing(
          target.id,
          {
            points: [
              { ...nextP0, time: indexToTimeSec(nextP0.index, displayCandles, timeframe) },
              { ...nextP1, time: indexToTimeSec(nextP1.index, displayCandles, timeframe) },
            ],
          },
          false
        );
        return;
      }

      if (dragState.mode === 'anchor') {
        const useShift = isShift || shiftKeyRef.current;
        const otherIndex = dragState.pointIndex === 0 ? 1 : 0;
        const otherPt = target.points.length >= 2 ? target.points[otherIndex] : undefined;
        const effectivePt = useShift
          ? applyShiftConstraintIfNeeded(target.tool, otherPt, x, y, true)
          : pt;
        const nextPts = target.points.map((p, idx) =>
          idx === dragState.pointIndex ? effectivePt : p
        );
        onUpdateDrawing(target.id, { points: nextPts }, false);
      } else if (dragState.mode === 'body') {
        const dIndex = xToUnclampedIndex(x) - dragState.startPt.index;
        const dPrice = pt.price - dragState.startPt.price;
        if (dragState.origPos) {
          const orig = dragState.origPos;
          const spanIdx = Math.max(1, orig.endIndex - orig.startIndex);
          const nextStart = orig.startIndex + dIndex;
          const nextEnd = nextStart + spanIdx;
          const nextStartTime = indexToTimeSec(nextStart, displayCandles, timeframe);
          const origDur =
            orig.startTime && orig.endTime && orig.endTime > orig.startTime
              ? orig.endTime - orig.startTime
              : Math.max(
                  getTimeframeDurationSeconds(timeframe),
                  indexToTimeSec(orig.endIndex, displayCandles, timeframe) -
                    indexToTimeSec(orig.startIndex, displayCandles, timeframe)
                );
          const nextEndTime = nextStartTime + origDur;
          const nextEntry = Math.max(0.0001, orig.entryPrice + dPrice);
          const actualDelta = nextEntry - orig.entryPrice;
          const updated: PositionDrawingData = {
            ...orig,
            startIndex: nextStart,
            endIndex: nextEnd,
            startTime: nextStartTime,
            endTime: nextEndTime,
            entryPrice: nextEntry,
            takeProfit: Math.max(0.0001, orig.takeProfit + actualDelta),
            stopLoss: Math.max(0.0001, orig.stopLoss + actualDelta),
          };
          onUpdateDrawing(
            target.id,
            {
              positionData: updated,
              points: [
                { index: updated.startIndex, price: updated.entryPrice, time: updated.startTime },
                { index: updated.endIndex, price: updated.takeProfit, time: updated.endTime },
              ],
            },
            false
          );
          return;
        }
        const nextPts = dragState.origPoints.map((op) => {
          const nextIdx = op.index + dIndex;
          return {
            index: nextIdx,
            price: Math.max(0.0001, op.price + dPrice),
            time: indexToTimeSec(nextIdx, displayCandles, timeframe),
          };
        });
        onUpdateDrawing(target.id, { points: nextPts }, false);
      }
      return;
    }

    if (isDraggingPriceAxis && priceDragStartRef.current) {
      const dy = y - priceDragStartRef.current.y;
      const factor = Math.max(0.15, Math.min(12, Math.exp(dy / 160)));
      const { startMinPrice, startMaxPrice } = priceDragStartRef.current;
      let nextMin: number;
      let nextMax: number;
      if (visualSettings.logScale && startMinPrice > 0 && startMaxPrice > startMinPrice) {
        const logMin = Math.log(startMinPrice);
        const logMax = Math.log(startMaxPrice);
        const logMid = (logMin + logMax) / 2;
        const logHalf = ((logMax - logMin) / 2) * factor;
        nextMin = Math.max(1e-6, Math.exp(logMid - logHalf));
        nextMax = Math.max(nextMin + 1e-6, Math.exp(logMid + logHalf));
      } else {
        const mid = (startMinPrice + startMaxPrice) / 2;
        const halfSpan = Math.max(1e-7, ((startMaxPrice - startMinPrice) / 2) * factor);
        nextMin = mid - halfSpan;
        nextMax = mid + halfSpan;
      }
      const nextRange = { min: nextMin, max: nextMax };
      manualPriceRangeRef.current = nextRange;
      setManualPriceRange(nextRange);
      setPriceScaleZoom(Math.max(0.2, Math.min(6, priceDragStartRef.current.startZoom * factor)));
      onAutoScaleChange?.(false);
      return;
    }

    if (isPanning && panStartRef.current) {
      const dx = x - panStartRef.current.x;
      const dy = y - panStartRef.current.y;
      const barsPerPx = visibleCountRef.current / Math.max(1, plotWidth);
      const nextOffset = clampRightOffset(
        panStartRef.current.startOffset + dx * barsPerPx,
        totalBars,
        visibleCountRef.current,
        defaultRightWhitespace
      );
      setRightOffset(nextOffset);

      // Free 2D dragging: unlock vertical pan once pointer moves >= 6px vertically (or already unlocked)
      if (!panStartRef.current.verticalUnlocked && Math.abs(dy) >= 6) {
        panStartRef.current.verticalUnlocked = true;
        onAutoScaleChange?.(false);
      }
      if (panStartRef.current.verticalUnlocked) {
        const { startMinPrice, startMaxPrice } = panStartRef.current;
        const fracY = dy / Math.max(1, mainPaneHeight);
        let nextMin: number;
        let nextMax: number;
        if (visualSettings.logScale && startMinPrice > 0 && startMaxPrice > startMinPrice) {
          const logSpan = Math.log(startMaxPrice / startMinPrice);
          const mult = Math.exp(fracY * logSpan);
          nextMin = Math.max(1e-6, startMinPrice * mult);
          nextMax = Math.max(nextMin + 1e-6, startMaxPrice * mult);
        } else {
          const span = Math.max(1e-7, startMaxPrice - startMinPrice);
          const deltaPrice = fracY * span;
          nextMin = startMinPrice + deltaPrice;
          nextMax = startMaxPrice + deltaPrice;
        }
        const nextRange = { min: nextMin, max: nextMax };
        manualPriceRangeRef.current = nextRange;
        setManualPriceRange(nextRange);
      }

      const now = performance.now();
      velocitySamplesRef.current.push({ t: now, x });
      const cutoff = now - 110;
      while (velocitySamplesRef.current.length > 2 && velocitySamplesRef.current[0].t < cutoff) {
        velocitySamplesRef.current.shift();
      }
      return;
    }

    if (brushPoints && (activeTool === 'brush' || activeTool === 'highlighter')) {
      setBrushPoints((prev) => (prev ? [...prev, getChartPoint(x, y)] : null));
      return;
    }

    // Track whether cursor is hovering over the price axis for vertical resize cursor
    const overAxis = x > plotWidth && y >= topPad && y <= topPad + mainPaneHeight;
    if (overAxis !== isHoveringPriceAxis) {
      setIsHoveringPriceAxis(overAxis);
    }

    // Hover Detection for Label Hitbox, Handles & Position Measurement Tooltip
    if (activeTool === 'cursor' && !overAxis && !zoomMode) {
      const labelHit = selectedLabelHitRef.current;
      const isOverLabel = Boolean(
        labelHit &&
          selectedDrawingId &&
          labelHit.drawingId === selectedDrawingId &&
          x >= labelHit.left &&
          x <= labelHit.right &&
          y >= labelHit.top &&
          y <= labelHit.bottom
      );
      setHoveringLabelHit(isOverLabel);

      let foundHandle: HoveredHandleInfo | null = null;
      const hitId = hitTestDrawing(x, y);
      const handleCandidateIds = [selectedDrawingId, hitId].filter(
        (id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i
      );
      for (const cid of handleCandidateIds) {
        const targetObj = drawings.find((d) => d.id === cid);
        if (!targetObj || !isDrawingVisibleOnTimeframe(targetObj, timeframe)) continue;
        if (targetObj.tool === 'long_position' || targetObj.tool === 'short_position') {
          const handles = getPositionHandles(targetObj);
          for (const h of handles) {
            if (Math.hypot(x - h.x, y - h.y) <= 11) {
              foundHandle = h;
              break;
            }
          }
        } else if (targetObj.tool === 'rectangle' && targetObj.points.length >= 2) {
          const handles = getRectHandlesForDrawing(targetObj);
          for (const h of handles) {
            if (Math.hypot(x - h.x, y - h.y) <= 11) {
              foundHandle = h;
              break;
            }
          }
        } else {
          for (let i = 0; i < targetObj.points.length; i++) {
            const ax = pointToX(targetObj.points[i]);
            const ay = priceToY(targetObj.points[i].price);
            if (Math.hypot(x - ax, y - ay) <= 11) {
              foundHandle = {
                drawingId: targetObj.id,
                handle: i,
                x: ax,
                y: ay,
                label: '',
                cursor: 'grab',
              };
              break;
            }
          }
        }
        if (foundHandle) break;
      }
      setHoveredHandle(foundHandle);
      setHoveredDrawingId(hitId);
      if (!hitId) {
        let hitAlId: string | null = null;
        for (const al of alerts) {
          if (al.symbol !== instrument.symbol || al.status === 'Active') {
            if (al.symbol !== instrument.symbol || al.status !== 'Active') continue;
            if (Math.abs(y - priceToY(al.targetPrice)) <= 7) {
              hitAlId = al.id;
              break;
            }
          }
        }
        setHoveredAlertId(hitAlId);
      } else {
        setHoveredAlertId(null);
      }
    } else {
      setHoveringLabelHit(false);
      setHoveredHandle(null);
      setHoveredDrawingId(null);
      setHoveredAlertId(null);
    }
  };

  const startFlickInertia = (velocityBarsPerMs: number) => {
    stopInertia();
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    let vel = Math.max(-0.35, Math.min(0.35, velocityBarsPerMs));
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(48, Math.max(1, now - lastTs));
      lastTs = now;
      const deltaBars = vel * dt;
      let hitBound = false;
      setRightOffset((prev) => {
        const raw = prev + deltaBars;
        const clamped = clampRightOffset(
          raw,
          totalBars,
          visibleCountRef.current,
          defaultRightWhitespace
        );
        if (Math.abs(clamped - raw) > 0.001) hitBound = true;
        return clamped;
      });
      vel *= Math.pow(0.92, dt / 16);
      if (hitBound || Math.abs(vel) < 0.0025) {
        inertiaRafRef.current = null;
        return;
      }
      inertiaRafRef.current = window.requestAnimationFrame(step);
    };

    inertiaRafRef.current = window.requestAnimationFrame(step);
  };

  const finishInteraction = (applyInertia = false, endPos?: { x: number; y: number }) => {
    clearLongPress();
    const candleClickCandidate = candleClickCandidateRef.current;
    candleClickCandidateRef.current = null;
    const hadActiveObjectDrag = Boolean(draggingAlert || dragState || isDraggingPriceAxis);

    if (zoomBox) {
      const dx = Math.abs(zoomBox.currentX - zoomBox.startX);
      const maxVis = Math.max(500, totalBars + defaultRightWhitespace);
      if (dx >= 14) {
        const leftIdx = xToIndex(Math.min(zoomBox.startX, zoomBox.currentX));
        const rightIdx = xToIndex(Math.max(zoomBox.startX, zoomBox.currentX));
        const span = Math.max(12, rightIdx - leftIdx + 2);
        const nextVis = Math.min(maxVis, span);
        const nextOffset = clampRightOffset(
          totalBars - (rightIdx + 1),
          totalBars,
          nextVis,
          defaultRightWhitespace
        );
        setVisibleCount(nextVis);
        setRightOffset(nextOffset);
      } else {
        const nextVis = computeProportionalZoomVisibleBars(
          visibleCountRef.current,
          'in',
          maxVis
        );
        setVisibleCount(nextVis);
        setRightOffset((prevOff) =>
          clampRightOffset(prevOff, totalBars, nextVis, defaultRightWhitespace)
        );
      }
      setZoomBox(null);
      onExitZoomMode?.();
      return;
    }

    if (draggingAlert) {
      const moved = Math.abs(draggingAlert.price - draggingAlert.origPrice) > Math.pow(10, -(instrument.decimals + 1));
      if (moved && draggingAlert.price > 0) {
        onUpdateAlertPrice?.(draggingAlert.id, draggingAlert.price, draggingAlert.version);
      }
      setDraggingAlert(null);
    }

    if (dragState) {
      const target = drawings.find((d) => d.id === dragState.drawingId);
      if (target) {
        onUpdateDrawing(
          target.id,
          {
            points: target.points,
            ...(target.positionData ? { positionData: target.positionData } : {}),
          },
          true
        );
      }
      setDragState(null);
    }

    if (isDraggingPriceAxis) {
      setIsDraggingPriceAxis(false);
      priceDragStartRef.current = null;
    }

    if (isPanning) {
      if (applyInertia && velocitySamplesRef.current.length >= 2) {
        const samples = velocitySamplesRef.current;
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = last.t - first.t;
        if (dt > 8 && dt < 220) {
          const dxPx = last.x - first.x;
          const barsPerPx = visibleCountRef.current / Math.max(1, plotWidth);
          const velocityBarsPerMs = (dxPx * barsPerPx) / dt;
          if (Math.abs(velocityBarsPerMs) > 0.012) {
            startFlickInertia(velocityBarsPerMs);
          }
        }
      }
      setIsPanning(false);
      panStartRef.current = null;
      velocitySamplesRef.current = [];
    }

    // Open candle color popover only on a clean click (<4px movement, no drag/pan/drawing/alert hit)
    if (
      applyInertia &&
      !readOnly &&
      activeTool === 'cursor' &&
      !hadActiveObjectDrag &&
      onChangeVisualSettings &&
      chartStyle !== 'line' &&
      chartStyle !== 'area' &&
      candleClickCandidate &&
      !candleClickCandidate.moved
    ) {
      const endDist = endPos
        ? Math.hypot(endPos.x - candleClickCandidate.x, endPos.y - candleClickCandidate.y)
        : 0;
      if (endDist < 4) {
        const idx = xToIndex(candleClickCandidate.x);
        const c = displayCandles[idx];
        if (c) {
          const cx = indexToX(idx);
          const slotW = plotWidth / Math.max(1, actualCount);
          const candleW = Math.max(2, Math.min(18, slotW * 0.68));
          const xTol = Math.max(4, candleW / 2 + 3);
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const minY = Math.min(yHigh, yLow) - 4;
          const maxY = Math.max(yHigh, yLow) + 4;
          if (
            Math.abs(candleClickCandidate.x - cx) <= xTol &&
            candleClickCandidate.y >= minY &&
            candleClickCandidate.y <= maxY
          ) {
            setCandleColorPopover({ x: candleClickCandidate.x, y: candleClickCandidate.y });
          }
        }
      }
    }

    if (brushPoints && brushPoints.length > 1 && activeTool !== 'cursor') {
      const def = getDrawingToolDef(activeTool);
      const tplCfg = getDefaultConfigForTool(activeTool, templates, effectiveChartTheme);
      onAddDrawing({
        symbol: instrument.symbol,
        tool: activeTool,
        category: def?.category ?? 'shapes',
        points: brushPoints,
        color: tplCfg.color ?? def?.defaultColor ?? '#F0B90B',
        lineWidth: tplCfg.lineWidth ?? (activeTool === 'highlighter' ? 3 : 2),
        lineStyle: tplCfg.lineStyle ?? 'solid',
        opacity: tplCfg.opacity ?? 1,
        visible: true,
        locked: false,
      });
    }
    setBrushPoints(null);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Only handle primary button for mouse; allow touch/pen pointers
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopInertia();
    setContextMenu(null);
    setCandleColorPopover(null);
    candleClickCandidateRef.current = null;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failures
    }

    activePointersRef.current.set(e.pointerId, { x, y });

    // Two-finger gesture: pinch to zoom horizontally & two-finger pan (even in drawing mode!)
    if (activePointersRef.current.size === 2) {
      clearLongPress();
      candleClickCandidateRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) / 2;
      pinchRef.current = {
        dist,
        midX,
        startVisible: visibleCountRef.current,
        startOffset: rightOffsetRef.current,
      };
      // Cancel any single-finger drag/pan/brush that started with the first finger
      setIsPanning(false);
      panStartRef.current = null;
      setDragState(null);
      setDraggingAlert(null);
      setBrushPoints(null);
      velocitySamplesRef.current = [];
      return;
    }

    if (activePointersRef.current.size > 2) return;

    // Touch long-press opens the chart context menu at the touched price level
    if (e.pointerType === 'touch' && x <= plotWidth && y >= topPad && y <= topPad + mainPaneHeight) {
      clearLongPress();
      longPressOriginRef.current = { x, y };
      longPressTimerRef.current = window.setTimeout(() => {
        const price = roundPriceToDecimals(yToPrice(y), instrument.decimals);
        candleClickCandidateRef.current = null;
        setIsPanning(false);
        panStartRef.current = null;
        setDragState(null);
        setBrushPoints(null);
        setContextMenu({ x, y, price });
        longPressTimerRef.current = null;
      }, 520);
    }

    // Vertical drag on the price axis to stretch / compress price scale
    if (x > plotWidth && y >= topPad && y <= topPad + mainPaneHeight) {
      setIsDraggingPriceAxis(true);
      priceDragStartRef.current = {
        y,
        startZoom: priceScaleZoom,
        startOffset: priceScaleOffset,
        startMinPrice: minPrice,
        startMaxPrice: maxPrice,
      };
      return;
    }

    setHoverPos({ x, y });
    velocitySamplesRef.current = [{ t: performance.now(), x }];
    beginInteraction(x, y, e.pointerType === 'touch', e.shiftKey);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (longPressOriginRef.current) {
      if (Math.hypot(x - longPressOriginRef.current.x, y - longPressOriginRef.current.y) > 8) {
        clearLongPress();
      }
    }

    if (candleClickCandidateRef.current && !candleClickCandidateRef.current.moved) {
      if (Math.hypot(x - candleClickCandidateRef.current.x, y - candleClickCandidateRef.current.y) >= 4) {
        candleClickCandidateRef.current.moved = true;
      }
    }

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x, y });
    }

    // Active two-finger pinch-zoom & pan
    if (activePointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const curDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const curMidX = (pts[0].x + pts[1].x) / 2;
      const { dist: startDist, midX: startMidX, startVisible, startOffset } = pinchRef.current;

      const scale = startDist / curDist;
      const maxVis = Math.max(500, totalBars + defaultRightWhitespace);
      const nextVisible = Math.max(12, Math.min(maxVis, startVisible * scale));

      // Keep the anchor bar under the pinch midpoint stable while also applying 2-finger pan
      const anchorFrac = Math.max(0, Math.min(1, startMidX / Math.max(1, plotWidth)));
      const anchorBar = totalBars - startOffset - startVisible * (1 - anchorFrac);
      const panDxBars = ((curMidX - startMidX) / Math.max(1, plotWidth)) * nextVisible;
      const desiredViewEnd = anchorBar + nextVisible * (1 - anchorFrac) - panDxBars;
      const nextOffset = clampRightOffset(
        totalBars - desiredViewEnd,
        totalBars,
        nextVisible,
        defaultRightWhitespace
      );

      setVisibleCount(nextVisible);
      setRightOffset(nextOffset);
      return;
    }

    handlePointerMove(x, y, e.shiftKey);
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release failures
    }

    if (pinchRef.current && activePointersRef.current.size < 2) {
      pinchRef.current = null;
      return;
    }

    if (activePointersRef.current.size === 0) {
      const rect = e.currentTarget.getBoundingClientRect();
      finishInteraction(e.type === 'pointerup', {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }
  };

  // Non-passive native wheel listener: zoom centered on cursor, Shift/Ctrl+wheel (or horizontal trackpad) pans
  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    e.preventDefault();
    stopInertia();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;

    const isHorizontalPan =
      e.shiftKey ||
      e.ctrlKey ||
      (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0);

    if (isHorizontalPan) {
      const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const panBars = (rawDelta / Math.max(1, plotWidth)) * visibleCountRef.current * 0.9;
      setRightOffset((prev) =>
        clampRightOffset(prev - panBars, totalBars, visibleCountRef.current, defaultRightWhitespace)
      );
      return;
    }

    const zoomFactor = e.deltaY > 0 ? 1.12 : 0.89;
    const curVisible = visibleCountRef.current;
    const maxVis = Math.max(500, totalBars + defaultRightWhitespace);
    const nextVisible = Math.max(12, Math.min(maxVis, curVisible * zoomFactor));
    if (Math.abs(nextVisible - curVisible) < 0.01) return;

    const anchorFrac = Math.max(0, Math.min(1, x / Math.max(1, plotWidth)));
    const curOffset = rightOffsetRef.current;
    const anchorBar = totalBars - curOffset - curVisible * (1 - anchorFrac);
    const desiredViewEnd = anchorBar + nextVisible * (1 - anchorFrac);
    const nextOffset = clampRightOffset(
      totalBars - desiredViewEnd,
      totalBars,
      nextVisible,
      defaultRightWhitespace
    );

    setVisibleCount(nextVisible);
    setRightOffset(nextOffset);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const clampedY = Math.max(topPad, Math.min(topPad + mainPaneHeight, y));
    const price = roundPriceToDecimals(yToPrice(clampedY), instrument.decimals);
    setContextMenu({ x, y, price });
  };

  const showScrollToLatest =
    totalBars > 0 && (rightOffset > 2 || rightOffset < -(visibleCount * 0.85));

  const visibleSymbolAlerts = useMemo(() => {
    if (!(visualSettings.alertLinesVisible ?? true)) return [];
    const onlyActive = Boolean(visualSettings.alertOnlyActive);
    return alerts.filter(
      (a) =>
        a.symbol === instrument.symbol &&
        (a.status === 'Active' || (!onlyActive && a.status === 'Triggered'))
    );
  }, [alerts, instrument.symbol, visualSettings.alertLinesVisible, visualSettings.alertOnlyActive]);

  // Global pointer drag support when dragging an alert chip directly
  useEffect(() => {
    if (!draggingAlert) return;
    const onWinMove = (e: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const clampedY = Math.max(topPad, Math.min(topPad + mainPaneHeight, y));
      const nextPrice = roundPriceToDecimals(yToPrice(clampedY), instrument.decimals);
      if (nextPrice > 0) {
        setDraggingAlert((prev) => (prev ? { ...prev, price: nextPrice } : null));
      }
    };
    const onWinUp = () => {
      setDraggingAlert((cur) => {
        if (cur) {
          const moved = Math.abs(cur.price - cur.origPrice) > Math.pow(10, -(instrument.decimals + 1));
          if (moved && cur.price > 0) {
            onUpdateAlertPrice?.(cur.id, cur.price, cur.version);
          }
        }
        return null;
      });
    };
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
    };
  }, [Boolean(draggingAlert), topPad, mainPaneHeight, minPrice, maxPrice, visualSettings.logScale, instrument.decimals, onUpdateAlertPrice]);

  // Part 3: Default to the LIVE latest bar from liveSeriesStore (avoiding stale React prop overwrites),
  // and display a historical bar ONLY while actively hovering it on the canvas.
  const latestLiveBar =
    liveSeriesStore && replayMode !== 'active' && chartStyle !== 'heikin_ashi'
      ? liveSeriesStore.getLatestCandle()
      : null;

  const activeCandle =
    hoveredBarIndex !== null && displayCandles[hoveredBarIndex]
      ? displayCandles[hoveredBarIndex]
      : latestLiveBar ?? displayCandles[displayCandles.length - 1];

  const isUpBar = activeCandle ? activeCandle.close >= activeCandle.open : true;
  const activeToolDef = getDrawingToolDef(activeTool);

  const serverName = getInstrumentServerName(instrument);
  const effectiveDisplayDecimals =
    typeof visualSettings.pricePrecision === 'number' &&
    visualSettings.pricePrecision >= 0 &&
    visualSettings.pricePrecision <= 8
      ? visualSettings.pricePrecision
      : instrument.decimals;
  const activeBarIdx =
    hoveredBarIndex !== null && displayCandles[hoveredBarIndex]
      ? hoveredBarIndex
      : displayCandles.length - 1;
  const barDelta = activeCandle ? activeCandle.close - activeCandle.open : 0;
  const barDeltaPct = activeCandle && activeCandle.open > 0 ? (barDelta / activeCandle.open) * 100 : 0;
  const isLightChart = effectiveChartTheme === 'light';

  const statusLogo = visualSettings.statusLogo ?? true;
  const statusTitleMode = visualSettings.statusTitleMode ?? 'name';
  const statusMarketOpen = visualSettings.statusMarketOpen ?? true;
  const statusOhlc = visualSettings.statusOhlc ?? true;
  const statusBarChange = visualSettings.statusBarChange ?? true;
  const statusVolume = visualSettings.statusVolume ?? true;
  const hasSeriesVolume = useMemo(() => seriesHasVolume(displayCandles), [displayCandles]);
  const showVolumeLegend = statusVolume && hasSeriesVolume;
  const isManualPriceScale =
    manualPriceRange !== null || priceScaleZoom !== 1 || priceScaleOffset !== 0 || !visualSettings.autoScale;

  const statusLastDayChange = visualSettings.statusLastDayChange ?? true;
  const isReplayMode = replayMode === 'selecting' || replayMode === 'active';
  const statusBuySell =
    !isReplayMode &&
    (visualSettings.statusBuySell ?? true) &&
    (visualSettings.tradingBuySellButtons ?? true);

  // Populate imperative OHLC/delta/volume & Buy/Sell/Day spans synchronously before paint without React-owned Text children
  useLayoutEffect(() => {
    const activeIdx =
      activeCandle && displayCandles.length > 0
        ? displayCandles.findIndex((c) => c.time === activeCandle.time)
        : -1;
    const prevCandle = activeIdx > 0 ? displayCandles[activeIdx - 1] : undefined;
    syncOhlcLegendDom(activeCandle, effectiveDisplayDecimals, prevCandle);
    syncBuySellDom(latestLiveBar ?? displayCandles[displayCandles.length - 1], effectiveDisplayDecimals);
  }, [
    activeCandle,
    latestLiveBar,
    displayCandles,
    effectiveDisplayDecimals,
    statusOhlc,
    statusBarChange,
    statusVolume,
    statusBuySell,
    statusLastDayChange,
    instrument.prevClose,
    instrument.change,
    instrument.changePercent,
  ]);
  const statusIndicatorTitles = visualSettings.statusIndicatorTitles ?? true;
  const statusIndicatorInputs = visualSettings.statusIndicatorInputs ?? true;
  const statusIndicatorValues = visualSettings.statusIndicatorValues ?? true;
  const showCountdownBadge =
    !isReplayMode && (visualSettings.showCountdown ?? true) && Boolean(countdownLabel);
  const unifiedStatus = useMemo(
    () =>
      resolveUnifiedMarketStatus({
        instrumentStatus: instrument.status,
        category: instrument.category,
        dataState,
        candlesStale,
        liveTickTimeSec: liveSeriesStore?.getLastTickTimeSec() ?? null,
        lastUpdatedAtIso: instrument.lastUpdatedAt,
        quoteAgeSeconds: instrument.quoteAgeSeconds,
        latestCandleTimeSec,
        timeZone: effectiveTimeZone,
      }),
    [
      instrument.status,
      instrument.category,
      instrument.lastUpdatedAt,
      instrument.quoteAgeSeconds,
      dataState,
      candlesStale,
      liveSeriesStore,
      latestCandleTimeSec,
      effectiveTimeZone,
    ]
  );
  const legendAlpha = Math.max(0, Math.min(0.85, visualSettings.legendOpacity ?? 0));
  const legendBgColor =
    legendAlpha <= 0
      ? 'transparent'
      : isLightChart
      ? `rgba(255, 255, 255, ${legendAlpha})`
      : `rgba(19, 23, 34, ${legendAlpha})`;
  const legendTextShadow = isLightChart
    ? '0 1px 2px rgba(255,255,255,0.95), 0 0 4px rgba(255,255,255,0.85)'
    : '0 1px 2px rgba(0,0,0,0.9), 0 0 6px rgba(0,0,0,0.65)';
  const showPlusAxisBtn = visualSettings.showPlusButton ?? true;
  const activeAlertBadgeColor = visualSettings.alertLineColor || '#D97706';

  const statusTitleText =
    statusTitleMode === 'ticker'
      ? instrument.symbol
      : statusTitleMode === 'description'
      ? `${instrument.name} (${instrument.symbol})`
      : instrument.name;

  const indicatorStatusRows = useMemo(() => {
    if (!statusIndicatorTitles && !statusIndicatorInputs && !statusIndicatorValues) return [];
    const enabled = indicators.filter((ind) => ind.enabled && ind.id !== 'volume');
    if (enabled.length === 0) return [];
    const idx = Math.max(0, activeBarIdx);
    return enabled.map((ind) => {
      const paramValues = Object.values(ind.params);
      const inputsText = paramValues.length > 0 ? `(${paramValues.join(', ')})` : '';
      let valueText = '';
      if (ind.id === 'ema20' && indicatorSeries.ema20?.[idx] != null) {
        valueText = formatPrice(indicatorSeries.ema20[idx] as number, effectiveDisplayDecimals);
      } else if (ind.id === 'ema50' && indicatorSeries.ema50?.[idx] != null) {
        valueText = formatPrice(indicatorSeries.ema50[idx] as number, effectiveDisplayDecimals);
      } else if (ind.id === 'sma200' && indicatorSeries.sma200?.[idx] != null) {
        valueText = formatPrice(indicatorSeries.sma200[idx] as number, effectiveDisplayDecimals);
      } else if (ind.id === 'bb' && indicatorSeries.bb) {
        const m = indicatorSeries.bb.middle[idx];
        const u = indicatorSeries.bb.upper[idx];
        const l = indicatorSeries.bb.lower[idx];
        if (m != null && u != null && l != null) {
          valueText = `${formatPrice(u, effectiveDisplayDecimals)} / ${formatPrice(m, effectiveDisplayDecimals)} / ${formatPrice(l, effectiveDisplayDecimals)}`;
        }
      } else if (ind.id === 'rsi' && indicatorSeries.rsi?.[idx] != null) {
        valueText = (indicatorSeries.rsi[idx] as number).toFixed(2);
      } else if (ind.id === 'macd' && indicatorSeries.macd) {
        const m = indicatorSeries.macd.macd[idx];
        const s = indicatorSeries.macd.signal[idx];
        if (m != null && s != null) {
          valueText = `${m.toFixed(2)} / ${s.toFixed(2)}`;
        }
      }
      return {
        id: ind.id,
        title: ind.shortName || ind.label,
        inputsText,
        valueText,
        color: ind.color,
      };
    });
  }, [
    indicators,
    indicatorSeries,
    activeBarIdx,
    effectiveDisplayDecimals,
    statusIndicatorTitles,
    statusIndicatorInputs,
    statusIndicatorValues,
  ]);

  const unifiedStatusStyle: Record<UnifiedStatusTone, { pill: string; dot: string }> = {
    live: {
      pill: isLightChart
        ? 'bg-[#089981]/12 text-[#067A67] border-[#089981]/30'
        : 'bg-[#089981]/15 text-[#22C55E] border-[#089981]/35',
      dot: 'bg-[#089981]',
    },
    polled: {
      pill: isLightChart
        ? 'bg-[#2962FF]/10 text-[#1E4ED8] border-[#2962FF]/30'
        : 'bg-[#2962FF]/15 text-[#60A5FA] border-[#2962FF]/35',
      dot: 'bg-[#2962FF]',
    },
    extended: {
      pill: isLightChart
        ? 'bg-[#F0B90B]/15 text-[#B45309] border-[#D97706]/30'
        : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35',
      dot: 'bg-[#F0B90B]',
    },
    delayed: {
      pill: isLightChart
        ? 'bg-[#D97706]/12 text-[#B45309] border-[#D97706]/30'
        : 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/35',
      dot: 'bg-[#F0B90B]',
    },
    simulated: {
      pill: isLightChart
        ? 'bg-[#7C3AED]/12 text-[#6D28D9] border-[#7C3AED]/30'
        : 'bg-[#A855F7]/15 text-[#C084FC] border-[#A855F7]/35',
      dot: 'bg-[#A855F7]',
    },
    neutral: {
      pill: isLightChart
        ? 'bg-[#EEF1F7]/75 text-[#4A5060] border-[#DCE1EC]/80'
        : 'bg-[#1E222D]/65 text-[#CBD5E1] border-[#2B313F]/80',
      dot: 'bg-[#787B86]',
    },
    unavailable: {
      pill: isLightChart
        ? 'bg-[#DC2626]/12 text-[#B91C1C] border-[#DC2626]/30'
        : 'bg-[#F23645]/15 text-[#F87171] border-[#F23645]/35',
      dot: 'bg-[#F23645]',
    },
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden select-none">
      {/* Part 2 & 3: Transparent, Compact, Click-Through Chart Legend (candles remain visible underneath) */}
      <div
        className="pointer-events-none absolute top-1.5 left-2.5 z-10 flex flex-col gap-0.5 max-w-[calc(100%-104px)]"
        style={{ textShadow: legendTextShadow }}
      >
        <div
          className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 py-0.5 rounded ${
            legendAlpha > 0.05
              ? isLightChart
                ? 'border border-[#DCE1EC]/60 text-[#131722]'
                : 'border border-[var(--border-subtle)]/50 text-[var(--text-primary)]'
              : isLightChart
              ? 'text-[#131722]'
              : 'text-[var(--text-primary)]'
          }`}
          style={{ backgroundColor: legendBgColor }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {statusLogo && (
              <InstrumentLogo symbol={instrument.symbol} category={instrument.category} size={18} />
            )}
            <span
              className={`font-sans font-semibold text-[13px] sm:text-[12px] truncate ${
                isLightChart ? 'text-[#131722]' : 'text-[var(--text-primary)]'
              }`}
            >
              {statusTitleText}
            </span>
            <span className={`hidden sm:inline ${isLightChart ? 'text-[#8C93A4]' : 'text-[var(--text-muted)]'}`}>·</span>
            <span
              className={`hidden sm:inline font-mono font-semibold text-[11px] ${
                isLightChart ? 'text-[#131722]' : 'text-[var(--text-primary)]'
              }`}
            >
              {formatTimeframeShortLabel(timeframe)}
            </span>
            <span className={`hidden sm:inline ${isLightChart ? 'text-[#8C93A4]' : 'text-[var(--text-muted)]'}`}>·</span>
            <span
              className={`hidden sm:inline font-sans font-medium text-[10.5px] ${
                isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'
              }`}
            >
              {serverName}
            </span>
          </div>

          {/* Part 3: Single unified market status badge (never contradictory "Open" + "Market closed") */}
          {statusMarketOpen && (
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold leading-none ${unifiedStatusStyle[unifiedStatus.tone].pill}`}
              style={{ textShadow: 'none' }}
              title={unifiedStatus.tooltip}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${unifiedStatusStyle[unifiedStatus.tone].dot}`}
              />
              <span className="hidden sm:inline">{unifiedStatus.label}</span>
            </span>
          )}

          {showCountdownBadge && countdownLabel && (
            <span
              className={`hidden sm:inline-flex items-center gap-1 px-1 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <span className={isUpBar ? 'text-[#089981] font-semibold' : 'text-[#F23645] font-semibold'}>
                {countdownLabel}
              </span>
            </span>
          )}

          {activeCandle &&
            (statusOhlc || statusBarChange || statusVolume || statusLastDayChange || compareInstrument) && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] sm:text-[11px] font-mono tabular-nums w-full sm:w-auto">
                {statusOhlc && (
                  <>
                    <span className={`hidden sm:inline ${isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'}`}>
                      O <span ref={ohlcOpenRef} className={isUpBar ? 'text-[#089981]' : 'text-[#F23645]'} />
                    </span>
                    <span className={`hidden sm:inline ${isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'}`}>
                      H <span ref={ohlcHighRef} className={isUpBar ? 'text-[#089981]' : 'text-[#F23645]'} />
                    </span>
                    <span className={`hidden sm:inline ${isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'}`}>
                      L <span ref={ohlcLowRef} className={isUpBar ? 'text-[#089981]' : 'text-[#F23645]'} />
                    </span>
                    <span className={isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'}>
                      <span className="hidden sm:inline">C </span>
                      <span ref={ohlcCloseRef} className={isUpBar ? 'text-[#089981]' : 'text-[#F23645]'} />
                    </span>
                  </>
                )}
                {statusBarChange && (
                  <span ref={ohlcDeltaRef} className={isUpBar ? 'text-[#089981]' : 'text-[#F23645]'} />
                )}
                {showVolumeLegend && (
                  <span className={`hidden sm:inline ${isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-secondary)]'}`}>
                    Vol{' '}
                    <span
                      ref={ohlcVolRef}
                      className={isLightChart ? 'text-[#131722]' : 'text-[var(--text-primary)]'}
                    />
                  </span>
                )}
                {statusLastDayChange && (
                  <span
                    ref={ohlcDayChangeRef}
                    className={`hidden sm:inline ${(instrument.change ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}`}
                  />
                )}
                {compareInstrument && (
                  <span className={isLightChart ? 'text-[#D97706]' : 'text-[#F0B90B]'}>
                    vs {compareInstrument.symbol} (
                    {typeof compareInstrument.changePercent === 'number' &&
                    Number.isFinite(compareInstrument.changePercent)
                      ? `${compareInstrument.changePercent >= 0 ? '+' : ''}${compareInstrument.changePercent.toFixed(2)}%`
                      : '—'}
                    )
                  </span>
                )}
              </div>
            )}
        </div>

        {/* Compact Bid / Spread / Ask Quote Strip (transparent/low-alpha matching legendOpacity) */}
        {statusBuySell && (
          <div className="hidden sm:flex items-center gap-1 text-[10px] font-mono tabular-nums pl-1">
            <div
              className="px-1.5 py-0.5 rounded border border-[#F23645]/55 text-[#F23645] flex items-center gap-1 leading-tight"
              style={{ backgroundColor: legendAlpha > 0 ? legendBgColor : isLightChart ? 'rgba(255,255,255,0.16)' : 'rgba(19,23,34,0.18)' }}
            >
              <span ref={sellPriceRef} className="font-semibold text-[10.5px]" />
              <span className="text-[8px] font-sans font-semibold tracking-wider opacity-85">SELL</span>
            </div>
            <span
              ref={spreadBadgeRef}
              className={`text-[9.5px] px-0.5 ${isLightChart ? 'text-[#4A5060]' : 'text-[var(--text-muted)]'}`}
            />
            <div
              className="px-1.5 py-0.5 rounded border border-[#2962FF]/55 text-[#2962FF] flex items-center gap-1 leading-tight"
              style={{ backgroundColor: legendAlpha > 0 ? legendBgColor : isLightChart ? 'rgba(255,255,255,0.16)' : 'rgba(19,23,34,0.18)' }}
            >
              <span ref={buyPriceRef} className="font-semibold text-[10.5px]" />
              <span className="text-[8px] font-sans font-semibold tracking-wider opacity-85">BUY</span>
            </div>
          </div>
        )}

        {/* Active Indicators Status Strip (transparent/compact matching legendOpacity) */}
        {indicatorStatusRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-1">
            {indicatorStatusRows.map((row) => (
              <div
                key={row.id}
                className={`inline-flex items-center gap-1 px-1 py-0.5 rounded text-[10px] w-fit ${
                  isLightChart ? 'text-[#3A4050]' : 'text-[var(--text-secondary)]'
                }`}
                style={{ backgroundColor: legendBgColor }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: row.color }}
                />
                {statusIndicatorTitles && (
                  <span className="font-semibold">{row.title}</span>
                )}
                {statusIndicatorInputs && row.inputsText && (
                  <span className="font-mono text-[9.5px] opacity-80">{row.inputsText}</span>
                )}
                {statusIndicatorValues && row.valueText && (
                  <span className="font-mono tabular-nums font-medium" style={{ color: row.color }}>
                    {row.valueText}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Active Pine Script Legend Rows (TradingView style: Hide, Settings, Source code {}, Delete, More ...) */}
        {evaluatedPineScripts.length > 0 && (
          <div className="flex flex-col gap-0.5 pl-1">
            {evaluatedPineScripts.map(({ script, result }) => {
              const menuOpen = openPineMenuId === script.id;
              const livePriceNow =
                liveSeriesStore?.getCurrentPrice() ??
                displayCandles[displayCandles.length - 1]?.close ??
                instrument.price;
              return (
                <div
                  key={script.id}
                  className={`group/pine relative pointer-events-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] w-fit max-w-[95%] border transition-colors ${
                    menuOpen
                      ? isLightChart
                        ? 'bg-white/95 border-[#2962FF]/70 text-[#131722] shadow-sm'
                        : 'bg-[#181B22]/95 border-[#2962FF]/70 text-white shadow-sm'
                      : isLightChart
                      ? 'border-transparent hover:bg-white/92 hover:border-[#CBD5E1] text-[#1E293B]'
                      : 'border-transparent hover:bg-[#181B22]/92 hover:border-[#363A45] text-[#E2E8F0]'
                  } ${script.visible ? '' : 'opacity-65'}`}
                  style={{ backgroundColor: menuOpen ? undefined : legendBgColor }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <span className="font-medium truncate">{result.shortTitle}</span>
                  {result.subtitleParams && (
                    <span className="font-mono text-[10px] opacity-75 truncate hidden sm:inline max-w-[380px]">
                      {result.subtitleParams}
                    </span>
                  )}

                  {/* TradingView Action Strip: Hide, Settings, Source Code {}, Delete, More ... */}
                  <div
                    className={`flex items-center gap-0.5 ml-1 shrink-0 transition-opacity ${
                      menuOpen
                        ? 'opacity-100'
                        : !script.visible
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/pine:opacity-100 focus-within:opacity-100'
                    }`}
                  >
                    {onTogglePineScript && (
                      <button
                        type="button"
                        aria-label={script.visible ? `Hide ${result.shortTitle}` : `Show ${result.shortTitle}`}
                        onClick={() => onTogglePineScript(script.id)}
                        className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/12 cursor-pointer"
                      >
                        {script.visible ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}

                    {onOpenPineSettings && (
                      <button
                        type="button"
                        aria-label={`Settings for ${result.shortTitle}`}
                        onClick={() => {
                          setOpenPineMenuId(null);
                          onOpenPineSettings(script.id);
                        }}
                        className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/12 cursor-pointer ${
                          !script.visible && !menuOpen ? 'hidden group-hover/pine:inline-flex' : 'inline-flex'
                        }`}
                      >
                        <Settings className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {onOpenPineSource && (
                      <button
                        type="button"
                        aria-label={`Source code for ${result.shortTitle}`}
                        onClick={() => {
                          setOpenPineMenuId(null);
                          onOpenPineSource(script.id);
                        }}
                        className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/12 cursor-pointer ${
                          !script.visible && !menuOpen ? 'hidden group-hover/pine:inline-flex' : 'inline-flex'
                        }`}
                      >
                        <Braces className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {onRemovePineScript && (
                      <button
                        type="button"
                        aria-label={`Remove ${result.shortTitle}`}
                        onClick={() => {
                          setOpenPineMenuId(null);
                          onRemovePineScript(script.id);
                        }}
                        className={`p-0.5 rounded hover:bg-[#F23645]/15 hover:text-[#F23645] cursor-pointer ${
                          !script.visible && !menuOpen ? 'hidden group-hover/pine:inline-flex' : 'inline-flex'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label={`More options for ${result.shortTitle}`}
                      aria-expanded={menuOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenPineMenuId((cur) => (cur === script.id ? null : script.id));
                      }}
                      className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/12 cursor-pointer ${
                        menuOpen
                          ? 'bg-[#2962FF]/20 text-[#2962FF] inline-flex'
                          : !script.visible
                          ? 'hidden group-hover/pine:inline-flex'
                          : 'inline-flex'
                      }`}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* TradingView-style "..." More Dropdown Menu */}
                  {menuOpen && (
                    <div
                      role="menu"
                      aria-label={`${result.shortTitle} actions`}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute left-full top-0 ml-1 w-[260px] rounded-lg bg-[#181B22] text-[#E2E8F0] border border-[#2E3340] shadow-[0_18px_45px_rgba(0,0,0,0.65)] py-1.5 z-50 text-xs font-sans"
                    >
                      {onCreateAlertAtPrice && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPineMenuId(null);
                            onCreateAlertAtPrice(
                              roundPriceToDecimals(livePriceNow, instrument.decimals)
                            );
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/8 cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2.5 truncate">
                            <Bell className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span className="truncate">Add alert on {result.shortTitle}</span>
                          </span>
                          <span className="text-[10px] font-mono text-[#64748B] shrink-0">Alt + A</span>
                        </button>
                      )}

                      {onReorderPineScript && (
                        <>
                          <div className="my-1 border-t border-[#262B36]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenPineMenuId(null);
                              onReorderPineScript(script.id, 'front');
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                          >
                            <ArrowUpToLine className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span>Bring to front</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenPineMenuId(null);
                              onReorderPineScript(script.id, 'back');
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span>Send to back</span>
                          </button>
                        </>
                      )}

                      <div className="my-1 border-t border-[#262B36]" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenPineMenuId(null);
                          setAboutPineScriptId(script.id);
                        }}
                        className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                      >
                        <Info className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                        <span>About this script...</span>
                      </button>

                      {onOpenPineSource && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPineMenuId(null);
                            onOpenPineSource(script.id);
                          }}
                          className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                        >
                          <Braces className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                          <span>Source code...</span>
                        </button>
                      )}

                      <div className="my-1 border-t border-[#262B36]" />

                      {onDuplicatePineScript && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPineMenuId(null);
                            onDuplicatePineScript(script.id);
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/8 cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2.5">
                            <Copy className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span>Copy</span>
                          </span>
                          <span className="text-[10px] font-mono text-[#64748B]">Ctrl + C</span>
                        </button>
                      )}

                      {onTogglePineScript && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPineMenuId(null);
                            onTogglePineScript(script.id);
                          }}
                          className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                        >
                          {script.visible ? (
                            <EyeOff className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                          ) : (
                            <Eye className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                          )}
                          <span>{script.visible ? 'Hide' : 'Show'}</span>
                        </button>
                      )}

                      {onRemovePineScript && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpenPineMenuId(null);
                            onRemovePineScript(script.id);
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#F23645]/15 hover:text-[#FCA5A5] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-2.5">
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Remove</span>
                          </span>
                          <span className="text-[10px] font-mono text-[#64748B]">Del</span>
                        </button>
                      )}

                      {onOpenObjectTree && (
                        <>
                          <div className="my-1 border-t border-[#262B36]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenPineMenuId(null);
                              onOpenObjectTree();
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                          >
                            <Layers className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span>Object tree</span>
                          </button>
                        </>
                      )}

                      {onOpenPineSettings && (
                        <>
                          <div className="my-1 border-t border-[#262B36]" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenPineMenuId(null);
                              onOpenPineSettings(script.id);
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2.5 hover:bg-white/8 cursor-pointer text-left"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#CBD5E1] shrink-0" />
                            <span>Settings...</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* About Script Compact Card (triggered from More -> About this script...) */}
        {aboutPineScriptId && (() => {
          const entry = evaluatedPineScripts.find((e) => e.script.id === aboutPineScriptId);
          if (!entry) return null;
          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto ml-1 mt-1 w-72 rounded-lg bg-[#181B22] text-[#F1F5F9] border border-[#2E3340] shadow-2xl p-3 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white truncate">{entry.result.title}</span>
                <button
                  type="button"
                  aria-label="Close about script"
                  onClick={() => setAboutPineScriptId(null)}
                  className="p-0.5 rounded text-[#94A3B8] hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-[#94A3B8] font-mono">{entry.result.summary}</p>
              <p className="text-[11px] text-[#CBD5E1]">
                Overlay: {entry.script.overlay ? 'Yes' : 'No'} ·{' '}
                {entry.script.code.split(/\r?\n/).length} lines
              </p>
            </div>
          );
        })()}
      </div>

      {/* Optional Pine Script Dashboard Table Overlays (e.g. LuxAlgo Sessions Dashboard) */}
      {evaluatedPineScripts.map(({ script, result }) => {
        if (!script.visible || !result.ok || !result.dashboard) return null;
        const dash = result.dashboard;
        const posStyle: React.CSSProperties =
          dash.position === 'bottom_left'
            ? { left: 12, bottom: timeAxisHeight + 36 }
            : dash.position === 'bottom_right'
            ? { right: priceAxisWidth + 12, bottom: timeAxisHeight + 36 }
            : { right: priceAxisWidth + 12, top: topPad + 10 };
        const textSizeClass =
          dash.size === 'tiny'
            ? 'text-[9.5px]'
            : dash.size === 'normal'
            ? 'text-[11.5px]'
            : dash.size === 'large' || dash.size === 'huge'
            ? 'text-[12.5px]'
            : 'text-[10.5px]';

        return (
          <div
            key={`dash-${script.id}`}
            style={posStyle}
            className={`pointer-events-none absolute z-20 rounded bg-[#161616]/95 border border-[#2E2E2E] shadow-xl overflow-hidden ${textSizeClass}`}
          >
            <div className="px-2.5 py-1 text-center font-semibold text-[#DBDBDB] border-b border-[#2E2E2E]">
              {dash.title}
            </div>
            <table className="border-collapse">
              <thead>
                <tr className="text-[#808080]">
                  {dash.headers.map((h) => (
                    <th
                      key={h}
                      className={`px-2 py-1 font-medium ${h === 'Session' ? 'text-left' : 'text-right'}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dash.rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        style={{
                          color: cell.color || '#DBDBDB',
                          backgroundColor: cell.bgColor || 'transparent',
                        }}
                        className={`px-2 py-0.5 font-mono ${
                          cell.align === 'left'
                            ? 'text-left font-sans font-semibold'
                            : cell.align === 'center'
                            ? 'text-center'
                            : 'text-right'
                        }`}
                      >
                        {cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}

      {/* Subtle Kestrel Brand Watermark (Bottom-Left) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-8 left-3 z-10 flex items-center gap-1.5 text-xs font-bold tracking-tight select-none ${
          isLightChart ? 'text-[#131722]/35' : 'text-white/25'
        }`}
      >
        <span>Kestrel</span>
      </div>

      {/* Live Inline Text Editor Overlay directly at the Drawing's Canvas Coordinate (TradingView style: clean borderless "Add text") */}
      {inlineLabelEdit && (
        <div
          style={{
            left: inlineLabelEdit.x,
            top: inlineLabelEdit.y,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute z-40 -translate-x-1/2 -translate-y-1/2"
        >
          <input
            type="text"
            autoFocus
            value={inlineLabelEdit.value}
            onChange={(e) =>
              setInlineLabelEdit((prev) => (prev ? { ...prev, value: e.target.value } : null))
            }
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                const trimmed = inlineLabelEdit.value.trim();
                onUpdateDrawing(
                  inlineLabelEdit.drawingId,
                  { text: trimmed, labelText: trimmed },
                  true
                );
                setInlineLabelEdit(null);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setInlineLabelEdit(null);
              }
            }}
            onBlur={() => {
              const trimmed = inlineLabelEdit.value.trim();
              onUpdateDrawing(
                inlineLabelEdit.drawingId,
                { text: trimmed, labelText: trimmed },
                true
              );
              setInlineLabelEdit(null);
            }}
            placeholder="Add text"
            aria-label="Add text"
            style={{
              fontSize: `${Math.max(12, inlineLabelEdit.fontSize)}px`,
              fontFamily: `"${inlineLabelEdit.fontFamily}", Inter, sans-serif`,
              textAlign: inlineLabelEdit.align,
              color: inlineLabelEdit.color,
              width: `${Math.max(9, (inlineLabelEdit.value || 'Add text').length + 2)}ch`,
              minWidth: '84px',
              maxWidth: '320px',
            }}
            className={`px-1 py-0.5 bg-transparent border-0 shadow-none focus:outline-none font-medium ${
              effectiveChartTheme === 'dark'
                ? 'caret-white placeholder:text-[#787B86]'
                : 'caret-[#131722] placeholder:text-[#9598A1]'
            }`}
          />
        </div>
      )}

      {/* Inline Text / Note / Callout Draft (clean borderless "Add text") */}
      {textDraft && (
        <div
          style={{
            left: Math.max(48, Math.min(size.width - 140, textDraft.x)),
            top: Math.max(24, Math.min(size.height - 44, textDraft.y)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute z-30 -translate-y-1/2"
        >
          <input
            type="text"
            autoFocus
            value={textDraft.value}
            onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                const trimmed = textDraft.value.trim();
                if (trimmed) {
                  const def = getDrawingToolDef(textDraft.tool);
                  const tplCfg = getDefaultConfigForTool(textDraft.tool, templates, effectiveChartTheme);
                  const pts =
                    pendingPoints.length >= 2
                      ? pendingPoints
                      : [{ index: textDraft.index, price: textDraft.price }];
                  onAddDrawing({
                    symbol: instrument.symbol,
                    tool: textDraft.tool,
                    category: def?.category ?? 'annotations',
                    points: pts,
                    text: trimmed,
                    color: tplCfg.color ?? def?.defaultColor ?? '#2962FF',
                    textColor: tplCfg.textColor,
                    fontFamily: tplCfg.fontFamily,
                    fontSize: tplCfg.fontSize,
                    textAlign: tplCfg.textAlign,
                    backgroundColor: tplCfg.backgroundColor,
                    borderColor: tplCfg.borderColor,
                    lineWidth: tplCfg.lineWidth ?? 1.5,
                    lineStyle: tplCfg.lineStyle ?? 'solid',
                    opacity: tplCfg.opacity ?? 1,
                    visible: true,
                    visibleIntervals: tplCfg.visibleIntervals,
                    locked: false,
                  });
                }
                setTextDraft(null);
                setPendingPoints([]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTextDraft(null);
                setPendingPoints([]);
              }
            }}
            onBlur={() => {
              const trimmed = textDraft.value.trim();
              if (trimmed) {
                const def = getDrawingToolDef(textDraft.tool);
                const tplCfg = getDefaultConfigForTool(textDraft.tool, templates, effectiveChartTheme);
                const pts =
                  pendingPoints.length >= 2
                    ? pendingPoints
                    : [{ index: textDraft.index, price: textDraft.price }];
                onAddDrawing({
                  symbol: instrument.symbol,
                  tool: textDraft.tool,
                  category: def?.category ?? 'annotations',
                  points: pts,
                  text: trimmed,
                  color: tplCfg.color ?? def?.defaultColor ?? '#2962FF',
                  textColor: tplCfg.textColor,
                  fontFamily: tplCfg.fontFamily,
                  fontSize: tplCfg.fontSize,
                  textAlign: tplCfg.textAlign,
                  backgroundColor: tplCfg.backgroundColor,
                  borderColor: tplCfg.borderColor,
                  lineWidth: tplCfg.lineWidth ?? 1.5,
                  lineStyle: tplCfg.lineStyle ?? 'solid',
                  opacity: tplCfg.opacity ?? 1,
                  visible: true,
                  visibleIntervals: tplCfg.visibleIntervals,
                  locked: false,
                });
              }
              setTextDraft(null);
              setPendingPoints([]);
            }}
            placeholder="Add text"
            aria-label="Add text"
            style={{
              width: `${Math.max(9, (textDraft.value || 'Add text').length + 2)}ch`,
              minWidth: '84px',
              maxWidth: '320px',
            }}
            className={`px-1 py-0.5 text-[13px] font-medium bg-transparent border-0 shadow-none focus:outline-none ${
              effectiveChartTheme === 'dark'
                ? 'text-white caret-white placeholder:text-[#787B86]'
                : 'text-[#131722] caret-[#131722] placeholder:text-[#9598A1]'
            }`}
          />
        </div>
      )}

      {/* Active & Triggered Alert Inline Labels + Drag Handle + Cancel Button */}
      {!readOnly && visibleSymbolAlerts.map((al) => {
        const effectivePrice = draggingAlert?.id === al.id ? draggingAlert.price : al.targetPrice;
        const ay = priceToY(effectivePrice);
        if (ay < topPad || ay > topPad + mainPaneHeight) return null;
        const isActive = al.status === 'Active';
        const isDragged = draggingAlert?.id === al.id;

        if (!isActive) {
          return (
            <div
              key={al.id}
              style={{ right: priceAxisWidth + 18, top: ay - 10 }}
              className="pointer-events-none absolute z-10 h-5 px-1.5 rounded bg-[#089981]/15 border border-[#089981]/35 text-[#089981] text-[10px] font-mono tabular-nums flex items-center gap-1 opacity-75"
            >
              <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />
              <span>Triggered · {formatPrice(al.targetPrice, instrument.decimals)}</span>
            </div>
          );
        }

        return (
          <div
            key={al.id}
            style={{
              right: priceAxisWidth + 8,
              top: ay - 11,
              backgroundColor:
                isDragged || hoveredAlertId === al.id ? '#2962FF' : activeAlertBadgeColor,
              borderColor:
                isDragged || hoveredAlertId === al.id ? '#2962FF' : activeAlertBadgeColor,
            }}
            onMouseEnter={() => setHoveredAlertId(al.id)}
            onMouseLeave={() => setHoveredAlertId((cur) => (cur === al.id ? null : cur))}
            className="absolute z-20 h-[22px] pl-1.5 pr-1 rounded border shadow-sm text-[10px] font-mono tabular-nums text-white flex items-center gap-1 select-none transition-colors"
          >
            <span
              role="slider"
              tabIndex={0}
              aria-label={`Drag alert ${al.condition} ${formatPrice(effectivePrice, instrument.decimals)}`}
              aria-valuenow={effectivePrice}
              title="Drag vertically to move alert price"
              onPointerDown={(e) => {
                e.stopPropagation();
                setContextMenu(null);
                setDraggingAlert({
                  id: al.id,
                  origPrice: al.targetPrice,
                  price: al.targetPrice,
                  version: al.version,
                });
              }}
              className="flex items-center gap-1 cursor-ns-resize pr-0.5"
            >
              <Bell className="w-2.5 h-2.5 shrink-0" />
              <span className="font-sans font-semibold text-[9.5px] max-w-[78px] truncate">
                {al.condition}
              </span>
              <span>{formatPrice(effectivePrice, instrument.decimals)}</span>
            </span>
            {onCancelAlert && (
              <button
                type="button"
                title="Cancel alert"
                aria-label={`Cancel alert at ${formatPrice(al.targetPrice, instrument.decimals)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelAlert(al.id);
                }}
                className="w-4 h-4 rounded-sm hover:bg-black/25 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        );
      })}

      {/* Hover '+' Button on the Price Axis at Crosshair Level (positioned imperatively with zero React commits) */}
      {!readOnly && showPlusAxisBtn && onCreateAlertAtPrice && (
        <button
          ref={axisPlusBtnRef}
          type="button"
          style={{
            display: 'none',
            left: Math.max(4, plotWidth - 22),
            top: topPad,
          }}
          onMouseEnter={() => setHoveringAxisPlus(true)}
          onMouseLeave={() => setHoveringAxisPlus(false)}
          onClick={(e) => {
            e.stopPropagation();
            const curHover = hoverPosRef.current;
            if (!curHover) return;
            const price = roundPriceToDecimals(yToPrice(curHover.y), instrument.decimals);
            onCreateAlertAtPrice(price);
          }}
          title={`Add alert on ${instrument.symbol}`}
          aria-label="Add price alert"
          className="absolute z-20 w-5 h-5 rounded bg-[#131722] hover:bg-[#2962FF] text-white border border-white/25 shadow items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF]"
        >
          <Plus className="w-3 h-3" />
        </button>
      )}

      {/* Current Instrument Logo anchored imperatively next to the Live Market Price badge (zero React commits/tick) */}
      <div
        ref={currentPriceLogoRef}
        aria-hidden="true"
        style={{
          opacity: 0,
          left: 0,
          top: 0,
          willChange: 'transform',
        }}
        className="pointer-events-none absolute z-10 w-[18px] h-[18px] rounded-full ring-1 ring-black/25 dark:ring-white/25 shadow-sm flex items-center justify-center bg-[#131722]/90"
      >
        <InstrumentLogo symbol={instrument.symbol} category={instrument.category} size={18} />
      </div>

      {/* Bottom X-Axis: Purple Thunder (Current Price) + Upcoming Economic Events (disappear once price passes line) */}
      {!readOnly && replayMode !== 'active' && timelineNewsMarkers.length > 0 && (
        <>
          {timelineNewsMarkers.map((marker) => {
            const isActive = activeTimelineNewsMarker?.id === marker.id;
            const isFlashCurrent = marker.kind === 'current_price';
            const isMultiEconomic = marker.kind === 'economic' && marker.items.length > 1;
            const badgeSurface =
              effectiveChartTheme === 'light' ? 'bg-white' : 'bg-[#131722]';
            const ringStyle = isFlashCurrent
              ? isActive
                ? 'border-[#A855F7] ring-2 ring-[#A855F7]/40'
                : 'border-[#A855F7] hover:border-[#9333EA]'
              : marker.highestImpact === 'High'
              ? isActive
                ? 'border-[#F23645] ring-2 ring-[#F23645]/40'
                : 'border-[#F23645] hover:border-[#EF4444]'
              : marker.highestImpact === 'Medium'
              ? isActive
                ? 'border-[#F59E0B] ring-2 ring-[#F59E0B]/40'
                : 'border-[#F59E0B] hover:border-[#D97706]'
              : isActive
              ? 'border-[#64748B] ring-2 ring-[#64748B]/40'
              : 'border-[#64748B] hover:border-[#94A3B8]';
            const countTextClass =
              marker.highestImpact === 'High'
                ? 'text-[#F23645]'
                : marker.highestImpact === 'Medium'
                ? 'text-[#F59E0B]'
                : 'text-[#64748B]';

            return (
              <div
                key={marker.id}
                style={{
                  left: marker.x,
                  bottom: timeAxisHeight + 4,
                }}
                className="absolute z-20 -translate-x-1/2 flex flex-col items-center pointer-events-none"
              >
                <button
                  type="button"
                  aria-label={
                    isFlashCurrent
                      ? `Current price for ${instrument.symbol}`
                      : `Upcoming economic events (${marker.items.length})`
                  }
                  onMouseEnter={() => {
                    setHoveredNewsMarkerId(marker.id);
                    if (pinnedNewsMarkerId && pinnedNewsMarkerId !== marker.id) {
                      setNewsSlideIdx(0);
                    }
                  }}
                  onMouseLeave={() => {
                    setHoveredNewsMarkerId((cur) => (cur === marker.id ? null : cur));
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setNewsSlideIdx(0);
                    setPinnedNewsMarkerId((cur) => (cur === marker.id ? null : marker.id));
                  }}
                  className={`pointer-events-auto relative w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer shadow-md border-[1.5px] ${badgeSurface} ${ringStyle} ${
                    isActive ? 'scale-110' : 'hover:scale-105'
                  }`}
                >
                  {isFlashCurrent ? (
                    <Zap className="w-3.5 h-3.5 text-[#A855F7]" />
                  ) : isMultiEconomic ? (
                    <span className={`text-[11px] font-mono font-bold leading-none ${countTextClass}`}>
                      {marker.items.length}
                    </span>
                  ) : marker.currencyCode ? (
                    <CurrencyFlagLogo code={marker.currencyCode} size={18} />
                  ) : (
                    <span className={`text-[10px] font-mono font-bold leading-none ${countTextClass}`}>
                      1
                    </span>
                  )}
                </button>
              </div>
            );
          })}

          {activeTimelineNewsMarker && (() => {
            const quoteSnap = liveSeriesStore?.getQuoteSnapshot();
            const livePrice =
              quoteSnap?.price ??
              displayCandles[displayCandles.length - 1]?.close ??
              instrument.price;
            const liveBid = quoteSnap?.bid ?? instrument.bid;
            const liveAsk = quoteSnap?.ask ?? instrument.ask;
            const cardWidth = 310;
            const leftClamped = Math.max(
              10,
              Math.min(plotWidth - cardWidth - 10, activeTimelineNewsMarker.x - cardWidth / 2)
            );

            // A. Purple Thunder Popover -> Current Market Price + Latest Updates
            if (activeTimelineNewsMarker.kind === 'current_price') {
              const latestNews = activeTimelineNewsMarker.items;
              const safeIdx = Math.max(0, Math.min(Math.max(0, latestNews.length - 1), newsSlideIdx));
              const currentNews = latestNews[safeIdx];
              const hasLivePrice =
                typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0;
              const hasPrevClose =
                typeof instrument.prevClose === 'number' &&
                Number.isFinite(instrument.prevClose) &&
                instrument.prevClose > 0;
              const dayDelta =
                hasLivePrice && hasPrevClose
                  ? livePrice - instrument.prevClose
                  : instrument.change;
              const dayPct =
                hasLivePrice &&
                hasPrevClose &&
                typeof dayDelta === 'number' &&
                Number.isFinite(dayDelta)
                  ? (dayDelta / instrument.prevClose) * 100
                  : instrument.changePercent;
              const hasDayPct = typeof dayPct === 'number' && Number.isFinite(dayPct);
              const isPos =
                typeof dayDelta === 'number' && Number.isFinite(dayDelta)
                  ? dayDelta >= 0
                  : (dayPct ?? 0) >= 0;

              return (
                <div
                  role="dialog"
                  aria-label="Current market price and latest updates"
                  style={{
                    left: leftClamped,
                    bottom: timeAxisHeight + 36,
                    width: cardWidth,
                  }}
                  onMouseEnter={() => setHoveredNewsMarkerId(activeTimelineNewsMarker.id)}
                  onMouseLeave={() => setHoveredNewsMarkerId(null)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="absolute z-30 rounded-lg bg-[#14171F] text-[#F1F5F9] border border-[#2C313E] border-l-[3px] border-l-[#A855F7] shadow-2xl p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Zap className="w-4 h-4 text-[#A855F7] shrink-0" />
                      <span className="text-[13px] font-semibold text-white">Current price</span>
                    </div>
                    {pinnedNewsMarkerId && (
                      <button
                        type="button"
                        aria-label="Close current price card"
                        onClick={() => {
                          setPinnedNewsMarkerId(null);
                          setHoveredNewsMarkerId(null);
                        }}
                        className="p-0.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Current Instrument Logo + Live Price */}
                  <div className="flex items-center justify-between gap-2 rounded-md bg-[#1D212C] border border-[#2C313E] px-2.5 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <InstrumentLogo
                        symbol={instrument.symbol}
                        category={instrument.category}
                        size={22}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-bold text-white truncate">
                          {instrument.symbol}
                        </div>
                        <div className="text-[10px] text-[#94A3B8] truncate">
                          Bid {formatPrice(liveBid, instrument.decimals)} · Ask{' '}
                          {formatPrice(liveAsk, instrument.decimals)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-bold text-white">
                        {formatPrice(livePrice, instrument.decimals)}
                      </div>
                      <div
                        className={`text-[10.5px] font-mono font-semibold ${
                          !hasDayPct
                            ? 'text-[#94A3B8]'
                            : isPos
                            ? 'text-[#089981]'
                            : 'text-[#F23645]'
                        }`}
                      >
                        {hasDayPct ? `${isPos ? '+' : ''}${dayPct.toFixed(2)}%` : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Latest headline if available */}
                  {currentNews && (
                    <div className="space-y-1 pt-1 border-t border-[#262B36]">
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#94A3B8]">
                        <span>{currentNews.relativeTime} · {currentNews.source}</span>
                        {latestNews.length > 1 && (
                          <div className="flex items-center gap-0.5 font-mono">
                            <button
                              type="button"
                              aria-label="Previous headline"
                              onClick={() =>
                                setNewsSlideIdx((idx) => (idx - 1 + latestNews.length) % latestNews.length)
                              }
                              className="p-0.5 rounded hover:bg-white/10 hover:text-white cursor-pointer"
                            >
                              <ChevronLeft className="w-3 h-3" />
                            </button>
                            <span>{safeIdx + 1}/{latestNews.length}</span>
                            <button
                              type="button"
                              aria-label="Next headline"
                              onClick={() => setNewsSlideIdx((idx) => (idx + 1) % latestNews.length)}
                              className="p-0.5 rounded hover:bg-white/10 hover:text-white cursor-pointer"
                            >
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-[11.5px] font-medium text-[#E2E8F0] leading-snug line-clamp-2">
                        {currentNews.title}
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setPinnedNewsMarkerId(null);
                      setHoveredNewsMarkerId(null);
                      onOpenAllSymbolNews?.();
                    }}
                    className="w-full py-1.5 px-3 rounded-md border border-[#343A47] hover:bg-white/8 text-[12px] font-medium text-[#E2E8F0] transition-colors cursor-pointer text-center"
                  >
                    See all updates
                  </button>
                </div>
              );
            }

            // B. TradingView-Exact Upcoming Economic Events Popover Card
            const items = activeTimelineNewsMarker.items;
            const safeIdx = Math.max(0, Math.min(items.length - 1, newsSlideIdx));
            const currentItem = items[safeIdx];
            const itemCurrency =
              resolveEventCurrencyCode(currentItem, instrument.symbol) ??
              activeTimelineNewsMarker.currencyCode;
            const itemTime = formatEventDateTime(currentItem.timestampSec, effectiveTimeZone);
            const econ = currentItem.economicEvent;
            const impact = currentItem.impact ?? econ?.impact ?? 'Low';
            const activeBars = impact === 'High' ? 3 : impact === 'Medium' ? 2 : 1;
            const accentBorderClass =
              impact === 'High'
                ? 'border-l-[#F23645]'
                : impact === 'Medium'
                ? 'border-l-[#F59E0B]'
                : 'border-l-[#64748B]';

            return (
              <div
                role="dialog"
                aria-label="Economic events"
                style={{
                  left: leftClamped,
                  bottom: timeAxisHeight + 36,
                  width: cardWidth,
                }}
                onMouseEnter={() => setHoveredNewsMarkerId(activeTimelineNewsMarker.id)}
                onMouseLeave={() => setHoveredNewsMarkerId(null)}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className={`absolute z-30 rounded-lg bg-[#14171F] text-[#F1F5F9] border border-[#2C313E] border-l-[3px] ${accentBorderClass} shadow-2xl p-3.5 space-y-2.5`}
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-white">Economic events</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {items.length > 1 && (
                      <div className="flex items-center gap-0.5 text-[10.5px] font-mono text-[#94A3B8]">
                        <button
                          type="button"
                          aria-label="Previous economic event"
                          onClick={() =>
                            setNewsSlideIdx((idx) => (idx - 1 + items.length) % items.length)
                          }
                          className="p-0.5 rounded hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span>
                          {safeIdx + 1}/{items.length}
                        </span>
                        <button
                          type="button"
                          aria-label="Next economic event"
                          onClick={() => setNewsSlideIdx((idx) => (idx + 1) % items.length)}
                          className="p-0.5 rounded hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {pinnedNewsMarkerId && (
                      <button
                        type="button"
                        aria-label="Close economic events card"
                        onClick={() => {
                          setPinnedNewsMarkerId(null);
                          setHoveredNewsMarkerId(null);
                        }}
                        className="p-0.5 rounded text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Timestamp + TradingView 3-bar Signal Strength Indicator */}
                <div className="flex items-center justify-between gap-2 text-[12px] text-[#94A3B8]">
                  <span className="font-mono">
                    {itemTime.fullDateTime}
                    {itemTime.relative ? ` · ${itemTime.relative}` : ''}
                  </span>
                  <span className="inline-flex items-end gap-[2px] h-3" aria-label={`${impact} impact`}>
                    {[1, 2, 3].map((bar) => (
                      <span
                        key={bar}
                        style={{ height: `${bar * 4}px` }}
                        className={`w-[3px] rounded-xs ${
                          bar <= activeBars
                            ? impact === 'High'
                              ? 'bg-[#F23645]'
                              : impact === 'Medium'
                              ? 'bg-[#F59E0B]'
                              : 'bg-[#3B82F6]'
                            : 'bg-[#334155]'
                        }`}
                      />
                    ))}
                  </span>
                </div>

                {/* Currency Flag Logo + Event Title */}
                <div className="flex items-center gap-2">
                  {itemCurrency && <CurrencyFlagLogo code={itemCurrency} size={20} />}
                  <span className="text-[13px] font-semibold text-white leading-snug line-clamp-2">
                    {econ?.event || currentItem.title}
                  </span>
                </div>

                {/* Actual / Forecast / Prior */}
                <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11.5px]">
                  <div>
                    <div className="text-[#94A3B8] text-[11px]">Actual</div>
                    <div className="font-mono font-semibold text-white mt-0.5">
                      {econ?.actual || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#94A3B8] text-[11px]">Forecast</div>
                    <div className="font-mono font-semibold text-[#E2E8F0] mt-0.5">
                      {econ?.forecast || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#94A3B8] text-[11px]">Prior</div>
                    <div className="font-mono font-semibold text-[#E2E8F0] mt-0.5">
                      {econ?.previous || '—'}
                    </div>
                  </div>
                </div>

                {/* CTA button matching TradingView */}
                <button
                  type="button"
                  onClick={() => {
                    setPinnedNewsMarkerId(null);
                    setHoveredNewsMarkerId(null);
                    onOpenAllSymbolNews?.();
                  }}
                  className="w-full py-1.5 px-3 rounded-md border border-[#343A47] hover:bg-white/8 text-[12px] font-medium text-[#E2E8F0] transition-colors cursor-pointer text-center"
                >
                  See all economic events
                </button>
              </div>
            );
          })()}
        </>
      )}

      {/* Right-Click / Touch Long-Press Chart Context Menu */}
      {contextMenu && (
        <ChartContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          containerWidth={size.width}
          containerHeight={size.height}
          symbol={instrument.symbol}
          formattedPrice={formatPrice(contextMenu.price, instrument.decimals)}
          readOnly={readOnly}
          onAddAlert={() => onCreateAlertAtPrice?.(contextMenu.price)}
          onDrawHorizontalLine={() => onDrawHorizontalAtPrice?.(contextMenu.price)}
          onCopyPrice={() => onCopyPrice?.(formatPrice(contextMenu.price, instrument.decimals))}
          onResetView={() => {
            stopInertia();
            setRightOffset(-defaultRightWhitespace);
            setVisibleCount(DEFAULT_VISIBLE_CANDLES);
            setPriceScaleZoom(1);
            setPriceScaleOffset(0);
            setManualPriceRange(null);
            manualPriceRangeRef.current = null;
            onAutoScaleChange?.(true);
            onResetView?.();
          }}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Candle Click Color Customization Popover */}
      {candleColorPopover && onChangeVisualSettings && !readOnly && (
        <CandleColorPopover
          x={candleColorPopover.x}
          y={candleColorPopover.y}
          containerWidth={size.width}
          containerHeight={size.height}
          visualSettings={visualSettings}
          onChange={onChangeVisualSettings}
          onClose={() => setCandleColorPopover(null)}
        />
      )}

      {/* Left-edge non-blocking history status indicators (loading / plan limit / exhausted) */}
      {(loadingOlderHistory || historyEndState === 'backfill_pending') && viewStart <= 180 && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute left-3 bottom-10 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium shadow-xs ${
            isLightChart
              ? 'bg-white/92 border-[#CBD5E1] text-[#334155]'
              : 'bg-[var(--bg-surface)]/92 border-[var(--border-subtle)] text-[var(--text-secondary)]'
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#2962FF] animate-pulse" />
          Loading older history...
        </div>
      )}

      {!loadingOlderHistory && historyEndState === 'plan_limit' && totalBars > 0 && viewStart <= 25 && (
        <div
          role="status"
          aria-live="polite"
          className={`absolute left-3 bottom-10 z-20 flex items-center gap-2 px-2.5 py-1.5 rounded border text-[11px] shadow-sm ${
            isLightChart
              ? 'bg-white/95 border-[#CBD5E1] text-[#131722]'
              : 'bg-[var(--bg-surface)]/95 border-[var(--border-strong)] text-[var(--text-primary)]'
          }`}
        >
          <span className="text-[var(--text-secondary)]">
            History limit reached ({historyLimitBars.toLocaleString()} bars). Upgrade to see more.
          </span>
          <button
            type="button"
            disabled
            title="Pro plan upgrades coming soon"
            className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#2962FF]/15 text-[#2962FF] border border-[#2962FF]/30 opacity-65 cursor-not-allowed"
          >
            Upgrade
          </button>
        </div>
      )}

      {!loadingOlderHistory && historyEndState === 'exhausted' && totalBars > 0 && viewStart <= 25 && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none absolute left-3 bottom-10 z-20 px-2.5 py-1 rounded border text-[11px] shadow-xs ${
            isLightChart
              ? 'bg-white/90 border-[#CBD5E1] text-[#475569]'
              : 'bg-[var(--bg-surface)]/90 border-[var(--border-subtle)] text-[var(--text-muted)]'
          }`}
        >
          No more history available
        </div>
      )}

      {/* Manual Price Scale Reset pill (appears when user dragged price axis or panned vertically) */}
      {isManualPriceScale && (
        <button
          type="button"
          onClick={() => {
            setPriceScaleZoom(1);
            setPriceScaleOffset(0);
            setManualPriceRange(null);
            manualPriceRangeRef.current = null;
            onAutoScaleChange?.(true);
          }}
          aria-label="Reset price scale to Auto-Fit"
          className={`absolute right-2 bottom-9 z-20 px-2 py-0.5 rounded border text-[10px] font-mono font-semibold shadow-sm transition-colors cursor-pointer ${
            isLightChart
              ? 'bg-white/95 border-[#2962FF]/60 text-[#2962FF] hover:bg-[#2962FF] hover:text-white'
              : 'bg-[var(--bg-surface)]/95 border-[#2962FF]/60 text-[#5B8DFF] hover:bg-[#2962FF] hover:text-white'
          }`}
        >
          Auto
        </button>
      )}

      {/* Scroll to Latest Candle button when latest bar is scrolled out of view */}
      {showScrollToLatest && (
        <button
          type="button"
          onClick={() => {
            stopInertia();
            setRightOffset(-defaultRightWhitespace);
          }}
          title="Scroll to latest candle"
          aria-label="Scroll to latest candle"
          className={`absolute right-[86px] bottom-10 z-20 w-9 h-9 rounded-full border shadow-lg flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
            isLightChart
              ? 'bg-white/95 border-[#CBD5E1] text-[#131722] hover:bg-[#F1F5F9]'
              : 'bg-[var(--bg-surface)]/95 border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
          }`}
        >
          <ChevronsRight className="w-4 h-4" />
        </button>
      )}

      <canvas
        ref={canvasRef}
        style={{
          touchAction: 'none',
          cursor:
            isDraggingPriceAxis || isHoveringPriceAxis || draggingAlert || hoveredAlertId
              ? 'ns-resize'
              : zoomMode
              ? 'zoom-in'
              : hoveringLabelHit && activeTool === 'cursor'
              ? 'text'
              : dragState?.mode === 'rect_handle'
              ? dragState.handle === 'nw' || dragState.handle === 'se'
                ? 'nwse-resize'
                : dragState.handle === 'ne' || dragState.handle === 'sw'
                ? 'nesw-resize'
                : dragState.handle === 'n' || dragState.handle === 's'
                ? 'ns-resize'
                : 'ew-resize'
              : dragState
              ? 'move'
              : hoveredHandle?.cursor
              ? hoveredHandle.cursor
              : hoveredHandle
              ? 'grab'
              : activeTool === 'cursor'
              ? isPanning
                ? 'grabbing'
                : cursorMode === 'eraser'
                ? hoveredDrawingId
                  ? 'pointer'
                  : 'cell'
                : hoveredDrawingId
                ? 'pointer'
                : cursorMode === 'arrow' || !crosshairEnabled
                ? 'default'
                : 'crosshair'
              : 'crosshair',
        }}
        onContextMenu={handleCanvasContextMenu}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onDoubleClick={handleDoubleClick}
        onPointerLeave={() => {
          if (activePointersRef.current.size === 0 && !hoveringAxisPlus) {
            setHoverPos(null);
            setHoveredDrawingId(null);
            setHoveredHandle(null);
            setHoveringLabelHit(false);
            setHoveredAlertId(null);
            setIsHoveringPriceAxis(false);
            if (hoverPriceRef) hoverPriceRef.current = null;
          }
        }}
        className="block w-full h-full touch-none"
      />
    </div>
  );
});
