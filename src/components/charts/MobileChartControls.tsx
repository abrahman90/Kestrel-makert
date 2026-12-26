import React, { useMemo, useState } from 'react';
import {
  Activity,
  BellPlus,
  Camera,
  HelpCircle,
  Moon,
  MoreHorizontal,
  Pencil,
  Redo2,
  Rewind,
  Search,
  Settings,
  Star,
  Sun,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ALL_DRAWING_TOOLS,
  DRAWING_CATEGORIES,
} from '../../data/drawingToolsCatalog';
import { DrawingCategoryId, DrawingTool, Timeframe } from '../../types/market';
import { CHART_RANGE_PRESETS, ChartRangePreset } from '../../utils/chartRanges';
import { DrawableToolId } from '../../utils/drawingToolDocs';
import { TvCrosshairIcon } from './TradingViewIcons';

const MOBILE_FAV_TF_KEY = 'kestrel_mobile_favorite_tfs_v1';
const DEFAULT_FAV_TFS: Timeframe[] = ['15m', '1h', '4h', '1D'];

function loadFavoriteTimeframes(): Timeframe[] {
  try {
    const raw = window.localStorage.getItem(MOBILE_FAV_TF_KEY);
    if (!raw) return DEFAULT_FAV_TFS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed as Timeframe[];
  } catch {
    // ignore
  }
  return DEFAULT_FAV_TFS;
}

const INTERVAL_GROUPS: Array<{ label: string; items: Timeframe[] }> = [
  { label: 'MINUTES', items: ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'] },
  { label: 'HOURS', items: ['1h', '2h', '3h', '4h'] },
  { label: 'DAYS', items: ['1D', '1W', '1M', '3M', '6M', '12M'] },
];

export interface MobileChartControlsProps {
  symbol: string;
  timeframe: Timeframe;
  activeRange: ChartRangePreset | null;
  activeTool: DrawingTool;
  favoriteTools: DrawableToolId[];
  showFavoritesBar: boolean;
  canUndo: boolean;
  canRedo: boolean;
  drawingCount: number;
  theme: 'dark' | 'light';
  onOpenSymbolSearch: () => void;
  onSelectTimeframe: (tf: Timeframe) => void;
  onSelectRange: (preset: ChartRangePreset) => void;
  onSelectTool: (tool: DrawingTool) => void;
  onToggleFavoriteTool: (tool: DrawableToolId) => void;
  onToggleFavoritesBar: () => void;
  onOpenToolHelp: (tool: DrawableToolId) => void;
  onOpenIndicators: () => void;
  onOpenSettings: () => void;
  onCreateAlert: () => void;
  onToggleReplay: () => void;
  onToggleTheme: () => void;
  onTakeScreenshot: () => void;
  onRemoveAllDrawings: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

type ActiveSheet = null | 'interval' | 'drawings' | 'more';

export function MobileChartControls({
  symbol,
  timeframe,
  activeRange,
  activeTool,
  favoriteTools,
  showFavoritesBar,
  canUndo,
  canRedo,
  drawingCount,
  theme,
  onOpenSymbolSearch,
  onSelectTimeframe,
  onSelectRange,
  onSelectTool,
  onToggleFavoriteTool,
  onToggleFavoritesBar,
  onOpenToolHelp,
  onOpenIndicators,
  onOpenSettings,
  onCreateAlert,
  onToggleReplay,
  onToggleTheme,
  onTakeScreenshot,
  onRemoveAllDrawings,
  onUndo,
  onRedo,
}: MobileChartControlsProps) {
  const [sheet, setSheet] = useState<ActiveSheet>(null);
  const [drawingCategory, setDrawingCategory] = useState<DrawingCategoryId>('lines');
  const [drawingQuery, setDrawingQuery] = useState('');
  const [favTimeframes, setFavTimeframes] = useState<Timeframe[]>(loadFavoriteTimeframes);

  const favoriteSet = useMemo(() => new Set(favoriteTools), [favoriteTools]);

  const toggleFavTf = (tf: Timeframe) => {
    setFavTimeframes((prev) => {
      const next = prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf];
      try {
        window.localStorage.setItem(MOBILE_FAV_TF_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const visibleDrawingTools = useMemo(() => {
    const q = drawingQuery.trim().toLowerCase();
    if (q) {
      return ALL_DRAWING_TOOLS.filter(
        (t) => t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)
      );
    }
    return (
      DRAWING_CATEGORIES.find((c) => c.id === drawingCategory)?.tools ??
      DRAWING_CATEGORIES[0].tools
    );
  }, [drawingCategory, drawingQuery]);

  const compactSymbol = symbol.replace('/', '');

  return (
    <>
      {/* TRADINGVIEW MOBILE CHART ACTION BAR (directly above bottom tabs on < 640px) */}
      <div className="sm:hidden shrink-0 h-12 px-2.5 bg-[#0B0E14] border-t border-[#1E222D] text-[#E2E8F0] flex items-center justify-between gap-1 select-none z-30">
        {/* Left: Symbol & Timeframe Triggers */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenSymbolSearch}
            className="h-8 px-2 rounded-lg text-[14px] font-bold tracking-tight text-white hover:bg-white/8 active:bg-white/12 truncate max-w-[104px] cursor-pointer"
          >
            {compactSymbol}
          </button>
          <button
            type="button"
            onClick={() => setSheet(sheet === 'interval' ? null : 'interval')}
            className={`h-8 px-2 rounded-lg text-[14px] font-semibold transition-colors cursor-pointer ${
              sheet === 'interval'
                ? 'bg-[#2962FF]/20 text-[#4B83FF]'
                : 'text-[#E2E8F0] hover:bg-white/8'
            }`}
          >
            {timeframe}
          </button>
        </div>

        {/* Right: Drawings, Indicators, More (...), Undo, Redo */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-label="Drawing tools"
            onClick={() => setSheet(sheet === 'drawings' ? null : 'drawings')}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              activeTool !== 'cursor' || sheet === 'drawings'
                ? 'bg-[#2962FF]/20 text-[#4B83FF]'
                : 'text-[#CBD5E1] hover:text-white hover:bg-white/8'
            }`}
          >
            <Pencil className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            aria-label="Indicators"
            onClick={() => {
              setSheet(null);
              onOpenIndicators();
            }}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#CBD5E1] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
          >
            <Activity className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            aria-label="More chart options"
            onClick={() => setSheet(sheet === 'more' ? null : 'more')}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              sheet === 'more'
                ? 'bg-[#2962FF]/20 text-[#4B83FF]'
                : 'text-[#CBD5E1] hover:text-white hover:bg-white/8'
            }`}
          >
            <MoreHorizontal className="w-[19px] h-[19px]" />
          </button>

          <div className="w-px h-5 bg-[#242936] mx-0.5" />

          <button
            type="button"
            aria-label="Undo drawing"
            disabled={!canUndo}
            onClick={onUndo}
            className="w-8 h-9 rounded-lg flex items-center justify-center text-[#CBD5E1] hover:text-white disabled:opacity-30 cursor-pointer"
          >
            <Undo2 className="w-[17px] h-[17px]" />
          </button>
          <button
            type="button"
            aria-label="Redo drawing"
            disabled={!canRedo}
            onClick={onRedo}
            className="w-8 h-9 rounded-lg flex items-center justify-center text-[#CBD5E1] hover:text-white disabled:opacity-30 cursor-pointer"
          >
            <Redo2 className="w-[17px] h-[17px]" />
          </button>
        </div>
      </div>

      {/* SHEET 1: DATE RANGE & INTERVAL BOTTOM SHEET (TradingView Mobile Style) */}
      {sheet === 'interval' && (
        <div
          className="sm:hidden fixed inset-0 z-[70] bg-black/55 flex flex-col justify-end"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSheet(null);
          }}
        >
          <div className="bg-[#161922] border-t border-[#282E3D] rounded-t-2xl max-h-[78vh] flex flex-col overflow-hidden text-[#F1F5F9] shadow-2xl pb-4">
            <div className="flex justify-center pt-2.5 pb-1">
              <div className="w-10 h-1 rounded-full bg-[#4B5563]" />
            </div>

            <div className="overflow-y-auto px-4 pb-3 space-y-5">
              {/* Date Range */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[19px] font-bold tracking-tight text-white">Date range</h3>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setSheet(null)}
                    className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {CHART_RANGE_PRESETS.map((preset) => {
                    const active = activeRange === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          onSelectRange(preset);
                          setSheet(null);
                        }}
                        className={`h-10 min-w-[54px] px-3.5 rounded-xl text-sm font-medium shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2962FF] text-white font-semibold'
                            : 'bg-[#222633] text-[#E2E8F0] active:bg-[#2E3444]'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="h-px bg-[#242936]" />

              {/* Intervals */}
              <div className="space-y-4">
                <h3 className="text-[19px] font-bold tracking-tight text-white">Interval</h3>

                {favTimeframes.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold tracking-wider text-[#8A94A6] uppercase">
                      FAVORITES
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {favTimeframes.map((tf) => {
                        const active = timeframe === tf;
                        return (
                          <button
                            key={tf}
                            type="button"
                            onClick={() => {
                              onSelectTimeframe(tf);
                              setSheet(null);
                            }}
                            className={`relative h-11 min-w-[62px] px-4 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#2962FF] text-white'
                                : 'bg-[#222633] text-[#F1F5F9] active:bg-[#2E3444]'
                            }`}
                          >
                            <span>{tf}</span>
                            <Star className="w-3 h-3 text-[#F0B90B] fill-current absolute top-1.5 right-1.5" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {INTERVAL_GROUPS.map((grp) => (
                  <div key={grp.label} className="space-y-2">
                    <div className="text-[11px] font-semibold tracking-wider text-[#8A94A6] uppercase">
                      {grp.label}
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {grp.items.map((tf) => {
                        const active = timeframe === tf;
                        const isFav = favTimeframes.includes(tf);
                        return (
                          <div key={tf} className="relative">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectTimeframe(tf);
                                setSheet(null);
                              }}
                              className={`w-full h-11 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#2962FF] text-white'
                                  : 'bg-[#222633] text-[#F1F5F9] active:bg-[#2E3444]'
                              }`}
                            >
                              {tf}
                            </button>
                            <button
                              type="button"
                              aria-label={isFav ? `Unstar ${tf}` : `Star ${tf}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleFavTf(tf);
                              }}
                              className={`absolute top-1 right-1 p-0.5 rounded ${
                                isFav ? 'text-[#F0B90B]' : 'text-[#64748B]'
                              }`}
                            >
                              <Star className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SHEET 2: DRAWINGS 3-COLUMN GRID BOTTOM SHEET (TradingView Mobile Style) */}
      {sheet === 'drawings' && (
        <div
          className="sm:hidden fixed inset-0 z-[70] bg-black/55 flex flex-col justify-end"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSheet(null);
          }}
        >
          <div className="bg-[#161922] border-t border-[#282E3D] rounded-t-2xl h-[74vh] flex flex-col overflow-hidden text-[#F1F5F9] shadow-2xl">
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#4B5563]" />
            </div>

            {/* Header + Crosshair Reset */}
            <div className="px-4 pt-1 pb-2.5 flex items-center justify-between gap-2 shrink-0">
              <h3 className="text-[20px] font-bold tracking-tight text-white">Drawings</h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectTool('cursor');
                    setSheet(null);
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium cursor-pointer ${
                    activeTool === 'cursor'
                      ? 'bg-[#2962FF]/20 text-[#4B83FF]'
                      : 'bg-[#222633] text-[#CBD5E1]'
                  }`}
                >
                  <TvCrosshairIcon className="w-3.5 h-3.5" />
                  <span>Cursor</span>
                </button>
                <button
                  type="button"
                  aria-label="Close drawings sheet"
                  onClick={() => setSheet(null)}
                  className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Search Input */}
            <div className="px-4 pb-3 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-[#787B86] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={drawingQuery}
                  onChange={(e) => setDrawingQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search drawing tools"
                  className="w-full h-10 pl-9 pr-8 rounded-xl bg-[#222633] text-sm text-white placeholder-[#787B86] focus:outline-none focus:ring-1 focus:ring-[#2962FF]"
                />
                {drawingQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setDrawingQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Horizontal Category Tabs */}
            {!drawingQuery.trim() && (
              <div className="px-4 pb-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {DRAWING_CATEGORIES.map((cat) => {
                  const active = drawingCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setDrawingCategory(cat.id)}
                      className={`h-8 px-3 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2A2F3E] text-white font-semibold'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {cat.shortLabel}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 3-Column Rounded Card Grid */}
            <div className="flex-1 overflow-y-auto px-4 pb-6">
              {visibleDrawingTools.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#8A94A6]">
                  No drawing tools match &ldquo;{drawingQuery}&rdquo;.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  {visibleDrawingTools.map((tool) => {
                    const Icon = tool.icon;
                    const isSelected = activeTool === tool.id;
                    const isFav = favoriteSet.has(tool.id);
                    return (
                      <div
                        key={tool.id}
                        className={`relative rounded-xl border transition-colors ${
                          isSelected
                            ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                            : 'bg-[#222633] border-transparent text-[#E2E8F0] active:bg-[#2C3142]'
                        }`}
                      >
                        {/* Top-left Help (?) */}
                        <button
                          type="button"
                          aria-label={`Help for ${tool.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSheet(null);
                            onOpenToolHelp(tool.id);
                          }}
                          className="absolute top-1.5 left-1.5 w-5 h-5 rounded flex items-center justify-center text-[#787B86] hover:text-white z-10 cursor-pointer"
                        >
                          <HelpCircle className="w-3 h-3" />
                        </button>

                        {/* Top-right Favorite Star */}
                        <button
                          type="button"
                          aria-label={isFav ? `Unstar ${tool.name}` : `Star ${tool.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavoriteTool(tool.id);
                          }}
                          className={`absolute top-1.5 right-1.5 w-5 h-5 rounded flex items-center justify-center z-10 cursor-pointer ${
                            isFav ? 'text-[#F0B90B]' : 'text-[#64748B] hover:text-white'
                          }`}
                        >
                          <Star className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onSelectTool(tool.id);
                            setSheet(null);
                          }}
                          className="w-full pt-6 pb-3 px-2 flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                        >
                          <Icon className="w-6 h-6 opacity-90 shrink-0" />
                          <span className="text-[11.5px] font-medium leading-tight line-clamp-1 w-full">
                            {tool.name}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SHEET 3: MORE CHART ACTIONS BOTTOM SHEET */}
      {sheet === 'more' && (
        <div
          className="sm:hidden fixed inset-0 z-[70] bg-black/55 flex flex-col justify-end"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSheet(null);
          }}
        >
          <div className="bg-[#161922] border-t border-[#282E3D] rounded-t-2xl text-[#F1F5F9] shadow-2xl pb-5">
            <div className="flex justify-center pt-2.5 pb-2">
              <div className="w-10 h-1 rounded-full bg-[#4B5563]" />
            </div>
            <div className="px-4 pb-2 flex items-center justify-between">
              <span className="text-base font-bold text-white">Chart actions</span>
              <button
                type="button"
                aria-label="Close chart actions"
                onClick={() => setSheet(null)}
                className="p-1.5 rounded-lg text-[#94A3B8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-3 space-y-1">
              <button
                type="button"
                onClick={() => {
                  onToggleFavoritesBar();
                  setSheet(null);
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center justify-between text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Star className={`w-4 h-4 ${showFavoritesBar ? 'text-[#F0B90B] fill-current' : 'text-[#94A3B8]'}`} />
                  <span>Favorite Drawings Bar</span>
                </span>
                <span className="text-xs font-semibold text-[#4B83FF]">
                  {showFavoritesBar ? 'Shown' : 'Hidden'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  onCreateAlert();
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center gap-3 text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <BellPlus className="w-4 h-4 text-[#94A3B8]" />
                <span>Add Price Alert</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  onOpenSettings();
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center gap-3 text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#94A3B8]" />
                <span>Chart Settings</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  onToggleReplay();
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center gap-3 text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <Rewind className="w-4 h-4 text-[#94A3B8]" />
                <span>Bar Replay</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleTheme();
                  setSheet(null);
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center justify-between text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  {theme === 'dark' ? (
                    <Sun className="w-4 h-4 text-[#F0B90B]" />
                  ) : (
                    <Moon className="w-4 h-4 text-[#94A3B8]" />
                  )}
                  <span>{theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  onTakeScreenshot();
                }}
                className="w-full px-3 py-3 rounded-xl flex items-center gap-3 text-sm hover:bg-white/5 active:bg-white/10 cursor-pointer"
              >
                <Camera className="w-4 h-4 text-[#94A3B8]" />
                <span>Save Chart Snapshot</span>
              </button>

              {drawingCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null);
                    onRemoveAllDrawings();
                  }}
                  className="w-full px-3 py-3 rounded-xl flex items-center gap-3 text-sm text-[#F23645] hover:bg-[#F23645]/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Remove All Drawings ({drawingCount})</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
