import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  Pencil,
  X,
} from 'lucide-react';
import { DEFAULT_FIB_LEVELS, getDrawingToolDef } from '../../data/drawingToolsCatalog';
import { getToolCapabilities } from '../../data/drawingTemplatesCatalog';
import {
  ChartDrawing,
  Instrument,
  LineStyle,
  TextAlign,
  TextVAlign,
  Timeframe,
} from '../../types/market';
import {
  ALL_TIMEFRAME_OPTIONS,
  computePositionMetrics,
  formatMetricNumber,
  validatePositionLevels,
} from '../../utils/positionMetrics';
import { Button, Input, Select } from '../ui/DesignSystem';

export type DrawingSettingsTab = 'style' | 'text' | 'coordinates' | 'visibility';

interface DrawingSettingsModalProps {
  open: boolean;
  initialTab?: DrawingSettingsTab;
  drawing: ChartDrawing;
  instrument: Instrument;
  onUpdate: (id: string, patch: Partial<ChartDrawing>) => void;
  onOpenTemplates: () => void;
  onClose: () => void;
}

const SWATCH_COLORS = [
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

const FONT_FAMILIES = [
  'Inter',
  'Plus Jakarta Sans',
  'IBM Plex Mono',
  'JetBrains Mono',
  'DM Sans',
  'Georgia',
];

const STROKE_WIDTHS = [1, 2, 3, 4] as const;

type ExtendMode = 'none' | 'left' | 'right' | 'both';

function getExtendMode(d: ChartDrawing): ExtendMode {
  if (d.extendLeft && d.extendRight) return 'both';
  if (d.extendLeft) return 'left';
  if (d.extendRight) return 'right';
  return 'none';
}

function LinePreviewSvg({
  width,
  style,
  color = 'currentColor',
}: {
  width: number;
  style: LineStyle;
  color?: string;
}) {
  const dash = style === 'dashed' ? '5 3' : style === 'dotted' ? '1.5 2.5' : undefined;
  return (
    <svg width="42" height="14" viewBox="0 0 42 14" fill="none" aria-hidden="true">
      <line
        x1="2"
        y1="7"
        x2="40"
        y2="7"
        stroke={color}
        strokeWidth={Math.max(1, Math.min(4, width))}
        strokeDasharray={dash}
        strokeLinecap="round"
      />
    </svg>
  );
}

function ColorOpacityPicker({
  color,
  opacity,
  maxOpacity = 1,
  onChangeColor,
  onChangeOpacity,
  ariaLabel,
}: {
  color: string;
  opacity?: number;
  maxOpacity?: number;
  onChangeColor: (next: string) => void;
  onChangeOpacity?: (next: number) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className="h-8 px-1.5 rounded border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-canvas)] flex items-center gap-1.5 cursor-pointer"
      >
        <span
          className="w-5 h-5 rounded-sm border border-white/25 block"
          style={{
            backgroundColor: color,
            opacity: opacity !== undefined ? Math.max(0.2, opacity) : 1,
          }}
        />
        <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+6px)] w-48 p-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 space-y-2">
          <div className="grid grid-cols-5 gap-1.5">
            {SWATCH_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onChangeColor(c)}
                className={`w-6 h-6 rounded-sm border cursor-pointer ${
                  color.toLowerCase() === c.toLowerCase()
                    ? 'border-white ring-1 ring-[#2962FF]'
                    : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
                aria-label={`Select color ${c}`}
              />
            ))}
          </div>
          <label className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] pt-1.5 border-t border-[var(--border-subtle)]">
            <span>Custom</span>
            <input
              type="color"
              value={color}
              onChange={(e) => onChangeColor(e.target.value)}
              className="w-6 h-5 bg-transparent cursor-pointer"
            />
          </label>
          {onChangeOpacity && opacity !== undefined && (
            <div className="pt-1.5 border-t border-[var(--border-subtle)]">
              <div className="flex justify-between text-[10px] text-[var(--text-muted)] mb-1">
                <span>Opacity</span>
                <span className="font-mono">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={maxOpacity}
                step={0.02}
                value={opacity}
                onChange={(e) => onChangeOpacity(Number(e.target.value))}
                className="w-full accent-[#2962FF] cursor-pointer"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StrokeStyleSelector({
  width,
  style,
  color,
  onChangeWidth,
  onChangeStyle,
  ariaLabel,
}: {
  width: number;
  style: LineStyle;
  color: string;
  onChangeWidth: (w: number) => void;
  onChangeStyle: (s: LineStyle) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className="h-8 px-2 rounded border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-canvas)] flex items-center gap-1.5 text-[var(--text-primary)] cursor-pointer"
      >
        <LinePreviewSvg width={width} style={style} color={color} />
        <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+6px)] w-44 p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 space-y-2">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Thickness
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STROKE_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => onChangeWidth(w)}
                  className={`h-7 rounded flex items-center justify-center text-[11px] font-mono cursor-pointer ${
                    Math.round(width) === w
                      ? 'bg-[#2962FF]/20 text-[#2962FF] border border-[#2962FF]/50'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {w}px
                </button>
              ))}
            </div>
          </div>
          <div className="pt-1.5 border-t border-[var(--border-subtle)]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Line style
            </div>
            <div className="space-y-1">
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
                    onChangeStyle(opt.id);
                    setOpen(false);
                  }}
                  className={`w-full px-2 py-1.5 rounded flex items-center justify-between text-xs cursor-pointer ${
                    style === opt.id
                      ? 'bg-[#2962FF]/15 text-[#2962FF] font-medium'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
                  }`}
                >
                  <LinePreviewSvg width={Math.max(1.5, width)} style={opt.id} />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DrawingSettingsModal({
  open,
  initialTab = 'style',
  drawing,
  instrument,
  onUpdate,
  onOpenTemplates,
  onClose,
}: DrawingSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<DrawingSettingsTab>(initialTab);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(drawing.name);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const templateRef = useRef<HTMLDivElement>(null);

  // Snapshot original drawing on open so Cancel/Esc cleanly reverts any live changes
  const snapshotRef = useRef<ChartDrawing | null>(null);

  const isPosition = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const isLong = drawing.tool === 'long_position';
  const posData = drawing.positionData;

  const [draftEntry, setDraftEntry] = useState('');
  const [draftTp, setDraftTp] = useState('');
  const [draftSl, setDraftSl] = useState('');
  const [draftSize, setDraftSize] = useState('');
  const [posValidationError, setPosValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      snapshotRef.current = {
        ...drawing,
        points: drawing.points.map((p) => ({ ...p })),
        fibLevels: drawing.fibLevels ? drawing.fibLevels.map((l) => ({ ...l })) : undefined,
        visibleIntervals: drawing.visibleIntervals ? [...drawing.visibleIntervals] : undefined,
        positionData: drawing.positionData ? { ...drawing.positionData } : undefined,
      };
      setActiveTab(initialTab);
      setRenaming(false);
      setDraftTitle(drawing.name);
      setTemplateMenuOpen(false);
    }
  }, [open, drawing.id, initialTab]);

  useEffect(() => {
    if (posData) {
      setDraftEntry(posData.entryPrice.toFixed(instrument.decimals));
      setDraftTp(posData.takeProfit.toFixed(instrument.decimals));
      setDraftSl(posData.stopLoss.toFixed(instrument.decimals));
      setDraftSize(String(posData.positionSize));
      const v = validatePositionLevels(
        isLong,
        posData.entryPrice,
        posData.takeProfit,
        posData.stopLoss
      );
      setPosValidationError(v.validationMessage);
    }
  }, [
    drawing.id,
    posData?.entryPrice,
    posData?.takeProfit,
    posData?.stopLoss,
    posData?.positionSize,
    isLong,
    instrument.decimals,
  ]);

  const handleCancel = () => {
    if (snapshotRef.current) {
      const snap = snapshotRef.current;
      onUpdate(drawing.id, {
        name: snap.name,
        groupName: snap.groupName,
        points: snap.points,
        color: snap.color,
        fillColor: snap.fillColor,
        fillOpacity: snap.fillOpacity,
        textColor: snap.textColor,
        lineWidth: snap.lineWidth,
        lineStyle: snap.lineStyle,
        opacity: snap.opacity,
        fontFamily: snap.fontFamily,
        fontSize: snap.fontSize,
        textAlign: snap.textAlign,
        textVAlign: snap.textVAlign,
        backgroundColor: snap.backgroundColor,
        borderColor: snap.borderColor,
        extendLeft: snap.extendLeft,
        extendRight: snap.extendRight,
        showBorder: snap.showBorder,
        showBackground: snap.showBackground,
        showMiddleLine: snap.showMiddleLine,
        middleLineColor: snap.middleLineColor,
        middleLineWidth: snap.middleLineWidth,
        middleLineStyle: snap.middleLineStyle,
        visibleIntervals: snap.visibleIntervals,
        text: snap.text,
        labelText: snap.labelText,
        showLabels: snap.showLabels,
        fibLevels: snap.fibLevels,
        tableRows: snap.tableRows,
        positionData: snap.positionData,
        tool: snap.tool,
      });
    }
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!templateMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (templateRef.current && !templateRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [templateMenuOpen]);

  if (!open) return null;

  const toolDef = getDrawingToolDef(drawing.tool);
  const caps = getToolCapabilities(drawing.tool, drawing.category);
  const fibLevels = drawing.fibLevels ?? DEFAULT_FIB_LEVELS;
  const positionMetrics =
    isPosition && posData ? computePositionMetrics(isLong, posData, instrument) : null;
  const supportsMiddleLine =
    drawing.tool === 'rectangle' || drawing.category === 'channels';
  const showTextTab = caps.hasText || caps.hasTable;

  const currentIntervals: Timeframe[] =
    drawing.visibleIntervals && drawing.visibleIntervals.length > 0
      ? drawing.visibleIntervals
      : ALL_TIMEFRAME_OPTIONS.map((o) => o.id);

  const toggleInterval = (tf: Timeframe) => {
    const exists = currentIntervals.includes(tf);
    let next = exists
      ? currentIntervals.filter((item) => item !== tf)
      : [...currentIntervals, tf];
    if (next.length === 0) next = [tf];
    onUpdate(drawing.id, {
      visibleIntervals: next.length === ALL_TIMEFRAME_OPTIONS.length ? undefined : next,
    });
  };

  const applyExtendMode = (mode: ExtendMode) => {
    onUpdate(drawing.id, {
      extendLeft: mode === 'left' || mode === 'both',
      extendRight: mode === 'right' || mode === 'both',
    });
  };

  const applyPositionFieldChange = (
    field: 'entry' | 'tp' | 'sl' | 'size',
    raw: string
  ) => {
    if (!posData) return;
    if (field === 'entry') setDraftEntry(raw);
    if (field === 'tp') setDraftTp(raw);
    if (field === 'sl') setDraftSl(raw);
    if (field === 'size') setDraftSize(raw);

    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setPosValidationError('Enter a valid positive number.');
      return;
    }

    if (field === 'size') {
      setPosValidationError(null);
      onUpdate(drawing.id, { positionData: { ...posData, positionSize: parsed } });
      return;
    }

    const nextEntry = field === 'entry' ? parsed : posData.entryPrice;
    const nextTp = field === 'tp' ? parsed : posData.takeProfit;
    const nextSl = field === 'sl' ? parsed : posData.stopLoss;
    const v = validatePositionLevels(isLong, nextEntry, nextTp, nextSl);
    setPosValidationError(v.validationMessage);
    if (!v.isValid) return;

    onUpdate(drawing.id, {
      positionData: {
        ...posData,
        entryPrice: nextEntry,
        takeProfit: nextTp,
        stopLoss: nextSl,
      },
      points: [
        { index: posData.startIndex, price: nextEntry },
        { index: posData.endIndex, price: nextTp },
      ],
    });
  };

  const handleSwitchPositionSide = (targetSide: 'long_position' | 'short_position') => {
    if (!posData || targetSide === drawing.tool) return;
    const rewardDist = Math.abs(posData.takeProfit - posData.entryPrice);
    const riskDist = Math.abs(posData.entryPrice - posData.stopLoss);
    const nextIsLong = targetSide === 'long_position';
    const nextTp = nextIsLong
      ? posData.entryPrice + rewardDist
      : Math.max(0.0001, posData.entryPrice - rewardDist);
    const nextSl = nextIsLong
      ? Math.max(0.0001, posData.entryPrice - riskDist)
      : posData.entryPrice + riskDist;

    onUpdate(drawing.id, {
      tool: targetSide,
      color: nextIsLong ? posData.profitColor : posData.lossColor,
      positionData: { ...posData, takeProfit: nextTp, stopLoss: nextSl },
      points: [
        { index: posData.startIndex, price: posData.entryPrice },
        { index: posData.endIndex, price: nextTp },
      ],
    });
  };

  const commitTitleRename = () => {
    const cleaned = draftTitle.trim();
    if (cleaned) {
      onUpdate(drawing.id, { name: cleaned });
    } else {
      setDraftTitle(drawing.name);
    }
    setRenaming(false);
  };

  const tabs: { id: DrawingSettingsTab; label: string }[] = [
    { id: 'style', label: 'Style' },
    ...(showTextTab ? [{ id: 'text' as const, label: 'Text' }] : []),
    { id: 'coordinates', label: 'Coordinates' },
    { id: 'visibility', label: 'Visibility' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${toolDef?.name ?? 'Drawing'} settings`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[1px] p-4"
    >
      <div className="w-full max-w-[460px] rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl flex flex-col overflow-hidden">
        {/* HEADER: Title + Inline Rename Pencil on left, X Close on right */}
        <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {renaming ? (
              <input
                type="text"
                autoFocus
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitleRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitTitleRename();
                  if (e.key === 'Escape') {
                    setDraftTitle(drawing.name);
                    setRenaming(false);
                  }
                }}
                aria-label="Rename drawing"
                className="px-2 py-0.5 text-base font-semibold bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[#2962FF] rounded focus:outline-none w-56"
              />
            ) : (
              <>
                <h2 className="text-[17px] font-semibold text-[var(--text-primary)] truncate">
                  {toolDef?.name ?? drawing.name}
                </h2>
                <button
                  type="button"
                  title={`Rename (${drawing.name})`}
                  aria-label="Rename object"
                  onClick={() => {
                    setDraftTitle(drawing.name);
                    setRenaming(true);
                  }}
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close settings"
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4 CLEAN TRADINGVIEW TABS WITH ACTIVE BOTTOM INDICATOR BAR */}
        <div className="px-5 border-b border-[var(--border-subtle)] flex items-center gap-5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
                {active && (
                  <span
                    className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#2962FF] rounded-t"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* TAB BODY */}
        <div className="px-5 py-4 max-h-[60vh] overflow-y-auto space-y-3.5">
          {/* TAB 1: STYLE (Clean TradingView 2-Column Row Layout) */}
          {activeTab === 'style' && (
            <div className="space-y-3.5">
              {/* Extend Dropdown */}
              {caps.hasExtend && (
                <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                  <span className="text-xs text-[var(--text-secondary)]">Extend</span>
                  <Select
                    aria-label="Extend mode"
                    value={getExtendMode(drawing)}
                    onChange={(e) => applyExtendMode(e.target.value as ExtendMode)}
                    className="w-full h-8 text-xs"
                  >
                    <option value="none">Don&apos;t extend</option>
                    <option value="left">Extend left</option>
                    <option value="right">Extend right</option>
                    <option value="both">Extend both</option>
                  </Select>
                </div>
              )}

              {/* Border / Line Row */}
              {caps.hasLineStyle && (
                <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={drawing.showBorder !== false}
                      onChange={(e) => onUpdate(drawing.id, { showBorder: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#2962FF] rounded cursor-pointer"
                    />
                    <span>{caps.hasFill ? 'Border' : 'Line'}</span>
                  </label>
                  <div
                    className={`flex items-center gap-2 ${
                      drawing.showBorder === false ? 'opacity-45 pointer-events-none' : ''
                    }`}
                  >
                    <ColorOpacityPicker
                      ariaLabel="Border color and opacity"
                      color={drawing.color}
                      opacity={drawing.opacity ?? 1}
                      onChangeColor={(c) => onUpdate(drawing.id, { color: c })}
                      onChangeOpacity={(op) => onUpdate(drawing.id, { opacity: op })}
                    />
                    <StrokeStyleSelector
                      ariaLabel="Border width and style"
                      width={drawing.lineWidth || 1.5}
                      style={drawing.lineStyle}
                      color={drawing.color}
                      onChangeWidth={(w) => onUpdate(drawing.id, { lineWidth: w })}
                      onChangeStyle={(s) => onUpdate(drawing.id, { lineStyle: s })}
                    />
                  </div>
                </div>
              )}

              {/* Middle Line Row (Rectangles & Channels) */}
              {supportsMiddleLine && (
                <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(drawing.showMiddleLine)}
                      onChange={(e) =>
                        onUpdate(drawing.id, {
                          showMiddleLine: e.target.checked,
                          middleLineColor: drawing.middleLineColor || drawing.color,
                          middleLineStyle: drawing.middleLineStyle || 'dashed',
                          middleLineWidth: drawing.middleLineWidth || 1,
                        })
                      }
                      className="w-3.5 h-3.5 accent-[#2962FF] rounded cursor-pointer"
                    />
                    <span>Middle line</span>
                  </label>
                  <div
                    className={`flex items-center gap-2 ${
                      !drawing.showMiddleLine ? 'opacity-45 pointer-events-none' : ''
                    }`}
                  >
                    <ColorOpacityPicker
                      ariaLabel="Middle line color"
                      color={drawing.middleLineColor || drawing.color}
                      onChangeColor={(c) => onUpdate(drawing.id, { middleLineColor: c })}
                    />
                    <StrokeStyleSelector
                      ariaLabel="Middle line width and style"
                      width={drawing.middleLineWidth || 1}
                      style={drawing.middleLineStyle || 'dashed'}
                      color={drawing.middleLineColor || drawing.color}
                      onChangeWidth={(w) => onUpdate(drawing.id, { middleLineWidth: w })}
                      onChangeStyle={(s) => onUpdate(drawing.id, { middleLineStyle: s })}
                    />
                  </div>
                </div>
              )}

              {/* Background Fill Row */}
              {caps.hasFill && (
                <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={drawing.showBackground !== false}
                      onChange={(e) => onUpdate(drawing.id, { showBackground: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#2962FF] rounded cursor-pointer"
                    />
                    <span>Background</span>
                  </label>
                  <div
                    className={`flex items-center gap-2 ${
                      drawing.showBackground === false ? 'opacity-45 pointer-events-none' : ''
                    }`}
                  >
                    <ColorOpacityPicker
                      ariaLabel="Background fill color and opacity"
                      color={drawing.fillColor || drawing.color}
                      opacity={drawing.fillOpacity ?? 0.16}
                      maxOpacity={0.8}
                      onChangeColor={(c) => onUpdate(drawing.id, { fillColor: c })}
                      onChangeOpacity={(op) => onUpdate(drawing.id, { fillOpacity: op })}
                    />
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      {Math.round((drawing.fillOpacity ?? 0.16) * 100)}%
                    </span>
                  </div>
                </div>
              )}

              {/* Position Zone Colors */}
              {isPosition && posData && (
                <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                    <span className="text-xs text-[var(--text-secondary)]">Profit zone</span>
                    <ColorOpacityPicker
                      ariaLabel="Profit zone color"
                      color={posData.profitColor}
                      onChangeColor={(c) =>
                        onUpdate(drawing.id, {
                          positionData: { ...posData, profitColor: c },
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                    <span className="text-xs text-[var(--text-secondary)]">Stop zone</span>
                    <ColorOpacityPicker
                      ariaLabel="Stop zone color"
                      color={posData.lossColor}
                      onChangeColor={(c) =>
                        onUpdate(drawing.id, {
                          positionData: { ...posData, lossColor: c },
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-[140px_1fr] items-center gap-3">
                    <span className="text-xs text-[var(--text-secondary)]">Entry line</span>
                    <ColorOpacityPicker
                      ariaLabel="Entry line color"
                      color={posData.entryColor}
                      onChangeColor={(c) =>
                        onUpdate(drawing.id, {
                          positionData: { ...posData, entryColor: c },
                        })
                      }
                    />
                  </div>

                  {/* TradingView-style Position Info & Label Controls */}
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2.5">
                    <label className="flex items-center gap-2.5 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={posData.showPriceLabels !== false}
                        onChange={(e) =>
                          onUpdate(drawing.id, {
                            positionData: { ...posData, showPriceLabels: e.target.checked },
                          })
                        }
                        className="w-3.5 h-3.5 rounded accent-[#2962FF] cursor-pointer"
                      />
                      <span>Price labels</span>
                    </label>

                    <div className="pt-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Info
                    </div>

                    <label className="flex items-center gap-2.5 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(posData.compactStats)}
                        onChange={(e) =>
                          onUpdate(drawing.id, {
                            positionData: { ...posData, compactStats: e.target.checked },
                          })
                        }
                        className="w-3.5 h-3.5 rounded accent-[#2962FF] cursor-pointer"
                      />
                      <span>Compact stats mode</span>
                    </label>

                    <label className="flex items-center gap-2.5 text-xs text-[var(--text-primary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(posData.alwaysShowStats)}
                        onChange={(e) =>
                          onUpdate(drawing.id, {
                            positionData: { ...posData, alwaysShowStats: e.target.checked },
                          })
                        }
                        className="w-3.5 h-3.5 rounded accent-[#2962FF] cursor-pointer"
                      />
                      <span>Always show stats</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Fibonacci Levels */}
              {caps.hasFibLevels && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Levels
                    </span>
                    <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drawing.showLabels ?? true}
                        onChange={() =>
                          onUpdate(drawing.id, { showLabels: !(drawing.showLabels ?? true) })
                        }
                        className="accent-[#2962FF]"
                      />
                      Prices
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {fibLevels.map((lvl, idx) => (
                      <div
                        key={lvl.ratio}
                        className="flex items-center justify-between px-2 py-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      >
                        <label className="flex items-center gap-2 text-xs font-mono text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={lvl.enabled}
                            onChange={() => {
                              const next = fibLevels.map((f, fIdx) =>
                                fIdx === idx ? { ...f, enabled: !f.enabled } : f
                              );
                              onUpdate(drawing.id, { fibLevels: next });
                            }}
                            className="accent-[#2962FF]"
                          />
                          <span>{(lvl.ratio * 100).toFixed(1)}%</span>
                        </label>
                        <input
                          type="color"
                          value={lvl.color}
                          onChange={(e) => {
                            const next = fibLevels.map((f, fIdx) =>
                              fIdx === idx ? { ...f, color: e.target.value } : f
                            );
                            onUpdate(drawing.id, { fibLevels: next });
                          }}
                          className="w-5 h-4 bg-transparent cursor-pointer"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: TEXT */}
          {activeTab === 'text' && showTextTab && (
            <div className="space-y-3.5">
              {caps.hasText && (
                <>
                  <div className="flex items-center gap-2">
                    <ColorOpacityPicker
                      ariaLabel="Text color"
                      color={drawing.textColor || drawing.color}
                      onChangeColor={(c) => onUpdate(drawing.id, { textColor: c })}
                    />
                    <Select
                      aria-label="Font size"
                      value={String(drawing.fontSize ?? 12)}
                      onChange={(e) =>
                        onUpdate(drawing.id, { fontSize: Number(e.target.value) })
                      }
                      className="w-20 h-8 text-xs font-mono"
                    >
                      {[10, 11, 12, 14, 16, 18, 20, 24, 28].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </Select>
                    <Select
                      aria-label="Font family"
                      value={drawing.fontFamily ?? 'Inter'}
                      onChange={(e) => onUpdate(drawing.id, { fontFamily: e.target.value })}
                      className="flex-1 h-8 text-xs"
                    >
                      {FONT_FAMILIES.map((ff) => (
                        <option key={ff} value={ff}>
                          {ff}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="kestrel-drawing-text-area"
                      className="block text-[12px] font-medium text-[var(--text-secondary)]"
                    >
                      Text
                    </label>
                    <textarea
                      id="kestrel-drawing-text-area"
                      rows={3}
                      value={drawing.labelText ?? drawing.text ?? ''}
                      onChange={(e) =>
                        onUpdate(drawing.id, {
                          text: e.target.value,
                          labelText: e.target.value,
                        })
                      }
                      placeholder="Add text (e.g. BOS, CHOCH, SSL)..."
                      className="w-full px-3 py-2.5 text-[13px] leading-relaxed bg-[#131722] text-[#F1F5F9] placeholder:text-[#787B86] border border-[#363C4E] rounded-md focus:outline-none focus:border-[#2962FF] focus:ring-2 focus:ring-[#2962FF]/20 resize-y"
                    />
                  </div>

                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <span className="text-xs text-[var(--text-secondary)]">Text alignment</span>
                    <div className="grid grid-cols-2 gap-2">
                      <Select
                        aria-label="Vertical text alignment"
                        value={drawing.textVAlign ?? 'top'}
                        onChange={(e) =>
                          onUpdate(drawing.id, { textVAlign: e.target.value as TextVAlign })
                        }
                        className="h-8 text-xs"
                      >
                        <option value="top">Top</option>
                        <option value="middle">Middle</option>
                        <option value="bottom">Bottom</option>
                      </Select>
                      <Select
                        aria-label="Horizontal text alignment"
                        value={drawing.textAlign ?? 'center'}
                        onChange={(e) =>
                          onUpdate(drawing.id, { textAlign: e.target.value as TextAlign })
                        }
                        className="h-8 text-xs"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </Select>
                    </div>
                  </div>
                </>
              )}

              {caps.hasTable && (
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Table Cells (CSV rows)
                  </label>
                  <textarea
                    rows={4}
                    value={(drawing.tableRows ?? [['Metric', 'Level'], ['Target', 'Active']])
                      .map((r) => r.join(', '))
                      .join('\n')}
                    onChange={(e) => {
                      const rows = e.target.value
                        .split('\n')
                        .map((line) => line.split(',').map((cell) => cell.trim()));
                      onUpdate(drawing.id, { tableRows: rows });
                    }}
                    className="w-full p-2 text-xs font-mono bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded focus:outline-none focus:border-[#2962FF]"
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: COORDINATES */}
          {activeTab === 'coordinates' && (
            <div className="space-y-3.5">
              {isPosition && posData && positionMetrics ? (
                <>
                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <span className="text-xs text-[var(--text-secondary)]">Position side</span>
                    <div className="grid grid-cols-2 gap-1 p-0.5 bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded">
                      <button
                        type="button"
                        onClick={() => handleSwitchPositionSide('long_position')}
                        className={`py-1 text-xs font-semibold rounded-sm cursor-pointer ${
                          isLong
                            ? 'bg-[#089981] text-white'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Long
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchPositionSide('short_position')}
                        className={`py-1 text-xs font-semibold rounded-sm cursor-pointer ${
                          !isLong
                            ? 'bg-[#F23645] text-white'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Short
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-[#2962FF] mb-1">
                        Entry price
                      </label>
                      <Input
                        type="number"
                        step={Math.pow(10, -instrument.decimals)}
                        value={draftEntry}
                        onChange={(e) => applyPositionFieldChange('entry', e.target.value)}
                        className="font-mono tabular-nums h-8"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Qty / Size
                      </label>
                      <Input
                        type="number"
                        step="any"
                        min="0.0001"
                        value={draftSize}
                        onChange={(e) => applyPositionFieldChange('size', e.target.value)}
                        className="font-mono tabular-nums h-8"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#089981] mb-1">
                        Profit level (TP)
                      </label>
                      <Input
                        type="number"
                        step={Math.pow(10, -instrument.decimals)}
                        value={draftTp}
                        onChange={(e) => applyPositionFieldChange('tp', e.target.value)}
                        className="font-mono tabular-nums h-8"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#F23645] mb-1">
                        Stop level (SL)
                      </label>
                      <Input
                        type="number"
                        step={Math.pow(10, -instrument.decimals)}
                        value={draftSl}
                        onChange={(e) => applyPositionFieldChange('sl', e.target.value)}
                        className="font-mono tabular-nums h-8"
                      />
                    </div>
                  </div>

                  {posValidationError && (
                    <div className="p-2 rounded bg-[#F23645]/12 border border-[#F23645]/35 text-xs text-[#F23645]">
                      {posValidationError}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs">
                    <div>
                      <span className="text-[10px] text-[var(--text-muted)] block">R/R Ratio</span>
                      <span className="font-mono font-bold text-[var(--text-primary)]">
                        1 : {positionMetrics.rrRatio.toFixed(2)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[var(--text-muted)] block">Reward</span>
                      <span className="font-mono font-semibold text-[#089981]">
                        +{positionMetrics.profitPct.toFixed(2)}% ({formatMetricNumber(positionMetrics.rewardPips)})
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[var(--text-muted)] block">Risk</span>
                      <span className="font-mono font-semibold text-[#F23645]">
                        -{positionMetrics.lossPct.toFixed(2)}% ({formatMetricNumber(positionMetrics.riskPips)})
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-2.5">
                  {drawing.points.slice(0, 6).map((pt, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-[120px_1fr_92px] items-center gap-2.5"
                    >
                      <span className="text-xs text-[var(--text-secondary)]">
                        #{idx + 1} (price, bar)
                      </span>
                      <Input
                        type="number"
                        aria-label={`Point ${idx + 1} price`}
                        step={Math.pow(10, -instrument.decimals)}
                        value={Number(pt.price.toFixed(instrument.decimals))}
                        onChange={(e) => {
                          const nextPrice = parseFloat(e.target.value);
                          if (!Number.isFinite(nextPrice)) return;
                          const nextPts = drawing.points.map((p, pIdx) =>
                            pIdx === idx ? { ...p, price: nextPrice } : p
                          );
                          onUpdate(drawing.id, { points: nextPts });
                        }}
                        className="font-mono tabular-nums h-8"
                      />
                      <Input
                        type="number"
                        aria-label={`Point ${idx + 1} bar`}
                        step={1}
                        min={0}
                        value={Math.round(pt.index)}
                        onChange={(e) => {
                          const nextIdx = parseInt(e.target.value, 10);
                          if (!Number.isFinite(nextIdx) || nextIdx < 0) return;
                          const nextPts = drawing.points.map((p, pIdx) =>
                            pIdx === idx ? { ...p, index: nextIdx } : p
                          );
                          onUpdate(drawing.id, { points: nextPts });
                        }}
                        className="font-mono tabular-nums h-8"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: VISIBILITY */}
          {activeTab === 'visibility' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--text-secondary)]">
                  Visible timeframes
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onUpdate(drawing.id, { visibleIntervals: undefined })}
                    className="text-[11px] font-medium text-[#2962FF] hover:underline cursor-pointer"
                  >
                    Enable all
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate(drawing.id, {
                        visibleIntervals: [
                          '1m',
                          '2m',
                          '3m',
                          '5m',
                          '10m',
                          '15m',
                          '30m',
                          '45m',
                          '1h',
                          '2h',
                          '3h',
                          '4h',
                        ],
                      })
                    }
                    className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Intraday only
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {ALL_TIMEFRAME_OPTIONS.map((opt) => {
                  const enabled = currentIntervals.includes(opt.id);
                  return (
                    <label
                      key={opt.id}
                      className="flex items-center justify-between px-3 py-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 text-xs text-[var(--text-primary)]">
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={() => toggleInterval(opt.id)}
                          className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                        />
                        <span>{opt.label}</span>
                      </span>
                      <span className="text-[11px] font-mono text-[var(--text-muted)]">
                        {opt.shortLabel}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* FOOTER: Template Dropdown on Left, Cancel & Ok on Right */}
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)]/40 flex items-center justify-between gap-2">
          <div className="relative" ref={templateRef}>
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              className="h-8 px-3 rounded border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
            >
              <span>Template</span>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            </button>
            {templateMenuOpen && (
              <div className="absolute left-0 bottom-[calc(100%+6px)] w-44 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setTemplateMenuOpen(false);
                    onClose();
                    onOpenTemplates();
                  }}
                  className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  Save As...
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTemplateMenuOpen(false);
                    onUpdate(drawing.id, {
                      extendLeft: false,
                      extendRight: false,
                      showBorder: true,
                      showBackground: true,
                      showMiddleLine: false,
                      lineWidth: 1.5,
                      lineStyle: 'solid',
                      opacity: 1,
                      fillOpacity: 0.16,
                    });
                  }}
                  className="w-full px-3 py-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] cursor-pointer"
                >
                  Apply Default
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={handleCancel}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={onClose}>
              Ok
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
