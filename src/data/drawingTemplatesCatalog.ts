import {
  ChartDrawing,
  DrawingCategoryId,
  DrawingTemplate,
  DrawingTemplateConfig,
  DrawingTool,
} from '../types/market';
import { DEFAULT_FIB_LEVELS, getDrawingToolDef } from './drawingToolsCatalog';

export interface ToolCapabilities {
  hasLineStyle: boolean;
  hasFill: boolean;
  hasExtend: boolean;
  hasText: boolean;
  hasFibLevels: boolean;
  isPosition: boolean;
  hasTable: boolean;
}

const FILLABLE_TOOLS = new Set<Exclude<DrawingTool, 'cursor'>>([
  'parallel_channel',
  'regression_trend',
  'flat_top_bottom',
  'disjoint_channel',
  'pitchfork',
  'schiff_pitchfork',
  'modified_schiff_pitchfork',
  'gann_box',
  'gann_square',
  'gann_square_fixed',
  'rectangle',
  'rotated_rectangle',
  'circle',
  'ellipse',
  'polyline',
  'triangle',
  'price_range',
  'date_range',
  'date_price_range',
  'measure',
]);

const TEXT_TOOLS = new Set<Exclude<DrawingTool, 'cursor'>>([
  'text',
  'note',
  'price_note',
  'callout',
  'comment',
  'price_label',
  'signpost',
  'image',
]);

const LINE_TEXT_TOOLS = new Set<Exclude<DrawingTool, 'cursor'>>([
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
]);

export function getToolCapabilities(
  tool: Exclude<DrawingTool, 'cursor'>,
  category: DrawingCategoryId
): ToolCapabilities {
  const isPosition = tool === 'long_position' || tool === 'short_position';
  return {
    hasLineStyle: !TEXT_TOOLS.has(tool) || tool === 'callout' || tool === 'price_note',
    hasFill: FILLABLE_TOOLS.has(tool),
    hasExtend:
      category === 'lines' ||
      category === 'channels' ||
      tool === 'rectangle' ||
      tool === 'fib_channel',
    hasText: TEXT_TOOLS.has(tool) || LINE_TEXT_TOOLS.has(tool),
    hasFibLevels: category === 'fibonacci',
    isPosition,
    hasTable: tool === 'table',
  };
}

export const DEFAULT_DRAWING_TEMPLATES: DrawingTemplate[] = [
  {
    id: 'tpl-sys-trendline-std',
    name: 'Standard Trendline',
    tool: 'trendline',
    category: 'lines',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#2962FF',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 1,
      extendLeft: false,
      extendRight: false,
    },
  },
  {
    id: 'tpl-sys-trendline-gold',
    name: 'Gold Resistance Line',
    tool: 'trendline',
    category: 'lines',
    isSystemDefault: true,
    isDefaultForTool: false,
    createdAt: '2026-01-12',
    updatedAt: '2026-01-12',
    config: {
      color: '#F0B90B',
      lineWidth: 3,
      lineStyle: 'dashed',
      opacity: 0.95,
      extendLeft: false,
      extendRight: true,
    },
  },
  {
    id: 'tpl-sys-horizontal-support',
    name: 'Institutional Support Level',
    tool: 'horizontal',
    category: 'lines',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#089981',
      lineWidth: 2,
      lineStyle: 'dashed',
      opacity: 0.9,
    },
  },
  {
    id: 'tpl-sys-rectangle-demand',
    name: 'Supply / Demand Zone',
    tool: 'rectangle',
    category: 'shapes',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#2962FF',
      fillColor: '#2962FF',
      fillOpacity: 0.16,
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 1,
    },
  },
  {
    id: 'tpl-sys-fib-golden',
    name: 'Golden Pocket Retracement',
    tool: 'fibonacci',
    category: 'fibonacci',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#F0B90B',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 0.95,
      showLabels: true,
      fibLevels: DEFAULT_FIB_LEVELS.map((l) => ({ ...l })),
    },
  },
  {
    id: 'tpl-sys-long-std',
    name: 'Institutional Long Setup',
    tool: 'long_position',
    category: 'forecasting',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#089981',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 0.9,
      positionStyle: {
        profitColor: '#089981',
        lossColor: '#F23645',
        entryColor: '#2962FF',
      },
    },
  },
  {
    id: 'tpl-sys-short-std',
    name: 'Institutional Short Setup',
    tool: 'short_position',
    category: 'forecasting',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#F23645',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 0.9,
      positionStyle: {
        profitColor: '#089981',
        lossColor: '#F23645',
        entryColor: '#2962FF',
      },
    },
  },
  {
    id: 'tpl-sys-text-note',
    name: 'Clean Desk Annotation',
    tool: 'text',
    category: 'annotations',
    isSystemDefault: true,
    isDefaultForTool: true,
    createdAt: '2026-01-10',
    updatedAt: '2026-01-10',
    config: {
      color: '#D1D4DC',
      textColor: '#D1D4DC',
      backgroundColor: '#1E222D',
      borderColor: '#2A2E39',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 12,
      textAlign: 'left',
      lineWidth: 1.5,
      lineStyle: 'solid',
      opacity: 1,
    },
  },
];

export const TOOL_STYLE_DEFAULTS_STORAGE_KEY = 'kestrel_tool_style_defaults_v1';

type ToolStyleDefaultsMap = Partial<
  Record<Exclude<DrawingTool, 'cursor'>, DrawingTemplateConfig>
>;

let inMemoryToolStyleDefaults: ToolStyleDefaultsMap | null = null;

function cloneTemplateConfig(cfg: DrawingTemplateConfig): DrawingTemplateConfig {
  return {
    ...cfg,
    fibLevels: cfg.fibLevels ? cfg.fibLevels.map((l) => ({ ...l })) : undefined,
    visibleIntervals: cfg.visibleIntervals ? [...cfg.visibleIntervals] : undefined,
    positionStyle: cfg.positionStyle ? { ...cfg.positionStyle } : undefined,
  };
}

export function loadLastUsedToolStyles(): ToolStyleDefaultsMap {
  if (inMemoryToolStyleDefaults !== null) {
    return inMemoryToolStyleDefaults;
  }
  if (typeof window === 'undefined' || !window.localStorage) {
    inMemoryToolStyleDefaults = {};
    return inMemoryToolStyleDefaults;
  }
  try {
    const raw = window.localStorage.getItem(TOOL_STYLE_DEFAULTS_STORAGE_KEY);
    if (!raw) {
      inMemoryToolStyleDefaults = {};
      return inMemoryToolStyleDefaults;
    }
    const parsed = JSON.parse(raw);
    inMemoryToolStyleDefaults =
      parsed && typeof parsed === 'object' ? (parsed as ToolStyleDefaultsMap) : {};
    return inMemoryToolStyleDefaults;
  } catch {
    inMemoryToolStyleDefaults = {};
    return inMemoryToolStyleDefaults;
  }
}

export function saveLastUsedToolStyle(
  tool: Exclude<DrawingTool, 'cursor'>,
  config: DrawingTemplateConfig
): void {
  const current = { ...loadLastUsedToolStyles() };
  current[tool] = cloneTemplateConfig(config);
  inMemoryToolStyleDefaults = current;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(TOOL_STYLE_DEFAULTS_STORAGE_KEY, JSON.stringify(current));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function clearLastUsedToolStyle(tool?: Exclude<DrawingTool, 'cursor'>): void {
  if (!tool) {
    inMemoryToolStyleDefaults = {};
  } else {
    const current = { ...loadLastUsedToolStyles() };
    delete current[tool];
    inMemoryToolStyleDefaults = current;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        TOOL_STYLE_DEFAULTS_STORAGE_KEY,
        JSON.stringify(inMemoryToolStyleDefaults)
      );
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Returns true if a drawing update patch modifies any visual/style setting
 * (as opposed to pure coordinate dragging or visibility/lock toggles), so that
 * Kestrel automatically remembers the user's edited style as the default for
 * future drawings of the same tool — just like TradingView.
 */
export function hasStyleChangeInPatch(
  patch: Partial<ChartDrawing>,
  existing?: ChartDrawing
): boolean {
  const styleKeys: (keyof ChartDrawing)[] = [
    'color',
    'fillColor',
    'fillOpacity',
    'textColor',
    'lineWidth',
    'lineStyle',
    'opacity',
    'fontFamily',
    'fontSize',
    'textAlign',
    'backgroundColor',
    'borderColor',
    'extendLeft',
    'extendRight',
    'showBorder',
    'showBackground',
    'showMiddleLine',
    'middleLineColor',
    'middleLineWidth',
    'middleLineStyle',
    'showLabels',
    'fibLevels',
    'visibleIntervals',
  ];
  for (const key of styleKeys) {
    if (patch[key] !== undefined) return true;
  }
  if (patch.positionData) {
    const nextPos = patch.positionData;
    const prevPos = existing?.positionData;
    if (!prevPos) return true;
    if (
      nextPos.profitColor !== prevPos.profitColor ||
      nextPos.lossColor !== prevPos.lossColor ||
      nextPos.entryColor !== prevPos.entryColor ||
      nextPos.positionSize !== prevPos.positionSize ||
      nextPos.showPriceLabels !== prevPos.showPriceLabels ||
      nextPos.compactStats !== prevPos.compactStats ||
      nextPos.alwaysShowStats !== prevPos.alwaysShowStats
    ) {
      return true;
    }
  }
  return false;
}

export function extractTemplateConfigFromDrawing(
  d: ChartDrawing,
  options?: { includeText?: boolean }
): DrawingTemplateConfig {
  const includeText = options?.includeText ?? true;
  const rawLabel = (d.labelText ?? d.text ?? '').trim();
  return {
    color: d.color,
    fillColor: d.fillColor,
    fillOpacity: d.fillOpacity,
    textColor: d.textColor,
    lineWidth: d.lineWidth,
    lineStyle: d.lineStyle,
    opacity: d.opacity,
    fontFamily: d.fontFamily,
    fontSize: d.fontSize,
    textAlign: d.textAlign,
    textVAlign: d.textVAlign,
    ...(includeText && rawLabel ? { text: rawLabel } : {}),
    backgroundColor: d.backgroundColor,
    borderColor: d.borderColor,
    extendLeft: d.extendLeft,
    extendRight: d.extendRight,
    showBorder: d.showBorder,
    showBackground: d.showBackground,
    showMiddleLine: d.showMiddleLine,
    middleLineColor: d.middleLineColor,
    middleLineWidth: d.middleLineWidth,
    middleLineStyle: d.middleLineStyle,
    showLabels: d.showLabels,
    fibLevels: d.fibLevels ? d.fibLevels.map((l) => ({ ...l })) : undefined,
    visibleIntervals: d.visibleIntervals ? [...d.visibleIntervals] : undefined,
    positionStyle: d.positionData
      ? {
          profitColor: d.positionData.profitColor,
          lossColor: d.positionData.lossColor,
          entryColor: d.positionData.entryColor,
          positionSize: d.positionData.positionSize,
          showPriceLabels: d.positionData.showPriceLabels,
          compactStats: d.positionData.compactStats,
          alwaysShowStats: d.positionData.alwaysShowStats,
        }
      : undefined,
  };
}

/**
 * Strips frontend-only template fields before sending to Spring Boot's
 * DrawingTemplateConfigDto so backend serialization stays strictly compatible.
 */
export function sanitizeTemplateConfigForBackend(
  cfg: DrawingTemplateConfig
): DrawingTemplateConfig {
  return {
    color: cfg.color,
    ...(cfg.fillColor !== undefined ? { fillColor: cfg.fillColor } : {}),
    ...(cfg.fillOpacity !== undefined ? { fillOpacity: cfg.fillOpacity } : {}),
    ...(cfg.textColor !== undefined ? { textColor: cfg.textColor } : {}),
    lineWidth: cfg.lineWidth,
    lineStyle: cfg.lineStyle,
    opacity: cfg.opacity,
    ...(cfg.fontFamily !== undefined ? { fontFamily: cfg.fontFamily } : {}),
    ...(cfg.fontSize !== undefined ? { fontSize: cfg.fontSize } : {}),
    ...(cfg.textAlign !== undefined ? { textAlign: cfg.textAlign } : {}),
    ...(cfg.backgroundColor !== undefined ? { backgroundColor: cfg.backgroundColor } : {}),
    ...(cfg.borderColor !== undefined ? { borderColor: cfg.borderColor } : {}),
    ...(cfg.extendLeft !== undefined ? { extendLeft: cfg.extendLeft } : {}),
    ...(cfg.extendRight !== undefined ? { extendRight: cfg.extendRight } : {}),
    ...(cfg.showLabels !== undefined ? { showLabels: cfg.showLabels } : {}),
    ...(cfg.fibLevels !== undefined ? { fibLevels: cfg.fibLevels } : {}),
    ...(cfg.visibleIntervals !== undefined ? { visibleIntervals: cfg.visibleIntervals } : {}),
    ...(cfg.positionStyle
      ? {
          positionStyle: {
            profitColor: cfg.positionStyle.profitColor,
            lossColor: cfg.positionStyle.lossColor,
            entryColor: cfg.positionStyle.entryColor,
            ...(cfg.positionStyle.positionSize !== undefined
              ? { positionSize: cfg.positionStyle.positionSize }
              : {}),
          },
        }
      : {}),
  };
}

function adaptSystemColorForChartTheme(color: string | undefined, chartTheme: 'light' | 'dark'): string | undefined {
  if (!color || chartTheme !== 'light') return color;
  const upper = color.trim().toUpperCase();
  if (upper === '#D1D4DC' || upper === '#FFFFFF' || upper === '#FFF' || upper === '#E5E7EB' || upper === '#F3F4F6') {
    return '#131722';
  }
  if (upper === '#F0B90B') {
    return '#D97706';
  }
  return color;
}

export function getDefaultConfigForTool(
  tool: Exclude<DrawingTool, 'cursor'>,
  templates: DrawingTemplate[],
  chartTheme: 'light' | 'dark' = 'light'
): DrawingTemplateConfig {
  // 1. TradingView-style auto-remembered last-used style for this tool
  const remembered = loadLastUsedToolStyles()[tool];
  if (remembered) {
    return cloneTemplateConfig(remembered);
  }

  // 2. Active user/system template default for this tool
  const defaultTpl =
    templates.find((t) => t.tool === tool && t.isDefaultForTool) ??
    templates.find((t) => t.tool === tool);

  if (defaultTpl) {
    const isSystem = Boolean(defaultTpl.isSystemDefault);
    const cfg = defaultTpl.config;
    const adaptedColor = isSystem ? adaptSystemColorForChartTheme(cfg.color, chartTheme) ?? cfg.color : cfg.color;
    const adaptedTextColor = isSystem
      ? adaptSystemColorForChartTheme(cfg.textColor, chartTheme)
      : cfg.textColor;
    const adaptedBg =
      isSystem && chartTheme === 'light' && cfg.backgroundColor?.toUpperCase() === '#1E222D'
        ? '#F4F6FA'
        : cfg.backgroundColor;
    const adaptedBorder =
      isSystem && chartTheme === 'light' && cfg.borderColor?.toUpperCase() === '#2A2E39'
        ? '#CBD5E1'
        : cfg.borderColor;
    return {
      ...cfg,
      color: adaptedColor,
      textColor: adaptedTextColor,
      backgroundColor: adaptedBg,
      borderColor: adaptedBorder,
      fibLevels: cfg.fibLevels?.map((l) => ({
        ...l,
        color: isSystem ? adaptSystemColorForChartTheme(l.color, chartTheme) ?? l.color : l.color,
      })),
      visibleIntervals: cfg.visibleIntervals ? [...cfg.visibleIntervals] : undefined,
      positionStyle: cfg.positionStyle ? { ...cfg.positionStyle } : undefined,
    };
  }

  const def = getDrawingToolDef(tool);
  const rawDefault = def?.defaultColor ?? '#2962FF';
  const color =
    chartTheme === 'dark' && rawDefault.toUpperCase() === '#131722'
      ? '#D1D4DC'
      : adaptSystemColorForChartTheme(rawDefault, chartTheme) ?? rawDefault;
  const fallbackTextColor = chartTheme === 'light' ? '#131722' : '#D1D4DC';

  return {
    color,
    fillColor: color,
    fillOpacity: 0.16,
    textColor: def?.category === 'annotations' && tool === 'text' ? fallbackTextColor : color,
    lineWidth: 1.5,
    lineStyle: 'solid',
    opacity: 1,
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 12,
    textAlign: 'left',
    showLabels: true,
    fibLevels:
      def?.category === 'fibonacci'
        ? DEFAULT_FIB_LEVELS.map((l) => ({
            ...l,
            color: adaptSystemColorForChartTheme(l.color, chartTheme) ?? l.color,
          }))
        : undefined,
    positionStyle:
      tool === 'long_position' || tool === 'short_position'
        ? {
            profitColor: '#089981',
            lossColor: '#F23645',
            entryColor: '#2962FF',
          }
        : undefined,
  };
}

export function applyTemplateConfigToDrawing(
  drawing: ChartDrawing,
  config: DrawingTemplateConfig
): Partial<ChartDrawing> {
  const patch: Partial<ChartDrawing> = {
    color: config.color,
    fillColor: config.fillColor ?? config.color,
    fillOpacity: config.fillOpacity,
    textColor: config.textColor,
    lineWidth: config.lineWidth,
    lineStyle: config.lineStyle,
    opacity: config.opacity,
    fontFamily: config.fontFamily,
    fontSize: config.fontSize,
    textAlign: config.textAlign,
    textVAlign: config.textVAlign,
    ...(config.text !== undefined ? { text: config.text, labelText: config.text } : {}),
    backgroundColor: config.backgroundColor,
    borderColor: config.borderColor,
    extendLeft: config.extendLeft,
    extendRight: config.extendRight,
    showBorder: config.showBorder,
    showBackground: config.showBackground,
    showMiddleLine: config.showMiddleLine,
    middleLineColor: config.middleLineColor,
    middleLineWidth: config.middleLineWidth,
    middleLineStyle: config.middleLineStyle,
    showLabels: config.showLabels,
    visibleIntervals: config.visibleIntervals ? [...config.visibleIntervals] : drawing.visibleIntervals,
    fibLevels: config.fibLevels ? config.fibLevels.map((l) => ({ ...l })) : drawing.fibLevels,
  };

  if (drawing.positionData && config.positionStyle) {
    patch.positionData = {
      ...drawing.positionData,
      profitColor: config.positionStyle.profitColor,
      lossColor: config.positionStyle.lossColor,
      entryColor: config.positionStyle.entryColor,
      positionSize:
        config.positionStyle.positionSize !== undefined
          ? config.positionStyle.positionSize
          : drawing.positionData.positionSize,
      showPriceLabels:
        config.positionStyle.showPriceLabels !== undefined
          ? config.positionStyle.showPriceLabels
          : drawing.positionData.showPriceLabels,
      compactStats:
        config.positionStyle.compactStats !== undefined
          ? config.positionStyle.compactStats
          : drawing.positionData.compactStats,
      alwaysShowStats:
        config.positionStyle.alwaysShowStats !== undefined
          ? config.positionStyle.alwaysShowStats
          : drawing.positionData.alwaysShowStats,
    };
  }

  return patch;
}
