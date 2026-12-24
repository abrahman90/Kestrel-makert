import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  HelpCircle,
  Infinity as InfinityIcon,
  Layers,
  Lock,
  MousePointer2,
  Star,
  Trash2,
  Undo2,
  Unlock,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  TvCrosshairIcon,
  TvMagnetIcon,
  TvMeasureIcon,
} from './TradingViewIcons';
import {
  ALL_DRAWING_TOOLS,
  DRAWING_CATEGORIES,
  DrawingToolDef,
} from '../../data/drawingToolsCatalog';
import {
  CursorMode,
  DrawingCategoryId,
  DrawingTool,
  MagnetMode,
} from '../../types/market';

interface FlyoutSection {
  header: string;
  tools: DrawingToolDef[];
}

interface RailGroupDef {
  id: 'trendlines' | 'fib_gann' | 'shapes' | 'annotations' | 'forecasting';
  label: string;
  defaultTool: Exclude<DrawingTool, 'cursor'>;
  categoryIds: DrawingCategoryId[];
  sections: FlyoutSection[];
}

type OpenMenuKind =
  | null
  | { type: 'cursor' }
  | { type: 'group'; id: RailGroupDef['id'] }
  | { type: 'magnet' }
  | { type: 'remove' };

export interface DrawingToolbarProps {
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  cursorMode?: CursorMode;
  onSelectCursorMode?: (mode: CursorMode) => void;
  zoomMode?: boolean;
  onToggleZoomMode?: () => void;
  categoryLastTool: Record<DrawingCategoryId, Exclude<DrawingTool, 'cursor'>>;
  stayInDrawingMode: boolean;
  onToggleStayInDrawingMode: () => void;
  magnetMode: boolean | MagnetMode;
  onToggleMagnetMode: () => void;
  onChangeMagnetMode?: (mode: MagnetMode) => void;
  hideAllDrawings: boolean;
  onToggleHideAll: () => void;
  lockAllDrawings: boolean;
  onToggleLockAll: () => void;
  hasSelectedDrawing: boolean;
  hasAnyDrawings: boolean;
  activeIndicatorCount?: number;
  onRemoveSelected: () => void;
  onRemoveAll: () => void;
  onRemoveIndicators?: () => void;
  onRemoveAllDrawingsAndIndicators?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  objectManagerOpen: boolean;
  onToggleObjectManager: () => void;
  drawingCount: number;
  favoriteTools?: Exclude<DrawingTool, 'cursor'>[];
  onToggleFavoriteTool?: (tool: Exclude<DrawingTool, 'cursor'>) => void;
  showFavoritesBar?: boolean;
  onToggleFavoritesBar?: () => void;
  onOpenToolHelp?: (tool: Exclude<DrawingTool, 'cursor'>) => void;
}

const CURSOR_OPTIONS: {
  id: CursorMode;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'cross', label: 'Cross', shortcut: 'Esc', icon: TvCrosshairIcon },
  { id: 'arrow', label: 'Arrow', icon: MousePointer2 },
  { id: 'eraser', label: 'Eraser', icon: Eraser },
];

function buildRailGroups(): RailGroupDef[] {
  const byCat = new Map(DRAWING_CATEGORIES.map((c) => [c.id, c]));
  const catTools = (id: DrawingCategoryId) => byCat.get(id)?.tools ?? [];
  const shapesTools = catTools('shapes');

  return [
    {
      id: 'trendlines',
      label: 'Trend Line Tools',
      defaultTool: 'trendline',
      categoryIds: ['lines', 'channels'],
      sections: [
        { header: 'LINES', tools: catTools('lines') },
        { header: 'CHANNELS', tools: catTools('channels') },
      ],
    },
    {
      id: 'fib_gann',
      label: 'Gann & Fibonacci Tools',
      defaultTool: 'fibonacci',
      categoryIds: ['fibonacci', 'gann', 'pitchforks'],
      sections: [
        { header: 'FIBONACCI', tools: catTools('fibonacci') },
        { header: 'GANN', tools: catTools('gann') },
        { header: 'PITCHFORKS', tools: catTools('pitchforks') },
      ],
    },
    {
      id: 'shapes',
      label: 'Geometric Shapes & Brushes',
      defaultTool: 'rectangle',
      categoryIds: ['shapes'],
      sections: [
        {
          header: 'BRUSHES',
          tools: shapesTools.filter((t) => t.subGroup === 'Brushes'),
        },
        {
          header: 'SHAPES',
          tools: shapesTools.filter((t) => t.subGroup === 'Shapes'),
        },
        {
          header: 'ARROWS',
          tools: shapesTools.filter((t) => t.subGroup === 'Arrows'),
        },
      ],
    },
    {
      id: 'annotations',
      label: 'Annotation & Text Tools',
      defaultTool: 'text',
      categoryIds: ['annotations'],
      sections: [{ header: 'ANNOTATIONS', tools: catTools('annotations') }],
    },
    {
      id: 'forecasting',
      label: 'Forecasting & Measurement',
      defaultTool: 'long_position',
      categoryIds: ['forecasting', 'volume', 'measurement'],
      sections: [
        {
          header: 'FORECASTING',
          tools: catTools('forecasting').filter((t) => t.id !== 'date_price_range'),
        },
        { header: 'VOLUME-BASED', tools: catTools('volume') },
        {
          header: 'MEASURERS',
          tools: [
            ...catTools('measurement'),
            ...catTools('forecasting').filter((t) => t.id === 'date_price_range'),
          ].filter(
            (tool, idx, arr) => arr.findIndex((x) => x.id === tool.id) === idx
          ),
        },
      ],
    },
  ];
}

export function DrawingToolbar({
  activeTool,
  onSelectTool,
  cursorMode = 'cross',
  onSelectCursorMode,
  zoomMode = false,
  onToggleZoomMode,
  categoryLastTool,
  stayInDrawingMode,
  onToggleStayInDrawingMode,
  magnetMode,
  onToggleMagnetMode,
  onChangeMagnetMode,
  hideAllDrawings,
  onToggleHideAll,
  lockAllDrawings,
  onToggleLockAll,
  hasSelectedDrawing,
  hasAnyDrawings,
  activeIndicatorCount = 0,
  onRemoveSelected,
  onRemoveAll,
  onRemoveIndicators,
  onRemoveAllDrawingsAndIndicators,
  canUndo,
  onUndo,
  objectManagerOpen,
  onToggleObjectManager,
  drawingCount,
  favoriteTools = [],
  onToggleFavoriteTool,
  showFavoritesBar = false,
  onToggleFavoritesBar,
  onOpenToolHelp,
}: DrawingToolbarProps) {
  const railGroups = useMemo(() => buildRailGroups(), []);
  const favoriteSet = useMemo(() => new Set(favoriteTools), [favoriteTools]);
  const [groupLastTool, setGroupLastTool] = useState<
    Record<RailGroupDef['id'], Exclude<DrawingTool, 'cursor'>>
  >({
    trendlines: categoryLastTool.lines ?? 'trendline',
    fib_gann: categoryLastTool.fibonacci ?? 'fibonacci',
    shapes: categoryLastTool.shapes ?? 'rectangle',
    annotations: categoryLastTool.annotations ?? 'text',
    forecasting: categoryLastTool.forecasting ?? 'long_position',
  });

  const [openMenu, setOpenMenu] = useState<OpenMenuKind>(null);
  const [menuTop, setMenuTop] = useState<number>(8);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileCategory, setMobileCategory] = useState<DrawingCategoryId>('lines');
  const railRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const heldOpenedRef = useRef<boolean>(false);

  const normalizedMagnet: MagnetMode =
    typeof magnetMode === 'boolean' ? (magnetMode ? 'weak' : 'off') : magnetMode;

  // Keep groupLastTool synced when a tool is chosen externally (e.g. keyboard shortcut Alt+T/Alt+H)
  useEffect(() => {
    if (activeTool === 'cursor') return;
    const owner = railGroups.find((g) =>
      g.sections.some((sec) => sec.tools.some((t) => t.id === activeTool))
    );
    if (owner) {
      setGroupLastTool((prev) =>
        prev[owner.id] === activeTool ? prev : { ...prev, [owner.id]: activeTool }
      );
    }
  }, [activeTool, railGroups]);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenu]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => () => clearHoldTimer(), []);

  const computeMenuTop = (el: HTMLElement, estimatedHeight = 280) => {
    const rect = el.getBoundingClientRect();
    const railRect = railRef.current?.getBoundingClientRect();
    if (!railRect) return 8;
    const raw = rect.top - railRect.top;
    const maxTop = Math.max(8, railRect.height - estimatedHeight);
    return Math.max(4, Math.min(maxTop, raw));
  };

  const openMenuForElement = (menu: Exclude<OpenMenuKind, null>, el: HTMLElement, estHeight = 280) => {
    setMenuTop(computeMenuTop(el, estHeight));
    setOpenMenu((prev) => {
      if (!prev) return menu;
      if (prev.type !== menu.type) return menu;
      if (prev.type === 'group' && menu.type === 'group' && prev.id !== menu.id) return menu;
      return null;
    });
  };

  const startHoldToOpen = (menu: Exclude<OpenMenuKind, null>, el: HTMLElement, estHeight = 280) => {
    clearHoldTimer();
    heldOpenedRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      heldOpenedRef.current = true;
      setMenuTop(computeMenuTop(el, estHeight));
      setOpenMenu(menu);
    }, 280);
  };

  const activeGroupObj =
    openMenu?.type === 'group'
      ? railGroups.find((g) => g.id === openMenu.id) ?? null
      : null;

  const activeCursorOption =
    CURSOR_OPTIONS.find((opt) => opt.id === cursorMode) ?? CURSOR_OPTIONS[0];
  const ActiveCursorIcon = activeCursorOption.icon;

  const handleChooseToolFromFlyout = (
    groupId: RailGroupDef['id'],
    toolId: Exclude<DrawingTool, 'cursor'>
  ) => {
    setGroupLastTool((prev) => ({ ...prev, [groupId]: toolId }));
    onSelectTool(toolId);
    setOpenMenu(null);
    setMobileDrawerOpen(false);
  };

  const renderSectionedFlyout = (group: RailGroupDef) => (
    <div className="py-1.5">
      {group.sections.map((section, secIdx) => {
        if (section.tools.length === 0) return null;
        return (
          <div key={section.header} className={secIdx > 0 ? 'mt-1 pt-1 border-t border-[var(--border-subtle)]' : ''}>
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              {section.header}
            </div>
            {section.tools.map((tool) => {
              const Icon = tool.icon;
              const isSelected = activeTool === tool.id && !zoomMode;
              const isFav = favoriteSet.has(tool.id);
              return (
                <div
                  key={tool.id}
                  className={`group/toolrow w-full px-2 py-0.5 flex items-center justify-between gap-1 text-xs transition-colors ${
                    isSelected
                      ? 'bg-[#2962FF]/18 text-[#2962FF] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleChooseToolFromFlyout(group.id, tool.id)}
                    className="flex-1 min-w-0 py-1 px-1 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 opacity-85" />
                      <span className="truncate">{tool.name}</span>
                    </span>
                    {tool.shortcut && (
                      <kbd className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                        {tool.shortcut}
                      </kbd>
                    )}
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {onOpenToolHelp && (
                      <button
                        type="button"
                        aria-label={`Help for ${tool.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenToolHelp(tool.id);
                          setOpenMenu(null);
                        }}
                        className="w-6 h-6 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover/toolrow:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onToggleFavoriteTool && (
                      <button
                        type="button"
                        aria-label={
                          isFav
                            ? `Remove ${tool.name} from favorites`
                            : `Add ${tool.name} to favorites`
                        }
                        aria-pressed={isFav}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavoriteTool(tool.id);
                        }}
                        className={`w-6 h-6 rounded flex items-center justify-center transition-all cursor-pointer ${
                          isFav
                            ? 'text-[#F0B90B] opacity-100 hover:bg-[#F0B90B]/15'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover/toolrow:opacity-100 focus-visible:opacity-100'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {/* DESKTOP & TABLET TRADINGVIEW-STYLE VERTICAL DRAWING RAIL (44px compact) */}
      <div
        ref={railRef}
        role="toolbar"
        aria-label="Chart drawing tools"
        aria-orientation="vertical"
        className="hidden sm:flex relative w-[44px] shrink-0 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex-col items-center justify-between select-none z-30"
      >
        {/* Top Tool Groups (1-7) */}
        <div className="w-full py-1.5 flex flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden no-scrollbar">
          {/* 1. Cursor / Crosshair (Cross, Arrow, Eraser) */}
          <div className="relative group/slot w-full flex items-center justify-center px-0.5">
            <button
              type="button"
              aria-label={`Cursor tool: ${activeCursorOption.label}`}
              aria-pressed={activeTool === 'cursor' && !zoomMode}
              onPointerDown={(e) => startHoldToOpen({ type: 'cursor' }, e.currentTarget, 150)}
              onPointerUp={clearHoldTimer}
              onPointerLeave={clearHoldTimer}
              onClick={() => {
                if (heldOpenedRef.current) {
                  heldOpenedRef.current = false;
                  return;
                }
                if (zoomMode && onToggleZoomMode) onToggleZoomMode();
                onSelectTool('cursor');
                setOpenMenu(null);
              }}
              className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                activeTool === 'cursor' && !zoomMode
                  ? cursorMode === 'eraser'
                    ? 'bg-[#F23645]/18 text-[#F23645]'
                    : 'bg-[#2962FF]/18 text-[#2962FF]'
                  : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
              }`}
            >
              <ActiveCursorIcon className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              aria-label="Cursor options"
              aria-expanded={openMenu?.type === 'cursor'}
              onClick={(e) => openMenuForElement({ type: 'cursor' }, e.currentTarget, 150)}
              className={`absolute right-0 top-0.5 bottom-0.5 w-3 flex items-center justify-center rounded-r text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer transition-opacity ${
                openMenu?.type === 'cursor'
                  ? 'opacity-100 text-[#2962FF]'
                  : 'opacity-45 group-hover/slot:opacity-100'
              }`}
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>

          <div className="w-7 h-px bg-[var(--border-subtle)] my-1 shrink-0" />

          {/* 2-6. Grouped TradingView Tool Slots with Right-Edge Flyout Chevrons */}
          {railGroups.map((group) => {
            const lastToolId = groupLastTool[group.id] ?? group.defaultTool;
            const lastToolDef =
              ALL_DRAWING_TOOLS.find((t) => t.id === lastToolId) ??
              group.sections[0]?.tools[0];
            const Icon = lastToolDef?.icon ?? TvCrosshairIcon;
            const isGroupActive =
              !zoomMode &&
              group.sections.some((s) => s.tools.some((t) => t.id === activeTool));
            const isMenuOpen = openMenu?.type === 'group' && openMenu.id === group.id;

            return (
              <div
                key={group.id}
                className="relative group/slot w-full flex items-center justify-center px-0.5"
              >
                <button
                  type="button"
                  aria-label={`${group.label}: ${lastToolDef?.name ?? group.label}`}
                  aria-pressed={isGroupActive}
                  onPointerDown={(e) =>
                    startHoldToOpen({ type: 'group', id: group.id }, e.currentTarget, 320)
                  }
                  onPointerUp={clearHoldTimer}
                  onPointerLeave={clearHoldTimer}
                  onClick={() => {
                    if (heldOpenedRef.current) {
                      heldOpenedRef.current = false;
                      return;
                    }
                    if (zoomMode && onToggleZoomMode) onToggleZoomMode();
                    if (lastToolDef) {
                      onSelectTool(lastToolDef.id);
                    }
                    setOpenMenu(null);
                  }}
                  className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                    isGroupActive || isMenuOpen
                      ? 'bg-[#2962FF]/18 text-[#2962FF]'
                      : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  aria-label={`Open ${group.label} menu`}
                  aria-expanded={isMenuOpen}
                  aria-haspopup="menu"
                  onClick={(e) =>
                    openMenuForElement({ type: 'group', id: group.id }, e.currentTarget, 320)
                  }
                  className={`absolute right-0 top-0.5 bottom-0.5 w-3 flex items-center justify-center rounded-r text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer transition-opacity ${
                    isMenuOpen
                      ? 'opacity-100 text-[#2962FF]'
                      : 'opacity-45 group-hover/slot:opacity-100'
                  }`}
                >
                  <ChevronRight className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}

          <div className="w-7 h-px bg-[var(--border-subtle)] my-1 shrink-0" />

          {/* 7. Measurement & Zoom (Measure Ruler + Zoom In Magnifying Glass) */}
          <button
            type="button"
            aria-label="Measure tool"
            aria-pressed={activeTool === 'measure' && !zoomMode}
            onClick={() => {
              if (zoomMode && onToggleZoomMode) onToggleZoomMode();
              onSelectTool(activeTool === 'measure' ? 'cursor' : 'measure');
              setOpenMenu(null);
            }}
            className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              activeTool === 'measure' && !zoomMode
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <TvMeasureIcon className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            aria-label="Zoom In tool"
            aria-pressed={zoomMode}
            onClick={() => {
              setOpenMenu(null);
              if (onToggleZoomMode) {
                onToggleZoomMode();
              }
            }}
            className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              zoomMode
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <ZoomIn className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* 8. Bottom Utility Controls */}
        <div className="w-full py-1.5 border-t border-[var(--border-subtle)] flex flex-col items-center gap-0.5 bg-[var(--bg-surface)] shrink-0">
          {/* Magnet Mode (Weak / Strong / Off with Flyout Chevron) */}
          <div className="relative group/slot w-full flex items-center justify-center px-0.5">
            <button
              type="button"
              aria-label="Toggle Magnet Mode"
              aria-pressed={normalizedMagnet !== 'off'}
              onPointerDown={(e) => startHoldToOpen({ type: 'magnet' }, e.currentTarget, 150)}
              onPointerUp={clearHoldTimer}
              onPointerLeave={clearHoldTimer}
              onClick={() => {
                if (heldOpenedRef.current) {
                  heldOpenedRef.current = false;
                  return;
                }
                onToggleMagnetMode();
                setOpenMenu(null);
              }}
              className={`relative w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                normalizedMagnet !== 'off'
                  ? 'bg-[#2962FF]/18 text-[#2962FF]'
                  : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
              }`}
            >
              <TvMagnetIcon className="w-[18px] h-[18px]" />
              {normalizedMagnet !== 'off' && (
                <span className="absolute top-0.5 right-0.5 text-[8px] font-mono font-bold leading-none text-[#2962FF]">
                  {normalizedMagnet === 'strong' ? 'S' : 'W'}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-label="Magnet strength options"
              aria-expanded={openMenu?.type === 'magnet'}
              onClick={(e) => openMenuForElement({ type: 'magnet' }, e.currentTarget, 150)}
              className={`absolute right-0 top-0.5 bottom-0.5 w-3 flex items-center justify-center rounded-r text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer transition-opacity ${
                openMenu?.type === 'magnet'
                  ? 'opacity-100 text-[#2962FF]'
                  : 'opacity-45 group-hover/slot:opacity-100'
              }`}
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Stay in Drawing Mode */}
          <button
            type="button"
            aria-label="Toggle Stay in Drawing Mode"
            aria-pressed={stayInDrawingMode}
            onClick={onToggleStayInDrawingMode}
            className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              stayInDrawingMode
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <InfinityIcon className="w-[18px] h-[18px]" />
          </button>

          {/* Lock All Drawings */}
          <button
            type="button"
            aria-label={lockAllDrawings ? 'Unlock All Drawings' : 'Lock All Drawings'}
            aria-pressed={lockAllDrawings}
            onClick={onToggleLockAll}
            className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              lockAllDrawings
                ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            {lockAllDrawings ? (
              <Lock className="w-[18px] h-[18px]" />
            ) : (
              <Unlock className="w-[18px] h-[18px]" />
            )}
          </button>

          {/* Hide All Drawings */}
          <button
            type="button"
            aria-label={hideAllDrawings ? 'Show All Drawings' : 'Hide All Drawings'}
            aria-pressed={hideAllDrawings}
            onClick={onToggleHideAll}
            className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              hideAllDrawings
                ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            {hideAllDrawings ? (
              <EyeOff className="w-[18px] h-[18px]" />
            ) : (
              <Eye className="w-[18px] h-[18px]" />
            )}
          </button>

          <div className="w-7 h-px bg-[var(--border-subtle)] my-0.5 shrink-0" />

          {/* Remove Drawings / Indicators / All Dropdown */}
          <div className="relative group/slot w-full flex items-center justify-center px-0.5">
            <button
              type="button"
              aria-label="Remove drawings or indicators"
              aria-expanded={openMenu?.type === 'remove'}
              onClick={(e) => {
                if (hasSelectedDrawing && !openMenu) {
                  openMenuForElement({ type: 'remove' }, e.currentTarget, 175);
                } else {
                  openMenuForElement({ type: 'remove' }, e.currentTarget, 175);
                }
              }}
              className={`w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                openMenu?.type === 'remove'
                  ? 'bg-[#F23645]/15 text-[#F23645]'
                  : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-[#F23645] hover:bg-[#F23645]/10'
              }`}
            >
              <Trash2 className="w-[18px] h-[18px]" />
            </button>
            <button
              type="button"
              aria-label="Open remove options menu"
              aria-expanded={openMenu?.type === 'remove'}
              onClick={(e) => openMenuForElement({ type: 'remove' }, e.currentTarget, 175)}
              className={`absolute right-0 top-0.5 bottom-0.5 w-3 flex items-center justify-center rounded-r text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer transition-opacity ${
                openMenu?.type === 'remove'
                  ? 'opacity-100 text-[#F23645]'
                  : 'opacity-45 group-hover/slot:opacity-100'
              }`}
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Object Tree Toggle */}
          <button
            type="button"
            aria-label="Toggle Object Tree"
            aria-pressed={objectManagerOpen}
            onClick={onToggleObjectManager}
            className={`relative w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              objectManagerOpen
                ? 'bg-[#2962FF]/18 text-[#2962FF]'
                : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
            }`}
          >
            <Layers className="w-[18px] h-[18px]" />
            {drawingCount > 0 && (
              <span className="absolute top-0.5 right-0.5 text-[9px] font-mono font-semibold text-[#2962FF] leading-none">
                {drawingCount}
              </span>
            )}
          </button>

          {/* Show / Hide Favorite Drawing Tools Toolbar (TradingView bottom star) */}
          {onToggleFavoritesBar && (
            <button
              type="button"
              aria-label={
                showFavoritesBar
                  ? 'Hide favorite drawing tools toolbar'
                  : 'Show favorite drawing tools toolbar'
              }
              aria-pressed={showFavoritesBar}
              onClick={onToggleFavoritesBar}
              className={`relative w-9 h-9 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                showFavoritesBar
                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'text-[#1E293B] dark:text-[#D1D4DC] hover:text-black dark:hover:text-white hover:bg-black/8 dark:hover:bg-white/10'
              }`}
            >
              <Star className={`w-[17px] h-[17px] ${showFavoritesBar ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>

        {/* FLYOUT POPOVER: CURSOR OPTIONS */}
        {openMenu?.type === 'cursor' && (
          <div
            role="menu"
            style={{ top: menuTop }}
            className="absolute left-[44px] ml-1 w-48 py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50"
          >
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              CURSORS
            </div>
            {CURSOR_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isSelected = activeTool === 'cursor' && !zoomMode && cursorMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (zoomMode && onToggleZoomMode) onToggleZoomMode();
                    onSelectCursorMode?.(opt.id);
                    onSelectTool('cursor');
                    setOpenMenu(null);
                  }}
                  className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2962FF]/18 text-[#2962FF] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 opacity-85" />
                    <span>{opt.label}</span>
                  </span>
                  {opt.shortcut && (
                    <kbd className="text-[10px] font-mono text-[var(--text-muted)]">
                      {opt.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* FLYOUT POPOVER: GROUPED TOOL MENU WITH UPPERCASE SUB-HEADERS */}
        {activeGroupObj && (
          <div
            role="menu"
            style={{ top: menuTop }}
            className="absolute left-[44px] ml-1 w-[276px] max-h-[72vh] flex flex-col bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50 overflow-hidden"
          >
            <div className="overflow-y-auto flex-1">{renderSectionedFlyout(activeGroupObj)}</div>
          </div>
        )}

        {/* FLYOUT POPOVER: MAGNET STRENGTH */}
        {openMenu?.type === 'magnet' && (
          <div
            role="menu"
            style={{ top: menuTop }}
            className="absolute left-[44px] ml-1 w-52 py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50"
          >
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              MAGNET MODE
            </div>
            {(
              [
                { id: 'weak', label: 'Weak Magnet', desc: 'Snap near OHLC' },
                { id: 'strong', label: 'Strong Magnet', desc: 'Always snap OHLC' },
                { id: 'off', label: 'Off', desc: 'Free placement' },
              ] as const
            ).map((opt) => {
              const active = normalizedMagnet === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (onChangeMagnetMode) {
                      onChangeMagnetMode(opt.id);
                    } else if ((opt.id === 'off') === (normalizedMagnet !== 'off')) {
                      onToggleMagnetMode();
                    }
                    setOpenMenu(null);
                  }}
                  className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#2962FF]/18 text-[#2962FF] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <TvMagnetIcon className="w-3.5 h-3.5 opacity-80" />
                    <span>{opt.label}</span>
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* FLYOUT POPOVER: REMOVE DRAWINGS / INDICATORS / ALL */}
        {openMenu?.type === 'remove' && (
          <div
            role="menu"
            style={{ top: menuTop }}
            className="absolute left-[44px] ml-1 w-56 py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50"
          >
            <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              REMOVE OBJECTS
            </div>
            {hasSelectedDrawing && (
              <button
                type="button"
                onClick={() => {
                  onRemoveSelected();
                  setOpenMenu(null);
                }}
                className="w-full px-3 py-1.5 flex items-center justify-between text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Eraser className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>Remove selected</span>
                </span>
                <kbd className="text-[10px] font-mono text-[var(--text-muted)]">Del</kbd>
              </button>
            )}
            <button
              type="button"
              disabled={!hasAnyDrawings}
              onClick={() => {
                onRemoveAll();
                setOpenMenu(null);
              }}
              className="w-full px-3 py-1.5 flex items-center justify-between text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] disabled:opacity-35 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5 text-[#F23645]" />
                <span>Remove {drawingCount > 0 ? `${drawingCount} ` : ''}drawings</span>
              </span>
            </button>
            <button
              type="button"
              disabled={activeIndicatorCount === 0}
              onClick={() => {
                onRemoveIndicators?.();
                setOpenMenu(null);
              }}
              className="w-full px-3 py-1.5 flex items-center justify-between text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] disabled:opacity-35 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>
                  Remove {activeIndicatorCount > 0 ? `${activeIndicatorCount} ` : ''}indicators
                </span>
              </span>
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              disabled={!hasAnyDrawings && activeIndicatorCount === 0}
              onClick={() => {
                if (onRemoveAllDrawingsAndIndicators) {
                  onRemoveAllDrawingsAndIndicators();
                } else {
                  if (hasAnyDrawings) onRemoveAll();
                  if (activeIndicatorCount > 0) onRemoveIndicators?.();
                }
                setOpenMenu(null);
              }}
              className="w-full px-3 py-1.5 flex items-center justify-between text-left text-xs text-[#F23645] hover:bg-[#F23645]/10 disabled:opacity-35 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove drawings &amp; indicators</span>
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile drawing UI is provided cleanly by MobileChartControls bottom sheet */}
      <div className="hidden">
        {mobileDrawerOpen && (
          <div className="mb-2 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl overflow-hidden max-h-[62vh] flex flex-col">
            <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Drawing Tools
              </span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1 text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex overflow-x-auto gap-1 px-2 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              {DRAWING_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setMobileCategory(cat.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                    mobileCategory === cat.id
                      ? 'bg-[#2962FF] text-white'
                      : 'text-[var(--text-secondary)] bg-[var(--bg-surface)]'
                  }`}
                >
                  {cat.shortLabel}
                </button>
              ))}
            </div>
            <div className="overflow-y-auto flex-1 py-1">
              {(DRAWING_CATEGORIES.find((c) => c.id === mobileCategory) ?? DRAWING_CATEGORIES[0]).tools.map(
                (tool) => {
                  const Icon = tool.icon;
                  const isSelected = activeTool === tool.id;
                  const isFav = favoriteSet.has(tool.id);
                  return (
                    <div
                      key={tool.id}
                      className={`w-full px-2 py-0.5 flex items-center justify-between gap-1 text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTool(tool.id);
                          setMobileDrawerOpen(false);
                        }}
                        className="flex-1 min-w-0 py-1 px-1 flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-3.5 h-3.5 shrink-0 opacity-85" />
                          <span className="truncate">{tool.name}</span>
                        </span>
                        {tool.shortcut && (
                          <kbd className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">
                            {tool.shortcut}
                          </kbd>
                        )}
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {onOpenToolHelp && (
                          <button
                            type="button"
                            aria-label={`Help for ${tool.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenToolHelp(tool.id);
                              setMobileDrawerOpen(false);
                            }}
                            className="w-7 h-7 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <HelpCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onToggleFavoriteTool && (
                          <button
                            type="button"
                            aria-label={
                              isFav
                                ? `Remove ${tool.name} from favorites`
                                : `Add ${tool.name} to favorites`
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavoriteTool(tool.id);
                            }}
                            className={`w-7 h-7 rounded flex items-center justify-center cursor-pointer ${
                              isFav ? 'text-[#F0B90B]' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }
              )}
            </div>
          </div>
        )}

        <div className="h-11 px-2 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-lg flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onSelectTool('cursor')}
            className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1 ${
              activeTool === 'cursor'
                ? 'bg-[#2962FF]/15 text-[#2962FF]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <TvCrosshairIcon className="w-4 h-4" />
            <span>Cursor</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen((o) => !o)}
            className="px-3 py-1.5 rounded bg-[#2962FF] text-white text-xs font-medium"
          >
            {mobileDrawerOpen ? 'Close Tools' : 'Drawing Tools'}
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              className="p-1.5 text-[var(--text-secondary)] disabled:opacity-30"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleObjectManager}
              className="p-1.5 text-[var(--text-secondary)]"
            >
              <Layers className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
