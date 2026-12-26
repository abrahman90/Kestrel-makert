export type MarketCategory = 'All' | 'Forex' | 'Crypto' | 'Stocks' | 'Indices' | 'Commodities';

export type NavSection =
  | 'overview'
  | 'charts'
  | 'markets'
  | 'screener'
  | 'watchlists'
  | 'technical'
  | 'alerts'
  | 'news'
  | 'calendar'
  | 'portfolio'
  | 'settings';

export type Timeframe =
  | '1m'
  | '2m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '45m'
  | '1h'
  | '2h'
  | '3h'
  | '4h'
  | '1D'
  | '1W'
  | '1M'
  | '3M'
  | '6M'
  | '12M';

export type ChartStyle = 'candles' | 'hollow' | 'line' | 'area' | 'heikin_ashi';

export type DrawingCategoryId =
  | 'lines'
  | 'channels'
  | 'pitchforks'
  | 'fibonacci'
  | 'gann'
  | 'forecasting'
  | 'volume'
  | 'measurement'
  | 'shapes'
  | 'annotations';

export type DrawingTool =
  | 'cursor'
  // Category A: Lines
  | 'trendline'
  | 'ray'
  | 'info_line'
  | 'extended_line'
  | 'trend_angle'
  | 'horizontal'
  | 'horizontal_ray'
  | 'vertical'
  | 'cross_line'
  // Category B: Channels
  | 'parallel_channel'
  | 'regression_trend'
  | 'flat_top_bottom'
  | 'disjoint_channel'
  // Category C: Pitchforks
  | 'pitchfork'
  | 'schiff_pitchfork'
  | 'modified_schiff_pitchfork'
  // Category D: Fibonacci Tools
  | 'fibonacci'
  | 'fib_extension'
  | 'fib_channel'
  | 'fib_time_zone'
  | 'fib_speed_resistance'
  | 'trend_fib_time'
  | 'fib_circles'
  | 'fib_spirals'
  | 'fib_wedge'
  | 'fib_fan'
  // Category E: Gann Tools
  | 'gann_box'
  | 'gann_square'
  | 'gann_square_fixed'
  // Category F: Forecasting & Measurement
  | 'long_position'
  | 'short_position'
  | 'bar_pattern'
  | 'ghost_feed'
  | 'projection'
  | 'date_price_range'
  // Category G: Volume-Based Tools
  | 'anchored_vwap'
  | 'fixed_range_vp'
  | 'anchored_vp'
  // Category H: Measurement Tools
  | 'price_range'
  | 'date_range'
  | 'measure'
  // Category I: Geometric Shapes
  | 'brush'
  | 'highlighter'
  | 'arrow_marker'
  | 'arrow'
  | 'arrow_up'
  | 'arrow_down'
  | 'rectangle'
  | 'rotated_rectangle'
  | 'path'
  | 'circle'
  | 'ellipse'
  | 'polyline'
  | 'triangle'
  | 'arc'
  // Category J: Annotation & Text Tools
  | 'text'
  | 'note'
  | 'price_note'
  | 'pin'
  | 'table'
  | 'callout'
  | 'comment'
  | 'price_label'
  | 'signpost'
  | 'flag_mark'
  | 'image';

export type LineStyle = 'solid' | 'dashed' | 'dotted';
export type TextAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'top' | 'middle' | 'bottom';
export type MagnetMode = 'off' | 'weak' | 'strong';
export type CursorMode = 'cross' | 'arrow' | 'eraser';

export interface FibLevelConfig {
  ratio: number;
  enabled: boolean;
  color: string;
}

export interface PositionDrawingData {
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
  startTime?: number; // Unix timestamp in seconds (canonical time coordinate)
  endTime?: number; // Unix timestamp in seconds (canonical time coordinate)
  startIndex: number;
  endIndex: number;
  positionSize: number;
  profitColor: string;
  lossColor: string;
  entryColor: string;
  showPriceLabels?: boolean;
  compactStats?: boolean;
  alwaysShowStats?: boolean;
}

export interface ChartDrawing {
  id: string;
  symbol: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  category: DrawingCategoryId;
  name: string;
  groupName: string;
  points: { index: number; price: number; time?: number }[];
  color: string;
  fillColor?: string;
  fillOpacity?: number;
  textColor?: string;
  lineWidth: number;
  lineStyle: LineStyle;
  opacity: number; // 0.1 - 1
  fontFamily?: string;
  fontSize?: number;
  textAlign?: TextAlign;
  textVAlign?: TextVAlign;
  backgroundColor?: string;
  borderColor?: string;
  extendLeft?: boolean;
  extendRight?: boolean;
  showBorder?: boolean;
  showBackground?: boolean;
  showMiddleLine?: boolean;
  middleLineColor?: string;
  middleLineWidth?: number;
  middleLineStyle?: LineStyle;
  visible: boolean;
  visibleIntervals?: Timeframe[];
  locked: boolean;
  text?: string;
  labelText?: string;
  showLabels?: boolean;
  fibLevels?: FibLevelConfig[];
  tableRows?: string[][];
  positionData?: PositionDrawingData;
  version?: number;
  layoutId?: string;
}

export interface LayoutVisibleRange {
  fromTime?: number;
  toTime?: number;
  visibleCount?: number;
  rightOffset?: number;
}

export interface LayoutPairState {
  timeframe: Timeframe;
  visibleRange?: LayoutVisibleRange;
}

export interface LayoutIndicatorEntry {
  id: IndicatorConfig['id'];
  enabled: boolean;
  color?: string;
  params?: Record<string, number>;
}

export interface ChartLayoutSettingsData {
  chartTheme?: 'light' | 'dark';
  timezone?: string;
  scaleMode?: 'normal' | 'log' | 'percent';
  autoScale?: boolean;
  rightOffsetBars?: number;
  showGrid?: boolean;
  showPriceLine?: boolean;
  showVolume?: boolean;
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

export interface ChartLayoutUiData {
  rightPanelOpen?: boolean;
  rightPanelTab?: 'market' | 'objects';
  objectTreeOpen?: boolean;
  hideAllDrawings?: boolean;
  lockAllDrawings?: boolean;
  crosshairEnabled?: boolean;
}

export interface ChartLayoutData {
  schemaVersion: number;
  pairs: string[];
  activePair?: string;
  pairStates?: Record<string, LayoutPairState>;
  chartType?: ChartStyle;
  indicators?: LayoutIndicatorEntry[];
  settings?: ChartLayoutSettingsData;
  ui?: ChartLayoutUiData;
}

export interface ChartLayoutSummaryDto {
  id: string;
  name: string;
  updatedAt: string;
  pairCount: number;
  isLastOpened: boolean;
  version: number;
  autoSave: boolean;
}

export interface ChartLayoutDto {
  id: string;
  name: string;
  data: ChartLayoutData;
  version: number;
  autoSave: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LayoutShareDto {
  id: string;
  layoutId: string;
  snapshotMode: boolean;
  createdAt: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  active: boolean;
}

export interface CreatedLayoutShareDto {
  id: string;
  layoutId: string;
  token: string;
  sharePath: string;
  snapshotMode: boolean;
  createdAt: string;
  expiresAt?: string | null;
}

export type BackendChartDrawingDto = Omit<ChartDrawing, 'points'> & {
  points: { time?: number; price: number; index?: number }[];
};

export interface SharedLayoutSnapshotDto {
  name: string;
  data: ChartLayoutData;
  drawings: BackendChartDrawingDto[];
  snapshotMode: boolean;
  updatedAt: string;
}

export interface DrawingTemplateConfig {
  color: string;
  fillColor?: string;
  fillOpacity?: number;
  textColor?: string;
  lineWidth: number;
  lineStyle: LineStyle;
  opacity: number;
  fontFamily?: string;
  fontSize?: number;
  textAlign?: TextAlign;
  textVAlign?: TextVAlign;
  text?: string;
  backgroundColor?: string;
  borderColor?: string;
  extendLeft?: boolean;
  extendRight?: boolean;
  showBorder?: boolean;
  showBackground?: boolean;
  showMiddleLine?: boolean;
  middleLineColor?: string;
  middleLineWidth?: number;
  middleLineStyle?: LineStyle;
  showLabels?: boolean;
  fibLevels?: FibLevelConfig[];
  visibleIntervals?: Timeframe[];
  positionStyle?: {
    profitColor: string;
    lossColor: string;
    entryColor: string;
    positionSize?: number;
    showPriceLabels?: boolean;
    compactStats?: boolean;
    alwaysShowStats?: boolean;
  };
}

export interface DrawingTemplate {
  id: string;
  name: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  category: DrawingCategoryId;
  isSystemDefault?: boolean;
  isDefaultForTool?: boolean;
  createdAt: string;
  updatedAt: string;
  config: DrawingTemplateConfig;
}

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  dataSource?: string;
  quoteAgeSeconds?: number | null;
}

export interface Instrument {
  symbol: string;
  name: string;
  exchange: string;
  category: Exclude<MarketCategory, 'All'>;
  price: number;
  prevClose: number;
  change: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  high52w: number;
  low52w: number;
  bid: number;
  ask: number;
  spread: string;
  volume24h: number;
  volumeLabel: string;
  marketCap?: number; // USD billions if applicable
  marketCapLabel?: string;
  decimals: number;
  status: 'Open' | 'Extended' | 'Closed' | '24/7' | 'Unavailable';
  rsi14: number;
  maSignal: 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  sectorOrBase: string;
  sparkline: number[];
  dataState?: 'LIVE' | 'POLLED' | 'DELAYED' | 'SIMULATED' | 'STALE' | 'CLOSED' | 'NO_DATA' | 'UNAVAILABLE';
  dataStatus?: 'LIVE' | 'DELAYED' | 'SIMULATED' | 'STALE' | 'CLOSED' | 'NO_DATA' | 'UNAVAILABLE';
  providerName?: string;
  lastUpdatedAt?: string | null;
  delaySeconds?: number | null;
  dataSource?: string;
  quoteAgeSeconds?: number | null;
  noData?: boolean;
}

export interface IndicatorConfig {
  id: 'ema20' | 'ema50' | 'sma200' | 'bb' | 'volume' | 'rsi' | 'macd';
  label: string;
  shortName: string;
  category: 'Overlay' | 'Oscillator';
  enabled: boolean;
  color: string;
  params: Record<string, number>;
}

export interface WatchlistGroup {
  id: string;
  name: string;
  symbols: string[];
}

export type AlertCondition = 'Crossing' | 'Crossing Up' | 'Crossing Down' | 'Greater Than' | 'Less Than';

export type AlertStatus = 'Active' | 'Triggered' | 'Expired' | 'Cancelled';

export interface PriceAlert {
  id: string;
  symbol: string;
  condition: AlertCondition;
  targetPrice: number;
  currentPriceAtCreate: number;
  notificationMethod: ('In-App' | 'Email' | 'Webhook')[];
  status: AlertStatus;
  createdAt: string;
  triggeredAt?: string;
  expiresAt: string;
  note?: string;
  repeatMode?: string;
  version?: number;
  liveDataAvailable?: boolean;
  feedStatus?: 'LIVE' | 'NO_LIVE_DATA';
  dataWarning?: string;
}

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  content: string[];
  category: Exclude<MarketCategory, 'All'> | 'Macro';
  source: string;
  author: string;
  publishedAt: string;
  readTime: string;
  relatedSymbols: string[];
  imageUrl?: string;
  url?: string;
  sentiment: 'Bullish' | 'Bearish' | 'Neutral';
}

export interface NewsProviderStatus {
  provider: string;
  state: 'ACTIVE' | 'DEGRADED' | 'DISABLED' | 'SEED';
  lastSyncAt: string | null;
  itemCount: number;
  attribution: string;
  disclaimer: string;
}

export type ImpactLevel = 'Low' | 'Medium' | 'High';

export interface EconomicEvent {
  id: string;
  date: string;
  time: string;
  country: string;
  currency: string;
  event: string;
  impact: ImpactLevel;
  previous: string;
  forecast: string;
  actual: string;
  surprise?: 'positive' | 'negative' | 'inline';
  description: string;
}

export interface PortfolioHolding {
  id: string;
  symbol: string;
  accountType: 'Simulated' | 'Real';
  quantity: number;
  avgEntryPrice: number;
  allocationTargetPct: number;
}

export interface PortfolioTransaction {
  id: string;
  timestamp: string;
  accountType: 'Simulated' | 'Real';
  symbol: string;
  side: 'Buy' | 'Sell' | 'Dividend' | 'Deposit';
  quantity: number;
  price: number;
  totalUsd: number;
  feeUsd: number;
  status: 'Settled' | 'Executed';
}

export interface ScreenerPreset {
  id: string;
  name: string;
  category: MarketCategory;
  minChangePct: string;
  maxChangePct: string;
  minRsi: string;
  maxRsi: string;
  maFilter: 'All' | 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';
  minPrice: string;
  maxPrice: string;
}

export interface UserSettingsState {
  fullName: string;
  email: string;
  roleTitle: string;
  timezone: string;
  baseCurrency: 'USD' | 'EUR' | 'GBP' | 'JPY';
  defaultTimeframe: Timeframe;
  confirmOrderTicket: boolean;
  liveTickSimulation: boolean;
  twoFactorEnabled: boolean;
  sessionTimeoutMins: number;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifySound: boolean;
  notifySoundVolume?: number;
  notifyEconomicHigh: boolean;
  language: 'English (US)' | 'English (UK)' | 'Deutsch' | 'Français' | '日本語';
  connectedAccounts: {
    id: string;
    provider: string;
    accountLabel: string;
    status: 'Connected' | 'Disconnected';
    lastSync: string;
  }[];
}
