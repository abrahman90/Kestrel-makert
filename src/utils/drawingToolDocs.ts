import {
  ALL_DRAWING_TOOLS,
  DRAWING_CATEGORIES,
  DrawingToolDef,
} from '../data/drawingToolsCatalog';
import { DrawingTool } from '../types/market';

export type DrawableToolId = Exclude<DrawingTool, 'cursor'>;

export const FAVORITE_DRAWING_TOOLS_STORAGE_KEY = 'kestrel_favorite_drawing_tools_v1';
export const SHOW_FAVORITES_BAR_STORAGE_KEY = 'kestrel_show_favorites_bar_v1';
export const FAVORITES_BAR_POS_STORAGE_KEY = 'kestrel_favorites_bar_pos_v1';

export const DEFAULT_FAVORITE_DRAWING_TOOLS: DrawableToolId[] = [
  'trendline',
  'ray',
  'horizontal',
  'fibonacci',
  'rectangle',
  'long_position',
];

const VALID_DRAWABLE_IDS = new Set<string>(ALL_DRAWING_TOOLS.map((t) => t.id));

export function isValidDrawableToolId(id: string): id is DrawableToolId {
  return VALID_DRAWABLE_IDS.has(id);
}

export function loadFavoriteDrawingTools(storage?: Pick<Storage, 'getItem'>): DrawableToolId[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return [...DEFAULT_FAVORITE_DRAWING_TOOLS];
  try {
    const raw = store.getItem(FAVORITE_DRAWING_TOOLS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_FAVORITE_DRAWING_TOOLS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_FAVORITE_DRAWING_TOOLS];
    const valid: DrawableToolId[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && isValidDrawableToolId(item) && !valid.includes(item)) {
        valid.push(item);
      }
    }
    return valid;
  } catch {
    return [...DEFAULT_FAVORITE_DRAWING_TOOLS];
  }
}

export function saveFavoriteDrawingTools(
  tools: DrawableToolId[],
  storage?: Pick<Storage, 'setItem'>
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(FAVORITE_DRAWING_TOOLS_STORAGE_KEY, JSON.stringify(tools));
  } catch {
    // ignore quota / private-mode storage errors
  }
}

export function toggleFavoriteDrawingTool(
  current: DrawableToolId[],
  toolId: DrawableToolId
): DrawableToolId[] {
  if (current.includes(toolId)) {
    return current.filter((id) => id !== toolId);
  }
  return [...current, toolId];
}

export interface DocTextSegment {
  text: string;
  linkToolId?: DrawableToolId;
}

export type DrawingDiagramKind =
  | 'trendline'
  | 'ray'
  | 'info_line'
  | 'extended_line'
  | 'trend_angle'
  | 'horizontal'
  | 'horizontal_ray'
  | 'vertical'
  | 'cross_line'
  | 'channel'
  | 'pitchfork'
  | 'fib_retracement'
  | 'fib_extension'
  | 'gann'
  | 'long_position'
  | 'short_position'
  | 'measure'
  | 'volume_profile'
  | 'vwap'
  | 'rectangle'
  | 'circle'
  | 'triangle'
  | 'brush'
  | 'arrow'
  | 'path'
  | 'text'
  | 'callout';

export interface DrawingToolDoc {
  id: DrawableToolId;
  name: string;
  title: string;
  categoryLabel: string;
  shortcut?: string;
  application: DocTextSegment[][];
  howToDraw: string[];
  tips: string[];
  diagramKind: DrawingDiagramKind;
  diagramCallout: string;
  relatedTools: DrawableToolId[];
}

interface CustomDocOverride {
  application: DocTextSegment[][];
  howToDraw: string[];
  tips: string[];
  diagramKind: DrawingDiagramKind;
  diagramCallout: string;
  relatedTools: DrawableToolId[];
}

const CUSTOM_DOCS: Partial<Record<DrawableToolId, CustomDocOverride>> = {
  trendline: {
    application: [
      [
        {
          text: 'The Trend Line is the most widely used technical drawing tool for identifying market direction, dynamic support, and resistance. Unlike a ',
        },
        { text: 'ray', linkToolId: 'ray' },
        { text: ' or ' },
        { text: 'extended line', linkToolId: 'extended_line' },
        {
          text: ', a standard Trend Line connects two exact anchor points so you can mark swing highs, swing lows, and breakout boundaries cleanly.',
        },
      ],
    ],
    howToDraw: [
      'Select Trend Line (Alt+T) from the left drawing toolbar or your Favorites bar.',
      'Click the first swing low or swing high on the chart to set the origin point.',
      'Move your cursor to the second swing point and click again to finish the line.',
    ],
    tips: [
      'Hold Shift while placing the second point to snap the line to 45-degree angles.',
      'Enable Weak or Strong Magnet mode to snap endpoints precisely to candle OHLC values.',
      'Use the floating settings toolbar after selecting the line to extend left/right or attach a price alert.',
    ],
    diagramKind: 'trendline',
    diagramCallout:
      'A Trend Line connecting two consecutive higher lows to define rising support along an uptrend.',
    relatedTools: ['ray', 'extended_line', 'info_line', 'parallel_channel'],
  },
  ray: {
    application: [
      [
        { text: 'The ray is similar to the ' },
        { text: 'horizontal ray', linkToolId: 'horizontal_ray' },
        {
          text: ' except that it can be orientated in any direction. The first point of a ray defines the origin, and the second point defines the direction. To draw it, place the initial point at any location on the chart and the second point in the desired direction. The ray will extend in that direction indefinitely.',
        },
      ],
    ],
    howToDraw: [
      'Select Ray from the Trend Line Tools menu (or pin it to your Favorites bar).',
      'Click the origin candle or price point where the ray begins.',
      'Click a second anchor point in your desired direction — the ray projects forward infinitely.',
    ],
    tips: [
      'Use Ray when projecting an active trendline forward into future candles without extending backward.',
      'Compare with Extended Line when you want infinite projection in both directions.',
      'Double-click the drawn Ray to customize color, stroke style, coordinates, or alerts.',
    ],
    diagramKind: 'ray',
    diagramCallout:
      'A Ray used to draw a trendline which shows support in an uptrend. Unlike a Horizontal Ray, a standard Ray can be drawn in any direction. In this example, the Ray is drawn diagonally to show a trend.',
    relatedTools: ['horizontal_ray', 'trendline', 'extended_line', 'trend_angle'],
  },
  info_line: {
    application: [
      [
        {
          text: 'The Info Line combines a standard ',
        },
        { text: 'trend line', linkToolId: 'trendline' },
        {
          text: ' with a live statistics readout badge showing price change, percentage move, pip distance, bar count, elapsed time, and slope angle between its two endpoints.',
        },
      ],
    ],
    howToDraw: [
      'Select Info Line from the Lines section of the drawing toolbar.',
      'Click the starting swing point on the chart.',
      'Click the ending swing point — the readout card updates dynamically whenever you drag either handle.',
    ],
    tips: [
      'Ideal for measuring impulse leg strength and comparing swing velocity across timeframes.',
      'Use alongside Date and Price Range when you want a rectangular box readout instead of a sloped line.',
    ],
    diagramKind: 'info_line',
    diagramCallout:
      'An Info Line displaying price delta, percentage gain, bar count, and angle directly next to the segment.',
    relatedTools: ['trendline', 'trend_angle', 'date_price_range', 'price_range'],
  },
  extended_line: {
    application: [
      [
        {
          text: 'The Extended Line works like a ',
        },
        { text: 'trend line', linkToolId: 'trendline' },
        { text: ' and ' },
        { text: 'ray', linkToolId: 'ray' },
        {
          text: ', except it projects infinitely in both directions past both anchor points. Traders use it to check whether a current trendline aligns with historical pivots.',
        },
      ],
    ],
    howToDraw: [
      'Choose Extended Line from the Lines menu.',
      'Click the first pivot point on the chart.',
      'Click the second pivot point to lock the slope across the entire chart history and future.',
    ],
    tips: [
      'Great for spotting long-term structural symmetry and multi-month support/resistance flips.',
      'Drag either handle to pivot the entire infinite line around the opposite anchor.',
    ],
    diagramKind: 'extended_line',
    diagramCallout:
      'An Extended Line projecting infinitely both left and right through two swing pivots.',
    relatedTools: ['trendline', 'ray', 'parallel_channel'],
  },
  trend_angle: {
    application: [
      [
        {
          text: 'The Trend Angle tool is similar to a ',
        },
        { text: 'trend line', linkToolId: 'trendline' },
        {
          text: ', adding an explicit degree readout and horizontal reference arc so you can quantify the steepness of a rally or selloff.',
        },
      ],
    ],
    howToDraw: [
      'Select Trend Angle from the Lines menu.',
      'Click the starting pivot to anchor the horizontal baseline.',
      'Click the second pivot to lock the angle measurement in degrees.',
    ],
    tips: [
      'Note that visual angle depends on the current price-to-bar zoom ratio unless price scale is locked.',
      'Use to compare momentum steepness between consecutive waves.',
    ],
    diagramKind: 'trend_angle',
    diagramCallout:
      'A Trend Angle measuring the exact inclination angle of a bullish impulse relative to horizontal.',
    relatedTools: ['trendline', 'info_line', 'ray'],
  },
  horizontal: {
    application: [
      [
        {
          text: 'The Horizontal Line spans the entire width of the chart at a single price level. It is the primary tool for marking key support, resistance, previous day highs/lows, and liquidity levels. Use ',
        },
        { text: 'horizontal ray', linkToolId: 'horizontal_ray' },
        { text: ' if you only want the line to extend to the right from a specific bar.' },
      ],
    ],
    howToDraw: [
      'Select Horizontal Line (Alt+H) from the drawing toolbar.',
      'Hover to your target price level and click once to place the line.',
    ],
    tips: [
      'Attach an automated price alert directly from the selected line floating toolbar.',
      'Add a short inline label (e.g. "Daily High" or "PDL") in the line settings to keep levels organized.',
    ],
    diagramKind: 'horizontal',
    diagramCallout:
      'A Horizontal Line marking a key resistance breakout level across the full chart.',
    relatedTools: ['horizontal_ray', 'vertical', 'cross_line', 'rectangle'],
  },
  horizontal_ray: {
    application: [
      [
        {
          text: 'The Horizontal Ray places a perfectly flat price line starting at your chosen bar and extending infinitely to the right. Unlike a full ',
        },
        { text: 'horizontal line', linkToolId: 'horizontal' },
        {
          text: ', it keeps the left side of your chart clean so you can mark exact breakout candles, fair value gaps, or opening prices.',
        },
      ],
    ],
    howToDraw: [
      'Select Horizontal Ray (Alt+J) from the Lines menu.',
      'Click the exact candle and price level where the level originates.',
    ],
    tips: [
      'Ideal for marking session opens, swing highs/lows, and untriggered order levels.',
      'Compare with Ray when you need a diagonal projection instead of a flat price level.',
    ],
    diagramKind: 'horizontal_ray',
    diagramCallout:
      'A Horizontal Ray anchored at a swing high and extending rightward into future price action.',
    relatedTools: ['ray', 'horizontal', 'cross_line'],
  },
  vertical: {
    application: [
      [
        {
          text: 'The Vertical Line spans the full height of the chart at a specific timestamp. Traders use it to mark session opens, news releases, earnings events, or cyclical time turns.',
        },
      ],
    ],
    howToDraw: [
      'Select Vertical Line (Alt+V) from the Lines menu.',
      'Click any candle or date on the chart to drop the vertical divider.',
    ],
    tips: [
      'Pair with Date Range or Fibonacci Time Zone to project repeating time intervals.',
      'Toggle a custom text label to annotate scheduled macro events.',
    ],
    diagramKind: 'vertical',
    diagramCallout:
      'A Vertical Line highlighting a key session open and catalyst timestamp on the time axis.',
    relatedTools: ['cross_line', 'horizontal', 'date_range'],
  },
  cross_line: {
    application: [
      [
        {
          text: 'The Cross Line places an intersecting ',
        },
        { text: 'horizontal line', linkToolId: 'horizontal' },
        { text: ' and ' },
        { text: 'vertical line', linkToolId: 'vertical' },
        {
          text: ' in a single click, highlighting both the exact price and timestamp of a pivotal market turning point.',
        },
      ],
    ],
    howToDraw: [
      'Select Cross Line (Alt+C) from the Lines menu.',
      'Click the exact price-and-time intersection you want to pin.',
    ],
    tips: [
      'Useful for pinning an entry candle so both the entry price and entry time stay visible as you scroll.',
    ],
    diagramKind: 'cross_line',
    diagramCallout:
      'A Cross Line pinning both the exact price level and timestamp of a major swing pivot.',
    relatedTools: ['horizontal', 'vertical', 'horizontal_ray'],
  },
  parallel_channel: {
    application: [
      [
        {
          text: 'The Parallel Channel consists of two parallel ',
        },
        { text: 'trend lines', linkToolId: 'trendline' },
        {
          text: ' with a dashed median line between them. It defines trending price corridors so traders can anticipate pullbacks to channel support and take profit near channel resistance.',
        },
      ],
    ],
    howToDraw: [
      'Select Parallel Channel from the Channels section.',
      'Click two points to draw the primary baseline trendline.',
      'Move your cursor away from the line and click a third time to set the channel width.',
    ],
    tips: [
      'Watch how price reacts around the 50% median line — it frequently acts as intraday support or resistance.',
      'Drag the middle handle of either boundary to widen or narrow the corridor without changing its slope.',
    ],
    diagramKind: 'channel',
    diagramCallout:
      'A Parallel Channel framing an ascending trend corridor with upper resistance, midline, and lower support.',
    relatedTools: ['trendline', 'regression_trend', 'flat_top_bottom', 'disjoint_channel'],
  },
  pitchfork: {
    application: [
      [
        {
          text: 'Andrews Pitchfork uses three consecutive swing pivots to draw a central median line flanked by two parallel outer tines. Price tends to gravitate toward the median line during healthy trends.',
        },
      ],
    ],
    howToDraw: [
      'Select Pitchfork from the Pitchforks section.',
      'Click the origin pivot (Point 1), then the opposite swing high/low (Point 2), then the retracement pivot (Point 3).',
    ],
    tips: [
      'Try Schiff Pitchfork or Modified Schiff Pitchfork when a steep move makes the standard median line too vertical.',
    ],
    diagramKind: 'pitchfork',
    diagramCallout:
      'An Andrews Pitchfork anchored to three swing pivots projecting a median target line and outer tines.',
    relatedTools: ['schiff_pitchfork', 'modified_schiff_pitchfork', 'parallel_channel'],
  },
  fibonacci: {
    application: [
      [
        {
          text: 'Fib Retracement plots key horizontal Fibonacci ratios (0.236, 0.382, 0.5, 0.618, 0.786) between a major swing high and swing low to identify high-probability pullback zones. Combine with ',
        },
        { text: 'Trend-Based Fib Extension', linkToolId: 'fib_extension' },
        { text: ' to project upside or downside profit targets.' },
      ],
    ],
    howToDraw: [
      'Select Fib Retracement from the Fibonacci Tools menu.',
      'In an uptrend, click the swing low first and drag up to the swing high (or swing high to swing low in a downtrend).',
      'Click to lock the retracement levels and zones.',
    ],
    tips: [
      'The 0.50–0.618 zone ("golden pocket") often aligns with prior structure or horizontal support.',
      'Enable Magnet mode so both anchor points snap accurately to candle wicks.',
    ],
    diagramKind: 'fib_retracement',
    diagramCallout:
      'A Fib Retracement drawn from swing low to swing high showing support reacting cleanly at the 0.618 level.',
    relatedTools: ['fib_extension', 'fib_channel', 'fib_fan', 'rectangle'],
  },
  fib_extension: {
    application: [
      [
        {
          text: 'Trend-Based Fib Extension uses three swing points (impulse start A, impulse end B, and pullback end C) to project future expansion targets such as 1.0, 1.272, and 1.618 beyond the breakout.',
        },
      ],
    ],
    howToDraw: [
      'Select Trend-Based Fib Extension from the Fibonacci menu.',
      'Click point A (swing start), point B (swing extreme), and point C (end of the retracement).',
    ],
    tips: [
      'Pair with Fib Retracement to validate the pullback at point C before projecting targets.',
    ],
    diagramKind: 'fib_extension',
    diagramCallout:
      'A 3-point Trend-Based Fib Extension projecting the 1.0 and 1.618 expansion targets from a pullback.',
    relatedTools: ['fibonacci', 'long_position', 'short_position'],
  },
  gann_box: {
    application: [
      [
        {
          text: 'The Gann Box subdivides a selected price and time range into balanced geometric fractions (0.25, 0.382, 0.5, 0.618, 0.75) to highlight future confluence zones where price and time cycles intersect.',
        },
      ],
    ],
    howToDraw: [
      'Select Gann Box from the Gann Tools menu.',
      'Click the first anchor corner of a major cycle, then click the opposite corner to frame the price/time grid.',
    ],
    tips: [
      'Watch intersections of the 0.5 price and 0.5 time midlines for trend accelerations or reversals.',
    ],
    diagramKind: 'gann',
    diagramCallout:
      'A Gann Box mapping balanced price and time subdivisions across a completed market swing.',
    relatedTools: ['gann_square', 'gann_square_fixed', 'fibonacci'],
  },
  long_position: {
    application: [
      [
        {
          text: 'The Long Position tool lets you plan and visualize a buy trade directly on the chart. It shades the profit target zone in green and the stop-loss risk zone in red while automatically calculating your Risk/Reward ratio, pip distance, and position size.',
        },
      ],
    ],
    howToDraw: [
      'Select Long Position from the Forecasting & Measurement menu.',
      'Click your planned entry price on the chart.',
      'Drag the upper green handle to your Take Profit level and the lower red handle to your Stop Loss level.',
    ],
    tips: [
      'Use the Risk/Reward badge to confirm setups meet your minimum R:R threshold before entering.',
      'Extend the right edge forward to track live price progress toward your target.',
    ],
    diagramKind: 'long_position',
    diagramCallout:
      'A Long Position setup visualizing entry, stop-loss risk zone (red), and take-profit target (green) with R:R readout.',
    relatedTools: ['short_position', 'date_price_range', 'horizontal', 'fibonacci'],
  },
  short_position: {
    application: [
      [
        {
          text: 'The Short Position tool mirrors ',
        },
        { text: 'Long Position', linkToolId: 'long_position' },
        {
          text: ' for sell trades, plotting your stop-loss zone above entry in red and your take-profit target zone below entry in green with live Risk/Reward metrics.',
        },
      ],
    ],
    howToDraw: [
      'Select Short Position from the Forecasting & Measurement menu.',
      'Click your planned short entry price on the chart.',
      'Adjust the upper red Stop Loss handle and lower green Take Profit handle to match your trade plan.',
    ],
    tips: [
      'Double-click the position box to configure account size and risk % for automatic lot/unit sizing.',
    ],
    diagramKind: 'short_position',
    diagramCallout:
      'A Short Position trade planner displaying risk above entry and profit target below entry.',
    relatedTools: ['long_position', 'date_price_range', 'horizontal'],
  },
  rectangle: {
    application: [
      [
        {
          text: 'The Rectangle tool draws a shaded price-and-time box across the chart. Traders rely on rectangles to highlight supply & demand zones, order blocks, consolidation ranges, and fair value gaps.',
        },
      ],
    ],
    howToDraw: [
      'Select Rectangle from the Geometric Shapes menu.',
      'Click one corner of the zone (for example, the top-left of a consolidation box).',
      'Drag diagonally and click the opposite corner to place the zone.',
    ],
    tips: [
      'Use "Extend Right" in the rectangle settings to project an unmitigated order block or supply/demand zone forward to live price.',
      'Adjust fill opacity so candles inside the zone remain crisp and legible.',
    ],
    diagramKind: 'rectangle',
    diagramCallout:
      'A Rectangle highlighting a demand / order-block zone extended rightward to catch the retest.',
    relatedTools: ['rotated_rectangle', 'horizontal', 'parallel_channel', 'brush'],
  },
  anchored_vwap: {
    application: [
      [
        {
          text: 'Anchored VWAP calculates the true Volume-Weighted Average Price starting from any user-selected bar (such as a major swing low, breakout candle, or macro news release) forward to the latest candle.',
        },
      ],
    ],
    howToDraw: [
      'Select Anchored VWAP from the Volume-Based Tools menu.',
      'Click the exact catalyst candle or swing pivot where you want accumulation to begin.',
    ],
    tips: [
      'Institutional buyers and sellers often defend Anchored VWAP from major earnings, CPI, or weekly open bars.',
    ],
    diagramKind: 'vwap',
    diagramCallout:
      'An Anchored VWAP originating from a swing low and acting as dynamic institutional support.',
    relatedTools: ['fixed_range_vp', 'anchored_vp', 'trendline'],
  },
  fixed_range_vp: {
    application: [
      [
        {
          text: 'Fixed Range Volume Profile renders a horizontal volume histogram over a custom date range, highlighting the Point of Control (POC) and Value Area where the heaviest trading occurred.',
        },
      ],
    ],
    howToDraw: [
      'Select Fixed Range Volume Profile from the Volume-Based Tools menu.',
      'Click the start bar of the range, then click the end bar to render the horizontal volume distribution.',
    ],
    tips: [
      'High-volume nodes often act as price magnets, while low-volume nodes frequently produce fast price moves.',
    ],
    diagramKind: 'volume_profile',
    diagramCallout:
      'A Fixed Range Volume Profile showing the Point of Control (POC) where trading volume peaked.',
    relatedTools: ['anchored_vp', 'anchored_vwap', 'rectangle'],
  },
  measure: {
    application: [
      [
        {
          text: 'The Measure / Date and Price Range tool quantifies the exact price change, percentage gain/loss, pip distance, bar count, and elapsed time between any two points on the chart.',
        },
      ],
    ],
    howToDraw: [
      'Click the Ruler (Measure) icon in the left toolbar or hold Shift and click on the chart.',
      'Click the start point and then click the end point to view the complete measurement box.',
    ],
    tips: [
      'Use Date Range or Price Range if you only need time or price measurements independently.',
    ],
    diagramKind: 'measure',
    diagramCallout:
      'A Date and Price Range box measuring price delta, % move, bar count, and elapsed duration.',
    relatedTools: ['price_range', 'date_range', 'info_line'],
  },
  date_price_range: {
    application: [
      [
        {
          text: 'Date and Price Range creates a persistent shaded measurement box displaying both the vertical price movement (points, pips, %) and horizontal duration (bars and calendar time).',
        },
      ],
    ],
    howToDraw: [
      'Select Date and Price Range from the Measurement menu.',
      'Click the first anchor point and then click the opposite corner to lock the persistent measurement box.',
    ],
    tips: [
      'Unlike the quick temporary Ruler, Date and Price Range stays saved on your chart across reloads.',
    ],
    diagramKind: 'measure',
    diagramCallout:
      'A persistent Date and Price Range annotation tracking both swing height and time duration.',
    relatedTools: ['price_range', 'date_range', 'measure', 'info_line'],
  },
  brush: {
    application: [
      [
        {
          text: 'The Brush tool lets you sketch freehand curves, wave structures, and trade notes directly over price action.',
        },
      ],
    ],
    howToDraw: [
      'Select Brush from the Geometric Shapes menu.',
      'Click and hold while dragging smoothly across the chart, then release to finish the stroke.',
    ],
    tips: [
      'Use Highlighter when you want a wider semi-transparent marker stroke over candles.',
    ],
    diagramKind: 'brush',
    diagramCallout:
      'A freehand Brush curve sketching expected price rotation over recent candles.',
    relatedTools: ['highlighter', 'path', 'callout', 'arrow'],
  },
  text: {
    application: [
      [
        {
          text: 'The Text tool places crisp, editable commentary directly on the chart canvas so you can document trade theses, catalysts, and review notes.',
        },
      ],
    ],
    howToDraw: [
      'Select Text from the Annotation & Text Tools menu.',
      'Click anywhere on the chart to drop the text box and start typing immediately.',
    ],
    tips: [
      'Use Callout when you want a pointer leader arrow connecting your note to a specific candle.',
    ],
    diagramKind: 'text',
    diagramCallout:
      'An inline Text annotation documenting a breakout note directly on the chart canvas.',
    relatedTools: ['callout', 'note', 'price_label'],
  },
  callout: {
    application: [
      [
        {
          text: 'The Callout tool combines an editable ',
        },
        { text: 'text', linkToolId: 'text' },
        {
          text: ' box with an anchor pointer line aimed at a specific candle or price pivot, keeping annotations clear even in dense price action.',
        },
      ],
    ],
    howToDraw: [
      'Select Callout from the Annotation & Text Tools menu.',
      'Click the exact candle or price point you want to point to, then click where the label box should sit.',
    ],
    tips: [
      'Drag the anchor dot independently of the text box to retarget a different candle.',
    ],
    diagramKind: 'callout',
    diagramCallout:
      'A Callout box anchored directly to a breakout candle with a clean pointer leader.',
    relatedTools: ['text', 'price_note', 'price_label'],
  },
};

function inferDiagramKind(tool: DrawingToolDef): DrawingDiagramKind {
  if (tool.id === 'price_range' || tool.id === 'date_range') return 'measure';
  if (tool.id === 'anchored_vp') return 'volume_profile';
  if (tool.id === 'highlighter') return 'brush';
  if (tool.id === 'circle' || tool.id === 'ellipse' || tool.id === 'arc') return 'circle';
  if (tool.id === 'triangle') return 'triangle';
  if (tool.id === 'rotated_rectangle') return 'rectangle';
  if (tool.id === 'path' || tool.id === 'polyline') return 'path';
  if (
    tool.id === 'arrow' ||
    tool.id === 'arrow_marker' ||
    tool.id === 'arrow_up' ||
    tool.id === 'arrow_down'
  ) {
    return 'arrow';
  }
  if (tool.category === 'channels') return 'channel';
  if (tool.category === 'pitchforks') return 'pitchfork';
  if (tool.category === 'fibonacci') return 'fib_retracement';
  if (tool.category === 'gann') return 'gann';
  if (tool.category === 'forecasting') return 'long_position';
  if (tool.category === 'volume') return 'volume_profile';
  if (tool.category === 'measurement') return 'measure';
  if (tool.category === 'annotations') return tool.id === 'price_note' ? 'callout' : 'text';
  return 'trendline';
}

function getCategoryLabel(categoryId: DrawingToolDef['category']): string {
  const cat = DRAWING_CATEGORIES.find((c) => c.id === categoryId);
  return cat ? cat.shortLabel : 'Drawing Tools';
}

function buildFallbackSteps(tool: DrawingToolDef): string[] {
  if (tool.pointsRequired === 1) {
    return [
      `Select ${tool.name} from the ${getCategoryLabel(tool.category)} menu or your Favorites bar.`,
      `Click once on the chart where you want to place the ${tool.name}.`,
      'Click the drawn object anytime to move it or open the floating style toolbar.',
    ];
  }
  if (tool.pointsRequired === 2) {
    return [
      `Select ${tool.name} from the ${getCategoryLabel(tool.category)} menu.`,
      'Click the starting anchor point on the chart.',
      `Move your cursor to the second anchor point and click again to complete the ${tool.name}.`,
    ];
  }
  if (tool.pointsRequired === 3) {
    return [
      `Select ${tool.name} from the ${getCategoryLabel(tool.category)} menu.`,
      'Click your first two structural anchor points on the chart.',
      `Move the cursor and click a third time to lock the depth or projection of the ${tool.name}.`,
    ];
  }
  if (tool.pointsRequired === 'freehand') {
    return [
      `Select ${tool.name} from the Shapes menu.`,
      'Press and hold the mouse button while dragging freely across the chart.',
      'Release the mouse button to finish the stroke.',
    ];
  }
  return [
    `Select ${tool.name} from the Shapes menu.`,
    'Click sequentially to add each vertex along your desired path.',
    'Double-click or press Enter to complete the drawing.',
  ];
}

export function getDrawingToolDoc(toolId: DrawableToolId): DrawingToolDoc {
  const tool =
    ALL_DRAWING_TOOLS.find((t) => t.id === toolId) ?? ALL_DRAWING_TOOLS[0];
  const categoryLabel = getCategoryLabel(tool.category);
  const custom = CUSTOM_DOCS[tool.id];

  if (custom) {
    return {
      id: tool.id,
      name: tool.name,
      title: `${tool.name} drawing tool`,
      categoryLabel,
      shortcut: tool.shortcut,
      application: custom.application,
      howToDraw: custom.howToDraw,
      tips: custom.tips,
      diagramKind: custom.diagramKind,
      diagramCallout: custom.diagramCallout,
      relatedTools: custom.relatedTools,
    };
  }

  const siblings = ALL_DRAWING_TOOLS.filter(
    (t) => t.category === tool.category && t.id !== tool.id
  )
    .slice(0, 3)
    .map((t) => t.id);

  const firstSibling = siblings[0]
    ? ALL_DRAWING_TOOLS.find((t) => t.id === siblings[0])
    : undefined;

  const paragraph: DocTextSegment[] = [
    {
      text: `The ${tool.name} is part of Kestrel's ${categoryLabel} suite. ${tool.hint}. `,
    },
  ];
  if (firstSibling) {
    paragraph.push(
      { text: 'It works naturally alongside ' },
      { text: firstSibling.name.toLowerCase(), linkToolId: firstSibling.id },
      {
        text: ' to map structure, annotate key market levels, and keep your analysis consistent across timeframes.',
      }
    );
  } else {
    paragraph.push({
      text: 'Use it to annotate structure and key price levels directly on the live chart.',
    });
  }

  return {
    id: tool.id,
    name: tool.name,
    title: `${tool.name} drawing tool`,
    categoryLabel,
    shortcut: tool.shortcut,
    application: [paragraph],
    howToDraw: buildFallbackSteps(tool),
    tips: [
      'Turn on Magnet Mode in the left rail to snap anchor points cleanly to candle OHLC levels.',
      'Click the star icon next to this tool in the flyout menu to add it to your floating Favorites bar.',
      'Press Esc at any time to return to the crosshair cursor.',
    ],
    diagramKind: inferDiagramKind(tool),
    diagramCallout: `${tool.name} plotted over price action — ${tool.hint}.`,
    relatedTools: siblings,
  };
}

export function searchDrawingToolDocs(query: string): DrawingToolDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return ALL_DRAWING_TOOLS;
  return ALL_DRAWING_TOOLS.filter((tool) => {
    const cat = getCategoryLabel(tool.category).toLowerCase();
    return (
      tool.name.toLowerCase().includes(q) ||
      tool.id.toLowerCase().includes(q) ||
      cat.includes(q) ||
      tool.hint.toLowerCase().includes(q) ||
      (tool.shortcut?.toLowerCase().includes(q) ?? false)
    );
  });
}
