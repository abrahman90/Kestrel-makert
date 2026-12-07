import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  BellPlus,
  ChevronDown,
  Clipboard,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  MoreHorizontal,
  Settings,
  Trash2,
  Type,
  Unlock,
  X,
} from 'lucide-react';
import { getDrawingToolDef } from '../../data/drawingToolsCatalog';
import { getToolCapabilities } from '../../data/drawingTemplatesCatalog';
import {
  ChartDrawing,
  DrawingTemplate,
  Instrument,
  LineStyle,
} from '../../types/market';
import { roundPriceToDecimals } from '../../utils/alertHelpers';
import { getDrawingLabelText } from '../../utils/chartZoom';
import { DrawingSettingsModal, DrawingSettingsTab } from './DrawingSettingsModal';

const COLOR_SWATCHES = [
  '#2962FF',
  '#089981',
  '#F23645',
  '#F0B90B',
  '#AB47BC',
  '#26A69A',
  '#FF6D00',
  '#D1D4DC',
  '#787B86',
  '#FFFFFF',
];

const STROKE_WIDTHS = [1, 2, 3, 4] as const;

export type VisualOrderAction = 'front' | 'back' | 'forward' | 'backward';

export interface SelectionBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  containerWidth: number;
  containerHeight: number;
}

interface DrawingContextualToolbarProps {
  drawing: ChartDrawing;
  instrument: Instrument;
  anchorBounds: SelectionBounds | null;
  hasClipboard: boolean;
  lastCandleIndex?: number;
  onUpdate: (id: string, patch: Partial<ChartDrawing>) => void;
  onClone: (id: string) => void;
  onCopy: (id: string) => void;
  onPaste: () => void;
  onDelete: (id: string) => void;
  onVisualOrder: (id: string, action: VisualOrderAction) => void;
  onOpenTemplates: () => void;
  templates?: DrawingTemplate[];
  onApplyTemplate?: (tpl: DrawingTemplate) => void;
  onSaveTemplate?: (name: string, includeText: boolean) => void;
  onApplyDefaultTemplate?: () => void;
  onDeleteTemplate?: (id: string) => void;
  onCreateAlert?: (targetPrice: number) => void;
  onStartInlineTextEdit?: () => void;
}

type PopoverKind = 'templates' | 'lineColor' | 'fillColor' | 'strokeWidth' | 'lineStyle' | 'more' | null;

function TemplatesGridPlusIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="4.5" height="4.5" rx="0.9" />
      <rect x="9.5" y="2" width="4.5" height="4.5" rx="0.9" />
      <rect x="2" y="9.5" width="4.5" height="4.5" rx="0.9" />
      <path d="M11.75 9.5v4.5M9.5 11.75h4.5" />
    </svg>
  );
}

function LineStyleGlyph({ style }: { style: LineStyle }) {
  const dash = style === 'dashed' ? '4 2.5' : style === 'dotted' ? '1.5 2' : undefined;
  return (
    <svg width="18" height="12" viewBox="0 0 18 12" fill="none" aria-hidden="true">
      <line
        x1="1"
        y1="6"
        x2="17"
        y2="6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeDasharray={dash}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DrawingContextualToolbar({
  drawing,
  instrument,
  anchorBounds,
  hasClipboard,
  lastCandleIndex,
  onUpdate,
  onClone,
  onCopy,
  onPaste,
  onDelete,
  onVisualOrder,
  onOpenTemplates,
  templates = [],
  onApplyTemplate,
  onSaveTemplate,
  onApplyDefaultTemplate,
  onDeleteTemplate,
  onCreateAlert,
  onStartInlineTextEdit,
}: DrawingContextualToolbarProps) {
  const [activePopover, setActivePopover] = useState<PopoverKind>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 90, left: 160 });
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<DrawingSettingsTab>('style');
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [saveTemplateName, setSaveTemplateName] = useState('');
  const [saveIncludeText, setSaveIncludeText] = useState(true);
  const [existingNamesOpen, setExistingNamesOpen] = useState(false);

  const toolTemplates = templates.filter((t) => t.tool === drawing.tool);
  const userToolTemplates = toolTemplates
    .filter((t) => !t.isSystemDefault)
    .sort((a, b) => a.name.localeCompare(b.name));
  const systemToolTemplates = toolTemplates.filter((t) => t.isSystemDefault);
  const orderedToolTemplates = [...userToolTemplates, ...systemToolTemplates];

  // Draggable toolbar position (clamped cleanly inside parent chart pane)
  const toolbarRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startLeft: number;
    startTop: number;
  } | null>(null);

  const isPosition = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const posData = drawing.positionData;

  useEffect(() => {
    if (!activePopover) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        toolbarRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setActivePopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePopover(null);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePopover]);

  const toolDef = getDrawingToolDef(drawing.tool);
  const caps = getToolCapabilities(drawing.tool, drawing.category);
  const labelTextValue = getDrawingLabelText(drawing);

  const resolveDrawingAlertPrice = (): number | null => {
    if (drawing.tool === 'vertical') return null;
    if (posData && Number.isFinite(posData.entryPrice) && posData.entryPrice > 0) {
      return roundPriceToDecimals(posData.entryPrice, instrument.decimals);
    }
    if (drawing.points.length === 0) return null;
    if (drawing.points.length === 1) {
      const p = drawing.points[0].price;
      return Number.isFinite(p) && p > 0 ? roundPriceToDecimals(p, instrument.decimals) : null;
    }
    const p0 = drawing.points[0];
    const p1 = drawing.points[1];
    const isSlopedLine =
      drawing.tool === 'trendline' ||
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle';
    if (isSlopedLine && typeof lastCandleIndex === 'number' && p1.index !== p0.index) {
      const minIdx = Math.min(p0.index, p1.index);
      const maxIdx = Math.max(p0.index, p1.index);
      const withinSegment = lastCandleIndex >= minIdx && lastCandleIndex <= maxIdx;
      const extendsRight =
        drawing.tool === 'ray' ||
        drawing.tool === 'extended_line' ||
        Boolean(drawing.extendRight);
      const extendsLeft = drawing.tool === 'extended_line' || Boolean(drawing.extendLeft);
      if (
        withinSegment ||
        (extendsRight && lastCandleIndex >= minIdx) ||
        (extendsLeft && lastCandleIndex <= maxIdx)
      ) {
        const slope = (p1.price - p0.price) / (p1.index - p0.index);
        const projected = p0.price + slope * (lastCandleIndex - p0.index);
        const minP = Math.min(p0.price, p1.price);
        const maxP = Math.max(p0.price, p1.price);
        if (
          Number.isFinite(projected) &&
          projected > 0 &&
          projected >= minP * 0.25 &&
          projected <= maxP * 4
        ) {
          return roundPriceToDecimals(projected, instrument.decimals);
        }
      }
    }
    const fallback = Number.isFinite(p1.price) && p1.price > 0 ? p1.price : p0.price;
    return Number.isFinite(fallback) && fallback > 0
      ? roundPriceToDecimals(fallback, instrument.decimals)
      : null;
  };

  const alertTargetPrice = resolveDrawingAlertPrice();

  const openPopoverAt = (
    kind: Exclude<PopoverKind, null>,
    e: React.MouseEvent<HTMLButtonElement>,
    menuWidth = 180
  ) => {
    if (activePopover === kind) {
      setActivePopover(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    setPopoverPos({
      top: Math.min(window.innerHeight - 240, rect.bottom + 6),
      left: Math.min(window.innerWidth - menuWidth - 8, Math.max(8, rect.left)),
    });
    setActivePopover(kind);
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const bar = toolbarRef.current;
    const parent = bar?.offsetParent as HTMLElement | null;
    if (!bar || !parent) return;
    const barRect = bar.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    dragOriginRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft: barRect.left - parentRect.left,
      startTop: barRect.top - parentRect.top,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setActivePopover(null);
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const orig = dragOriginRef.current;
    const bar = toolbarRef.current;
    const parent = bar?.offsetParent as HTMLElement | null;
    if (!orig || orig.pointerId !== e.pointerId || !bar || !parent) return;
    const maxX = Math.max(8, parent.clientWidth - bar.offsetWidth - 8);
    const maxY = Math.max(8, parent.clientHeight - bar.offsetHeight - 8);
    const nextX = Math.max(8, Math.min(maxX, orig.startLeft + (e.clientX - orig.startClientX)));
    const nextY = Math.max(8, Math.min(maxY, orig.startTop + (e.clientY - orig.startClientY)));
    setDragPos({ x: nextX, y: nextY });
  };

  const handleGripPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current?.pointerId === e.pointerId) {
      dragOriginRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const currentStrokePx = Math.max(1, Math.min(4, Math.round(drawing.lineWidth || 2)));

  const positionStyle: React.CSSProperties = dragPos
    ? { left: dragPos.x, top: dragPos.y }
    : anchorBounds && anchorBounds.containerWidth > 0
    ? {
        top: 10,
        left: Math.max(
          16,
          Math.min(anchorBounds.containerWidth - 420, (anchorBounds.containerWidth - 360) / 2)
        ),
      }
    : { top: 10, left: '50%', transform: 'translateX(-50%)' };

  return (
    <>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={`${toolDef?.name ?? 'Drawing'} controls`}
        style={positionStyle}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="absolute z-30 inline-flex flex-nowrap items-center gap-0.5 px-1 py-0.5 bg-[var(--bg-surface)]/96 backdrop-blur-sm border border-[var(--border-strong)] rounded-md shadow-2xl select-none"
      >
        {/* 6-Dot Draggable Grip Handle */}
        <div
          role="button"
          tabIndex={0}
          title="Drag floating toolbar"
          aria-label="Drag floating toolbar"
          onPointerDown={handleGripPointerDown}
          onPointerMove={handleGripPointerMove}
          onPointerUp={handleGripPointerUp}
          onPointerCancel={handleGripPointerUp}
          className="h-7 px-0.5 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing shrink-0 touch-none"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>

        {/* Templates Dropdown Button (TradingView [⊞+] style) */}
        <button
          type="button"
          title="Templates"
          aria-label="Templates"
          onClick={(e) => {
            if (onApplyTemplate || onSaveTemplate) {
              openPopoverAt('templates', e, 232);
            } else {
              setActivePopover(null);
              onOpenTemplates();
            }
          }}
          className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
            activePopover === 'templates'
              ? 'bg-[#2962FF]/15 text-[#2962FF]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
          }`}
        >
          <TemplatesGridPlusIcon />
        </button>

        <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 shrink-0" />

        {/* Line / Border Color Swatch */}
        <button
          type="button"
          title={caps.hasFill ? 'Border color' : 'Line color'}
          aria-label={caps.hasFill ? 'Border color' : 'Line color'}
          onClick={(e) => openPopoverAt('lineColor', e, 186)}
          className="h-7 w-7 flex items-center justify-center rounded hover:bg-[var(--bg-panel)] transition-colors cursor-pointer shrink-0"
        >
          <span
            className="w-3.5 h-3.5 rounded-sm border border-white/25 shadow-inner"
            style={{ backgroundColor: drawing.color }}
          />
        </button>

        {/* Fill Color Swatch */}
        {caps.hasFill && (
          <button
            type="button"
            title="Background fill color"
            aria-label="Background fill color"
            onClick={(e) => openPopoverAt('fillColor', e, 186)}
            className="h-7 w-7 flex items-center justify-center rounded hover:bg-[var(--bg-panel)] transition-colors cursor-pointer shrink-0"
          >
            <span
              className="w-3.5 h-3.5 rounded-full border border-white/30"
              style={{
                backgroundColor: drawing.fillColor ?? drawing.color,
                opacity: Math.max(0.35, drawing.fillOpacity ?? 0.4),
              }}
            />
          </button>
        )}

        {/* Stroke Width (1px - 4px) */}
        {caps.hasLineStyle && (
          <button
            type="button"
            title={`Line width (${currentStrokePx}px)`}
            aria-label="Line width"
            onClick={(e) => openPopoverAt('strokeWidth', e, 132)}
            className={`h-7 px-1.5 flex items-center gap-1 rounded text-[11px] font-mono transition-colors cursor-pointer shrink-0 ${
              activePopover === 'strokeWidth'
                ? 'bg-[#2962FF]/15 text-[#2962FF]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <span
              className="w-3.5 rounded-full bg-current block"
              style={{ height: `${Math.min(4, Math.max(1, currentStrokePx))}px` }}
            />
            <span>{currentStrokePx}px</span>
          </button>
        )}

        {/* Line Style (Solid / Dashed / Dotted) */}
        {caps.hasLineStyle && (
          <button
            type="button"
            title={`Line style (${drawing.lineStyle})`}
            aria-label="Line style"
            onClick={(e) => openPopoverAt('lineStyle', e, 140)}
            className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
              activePopover === 'lineStyle'
                ? 'bg-[#2962FF]/15 text-[#2962FF]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <LineStyleGlyph style={drawing.lineStyle} />
          </button>
        )}

        {/* Text ('T') — opens live inline text editor on canvas */}
        {(caps.hasText || caps.hasTable) && (
          <button
            type="button"
            title={labelTextValue ? 'Edit label text on chart' : 'Add text on chart'}
            aria-label="Add or edit text"
            onClick={() => {
              setActivePopover(null);
              if (!caps.hasTable && onStartInlineTextEdit) {
                onStartInlineTextEdit();
              } else {
                setSettingsTab('text');
                setSettingsModalOpen(true);
              }
            }}
            className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
              labelTextValue
                ? 'text-[#2962FF] bg-[#2962FF]/12 hover:bg-[#2962FF]/20'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
          </button>
        )}

        <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 shrink-0" />

        {/* Settings Gear (opens TradingView DrawingSettingsModal) */}
        <button
          type="button"
          title="Settings"
          aria-label="Drawing settings"
          onClick={() => {
            setActivePopover(null);
            setSettingsTab(isPosition ? 'coordinates' : 'style');
            setSettingsModalOpen(true);
          }}
          className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer shrink-0"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        {/* Clone / Duplicate */}
        <button
          type="button"
          title="Clone"
          aria-label="Clone drawing"
          onClick={() => {
            setActivePopover(null);
            onClone(drawing.id);
          }}
          className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer shrink-0"
        >
          <CopyPlus className="w-3.5 h-3.5" />
        </button>

        {/* Add Alert on Drawing */}
        {onCreateAlert && alertTargetPrice !== null && (
          <button
            type="button"
            title={`Add alert at ${alertTargetPrice.toFixed(instrument.decimals)}`}
            aria-label="Create alert at drawing price"
            onClick={() => {
              setActivePopover(null);
              onCreateAlert(alertTargetPrice);
            }}
            className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[#2962FF] hover:bg-[#2962FF]/12 transition-colors cursor-pointer shrink-0"
          >
            <BellPlus className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Lock / Unlock */}
        <button
          type="button"
          title={drawing.locked ? 'Unlock' : 'Lock'}
          aria-label={drawing.locked ? 'Unlock drawing' : 'Lock drawing'}
          onClick={() => onUpdate(drawing.id, { locked: !drawing.locked })}
          className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
            drawing.locked
              ? 'text-[#F0B90B] bg-[#F0B90B]/12'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
          }`}
        >
          {drawing.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
        </button>

        {/* Hide / Show */}
        <button
          type="button"
          title={drawing.visible ? 'Hide' : 'Show'}
          aria-label={drawing.visible ? 'Hide drawing' : 'Show drawing'}
          onClick={() => onUpdate(drawing.id, { visible: !drawing.visible })}
          className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
            !drawing.visible
              ? 'text-[#F0B90B] bg-[#F0B90B]/12'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
          }`}
        >
          {drawing.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </button>

        {/* Delete */}
        <button
          type="button"
          title="Remove (Delete)"
          aria-label="Delete drawing"
          onClick={() => {
            setActivePopover(null);
            onDelete(drawing.id);
          }}
          className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/12 transition-colors cursor-pointer shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        {/* More (...) */}
        <button
          type="button"
          title="More options"
          aria-label="More drawing options"
          onClick={(e) => openPopoverAt('more', e, 210)}
          className={`h-7 w-7 flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
            activePopover === 'more'
              ? 'bg-[#2962FF]/15 text-[#2962FF]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
          }`}
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* POPOVER: LINE COLOR & OPACITY */}
      {activePopover === 'lineColor' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed w-[186px] p-2.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50 space-y-2"
        >
          <div className="grid grid-cols-5 gap-1.5">
            {COLOR_SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  onUpdate(drawing.id, { color: c });
                  setActivePopover(null);
                }}
                className={`w-6 h-6 rounded-sm border cursor-pointer ${
                  drawing.color.toLowerCase() === c.toLowerCase()
                    ? 'border-white ring-1 ring-[#2962FF]'
                    : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
          <label className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] pt-1.5 border-t border-[var(--border-subtle)]">
            <span>Custom</span>
            <input
              type="color"
              value={drawing.color}
              onChange={(e) => onUpdate(drawing.id, { color: e.target.value })}
              className="w-6 h-5 bg-transparent cursor-pointer"
            />
          </label>
          <div className="pt-1 border-t border-[var(--border-subtle)]">
            <div className="flex justify-between text-[10px] text-[var(--text-muted)] mb-1">
              <span>Opacity</span>
              <span className="font-mono">{Math.round((drawing.opacity ?? 1) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={drawing.opacity ?? 1}
              onChange={(e) => onUpdate(drawing.id, { opacity: Number(e.target.value) })}
              className="w-full accent-[#2962FF] cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* POPOVER: FILL COLOR & OPACITY */}
      {activePopover === 'fillColor' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed w-[186px] p-2.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50 space-y-2"
        >
          <div className="grid grid-cols-5 gap-1.5">
            {COLOR_SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onUpdate(drawing.id, { fillColor: c })}
                className={`w-6 h-6 rounded-sm border cursor-pointer ${
                  (drawing.fillColor ?? drawing.color).toLowerCase() === c.toLowerCase()
                    ? 'border-white ring-1 ring-[#2962FF]'
                    : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
                aria-label={`Fill color ${c}`}
              />
            ))}
          </div>
          <div className="pt-1.5 border-t border-[var(--border-subtle)]">
            <div className="flex justify-between text-[10px] text-[var(--text-muted)] mb-1">
              <span>Fill Opacity</span>
              <span className="font-mono">{Math.round((drawing.fillOpacity ?? 0.16) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.75}
              step={0.02}
              value={drawing.fillOpacity ?? 0.16}
              onChange={(e) => onUpdate(drawing.id, { fillOpacity: Number(e.target.value) })}
              className="w-full accent-[#2962FF] cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* POPOVER: STROKE WIDTH (1px-4px) */}
      {activePopover === 'strokeWidth' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed w-[132px] py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50"
        >
          {STROKE_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                onUpdate(drawing.id, { lineWidth: w });
                setActivePopover(null);
              }}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-xs font-mono cursor-pointer ${
                currentStrokePx === w
                  ? 'bg-[#2962FF]/15 text-[#2962FF] font-semibold'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
              }`}
            >
              <span className="flex-1 block rounded-full bg-current" style={{ height: `${w}px` }} />
              <span>{w}px</span>
            </button>
          ))}
        </div>
      )}

      {/* POPOVER: LINE STYLE (Solid / Dashed / Dotted) */}
      {activePopover === 'lineStyle' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed w-[140px] py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50"
        >
          {(
            [
              { id: 'solid', label: 'Solid' },
              { id: 'dashed', label: 'Dashed' },
              { id: 'dotted', label: 'Dotted' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                onUpdate(drawing.id, { lineStyle: opt.id });
                setActivePopover(null);
              }}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                drawing.lineStyle === opt.id
                  ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
              }`}
            >
              <LineStyleGlyph style={opt.id} />
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* POPOVER: MORE OPTIONS */}
      {activePopover === 'more' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed w-[210px] py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-md shadow-2xl z-50 text-xs"
        >
          <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Visual Order
          </div>
          <button
            type="button"
            onClick={() => {
              onVisualOrder(drawing.id, 'front');
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <ArrowUpToLine className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Bring to Front
          </button>
          <button
            type="button"
            onClick={() => {
              onVisualOrder(drawing.id, 'back');
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <ArrowDownToLine className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Send to Back
          </button>
          <button
            type="button"
            onClick={() => {
              onVisualOrder(drawing.id, 'forward');
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Bring Forward
          </button>
          <button
            type="button"
            onClick={() => {
              onVisualOrder(drawing.id, 'backward');
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Send Backward
          </button>

          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={() => {
              onCopy(drawing.id);
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              Copy
            </span>
            <kbd className="text-[10px] font-mono text-[var(--text-muted)]">Ctrl+C</kbd>
          </button>
          <button
            type="button"
            disabled={!hasClipboard}
            onClick={() => {
              onPaste();
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] disabled:opacity-35 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Clipboard className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              Paste
            </span>
            <kbd className="text-[10px] font-mono text-[var(--text-muted)]">Ctrl+V</kbd>
          </button>

          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={() => {
              setSettingsTab('visibility');
              setSettingsModalOpen(true);
              setActivePopover(null);
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Eye className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              Visibility by Timeframe
            </span>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {drawing.visibleIntervals?.length ?? 'All'}
            </span>
          </button>
        </div>
      )}

      {/* TRADINGVIEW-STYLE TEMPLATES DROPDOWN MENU */}
      {activePopover === 'templates' && (
        <div
          ref={popoverRef}
          style={{ top: popoverPos.top, left: popoverPos.left }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 py-1.5 rounded-md bg-[#1E222D] border border-[#2A2E39] shadow-2xl text-[13px] text-[#D1D4DC]"
        >
          <button
            type="button"
            onClick={() => {
              setActivePopover(null);
              setSaveTemplateName(labelTextValue || '');
              setSaveIncludeText(true);
              setExistingNamesOpen(false);
              setSaveTemplateOpen(true);
            }}
            className="w-full px-3.5 py-2 text-left text-[#D1D4DC] hover:bg-[#2A2E39] transition-colors cursor-pointer"
          >
            Save Drawing Template As...
          </button>
          <button
            type="button"
            onClick={() => {
              setActivePopover(null);
              onApplyDefaultTemplate?.();
            }}
            className="w-full px-3.5 py-2 text-left text-[#D1D4DC] hover:bg-[#2A2E39] transition-colors cursor-pointer"
          >
            Apply Default Drawing Template
          </button>

          {orderedToolTemplates.length > 0 && (
            <>
              <div className="my-1.5 border-t border-[#2A2E39]" />
              <div className="max-h-60 overflow-y-auto tv-scroll">
                {orderedToolTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="group/tplitem flex items-center justify-between gap-1 px-3.5 py-1.5 hover:bg-[#2A2E39] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onApplyTemplate?.(tpl);
                        setActivePopover(null);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left text-[#D1D4DC] cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                        style={{
                          backgroundColor:
                            tpl.config.positionStyle?.profitColor ?? tpl.config.color,
                        }}
                      />
                      <span className="truncate font-normal">{tpl.name}</span>
                    </button>
                    {!tpl.isSystemDefault && onDeleteTemplate && (
                      <button
                        type="button"
                        title={`Delete "${tpl.name}"`}
                        aria-label={`Delete template ${tpl.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteTemplate(tpl.id);
                        }}
                        className="opacity-0 group-hover/tplitem:opacity-100 p-1 rounded text-[#787B86] hover:text-[#F23645] transition-opacity cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* TRADINGVIEW-STYLE "SAVE DRAWING TEMPLATE" MODAL */}
      {saveTemplateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Save drawing template"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) {
              setSaveTemplateOpen(false);
            }
          }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 backdrop-blur-[1px] p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = saveTemplateName.trim();
              if (!trimmed) return;
              onSaveTemplate?.(trimmed, saveIncludeText);
              setSaveTemplateOpen(false);
              setSaveTemplateName('');
            }}
            className="w-full max-w-[420px] rounded-lg bg-[#1E222D] border border-[#2A2E39] shadow-2xl text-[#D1D4DC] overflow-visible"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-3 flex items-center justify-between">
              <h3 className="text-[18px] font-semibold tracking-tight text-white">
                Save drawing template
              </h3>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSaveTemplateOpen(false)}
                className="p-1 rounded text-[#787B86] hover:text-white hover:bg-[#2A2E39] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-2 space-y-3">
              <div className="space-y-1.5 relative">
                <label
                  htmlFor="kestrel-save-tpl-name"
                  className="block text-[12px] text-[#787B86]"
                >
                  New template name
                </label>
                <div className="relative flex items-center">
                  <input
                    id="kestrel-save-tpl-name"
                    type="text"
                    autoFocus
                    value={saveTemplateName}
                    onChange={(e) => setSaveTemplateName(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setSaveTemplateOpen(false);
                      }
                    }}
                    placeholder="e.g. BOS, CHOCH, SSL..."
                    className="w-full h-10 pl-3 pr-9 rounded-md bg-[#131722] text-[13px] text-white placeholder:text-[#5D606B] border border-[#2962FF] ring-2 ring-[#2962FF]/20 focus:outline-none"
                  />
                  {userToolTemplates.length > 0 && (
                    <button
                      type="button"
                      aria-label="Pick existing template name to overwrite"
                      onClick={() => setExistingNamesOpen((v) => !v)}
                      className="absolute right-2 p-1 rounded text-[#787B86] hover:text-white cursor-pointer"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {existingNamesOpen && userToolTemplates.length > 0 && (
                  <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-20 max-h-40 overflow-y-auto tv-scroll py-1 rounded-md bg-[#131722] border border-[#363C4E] shadow-xl">
                    {userToolTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          setSaveTemplateName(tpl.name);
                          setExistingNamesOpen(false);
                        }}
                        className="w-full px-3 py-1.5 text-left text-[13px] text-[#D1D4DC] hover:bg-[#2A2E39] cursor-pointer"
                      >
                        {tpl.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {caps.hasText && labelTextValue && (
                <label className="flex items-center gap-2 text-[12px] text-[#9CA3AF] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveIncludeText}
                    onChange={(e) => setSaveIncludeText(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-[#2962FF] cursor-pointer"
                  />
                  <span>
                    Save label text <strong className="text-[#D1D4DC]">"{labelTextValue}"</strong> with template
                  </span>
                </label>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 pt-4 pb-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSaveTemplateOpen(false)}
                className="h-9 px-4 rounded-md border border-[#434651] text-[13px] font-medium text-[#D1D4DC] hover:bg-[#2A2E39] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!saveTemplateName.trim()}
                className="h-9 px-5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] disabled:bg-[#2A2E39] disabled:text-[#5D606B] text-[13px] font-medium text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TRADINGVIEW-STYLE DRAWING SETTINGS DIALOG */}
      <DrawingSettingsModal
        open={settingsModalOpen}
        initialTab={settingsTab}
        drawing={drawing}
        instrument={instrument}
        onUpdate={onUpdate}
        onOpenTemplates={onOpenTemplates}
        onClose={() => setSettingsModalOpen(false)}
      />
    </>
  );
}
