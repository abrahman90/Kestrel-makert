import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { Button } from '../ui/DesignSystem';
import type { ChartVisualSettings } from './TradingChartCanvas';

export interface CandleColorPopoverProps {
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  visualSettings: ChartVisualSettings;
  onChange: (patch: Partial<ChartVisualSettings>) => void;
  onClose: () => void;
}

const QUICK_SWATCHES = [
  '#089981',
  '#26A69A',
  '#22C55E',
  '#2962FF',
  '#F23645',
  '#EF5350',
  '#F59E0B',
  '#AB47BC',
  '#000000',
  '#FFFFFF',
];

const DEFAULT_CANDLE_PATCH: Partial<ChartVisualSettings> = {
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
};

type ColorFieldKey = 'bodyUp' | 'bodyDown' | 'borderUp' | 'borderDown' | 'wickUp' | 'wickDown';

const POPOVER_WIDTH = 276;
const POPOVER_HEIGHT = 272;

export function CandleColorPopover({
  x,
  y,
  containerWidth,
  containerHeight,
  visualSettings,
  onChange,
  onClose,
}: CandleColorPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [activeField, setActiveField] = useState<ColorFieldKey | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const pad = 10;
  const preferredLeft = x + 12 + POPOVER_WIDTH <= containerWidth - pad ? x + 12 : x - POPOVER_WIDTH - 12;
  const left = Math.max(pad, Math.min(Math.max(pad, containerWidth - POPOVER_WIDTH - pad), preferredLeft));
  const top = Math.max(pad, Math.min(Math.max(pad, containerHeight - POPOVER_HEIGHT - pad), y - 24));

  const bodyVisible = visualSettings.bodyVisible ?? true;
  const borderVisible = visualSettings.borderVisible ?? true;
  const wickVisible = visualSettings.wickVisible ?? true;
  const colorByPrevClose = visualSettings.colorByPrevClose ?? false;

  const colors: Record<ColorFieldKey, string> = {
    bodyUp: visualSettings.bodyUp || '#089981',
    bodyDown: visualSettings.bodyDown || '#F23645',
    borderUp: visualSettings.borderUp || '#089981',
    borderDown: visualSettings.borderDown || '#F23645',
    wickUp: visualSettings.wickUp || '#089981',
    wickDown: visualSettings.wickDown || '#F23645',
  };

  const rows: Array<{
    label: string;
    visKey: 'bodyVisible' | 'borderVisible' | 'wickVisible';
    visible: boolean;
    upKey: ColorFieldKey;
    downKey: ColorFieldKey;
  }> = [
    { label: 'Body', visKey: 'bodyVisible', visible: bodyVisible, upKey: 'bodyUp', downKey: 'bodyDown' },
    { label: 'Border', visKey: 'borderVisible', visible: borderVisible, upKey: 'borderUp', downKey: 'borderDown' },
    { label: 'Wick', visKey: 'wickVisible', visible: wickVisible, upKey: 'wickUp', downKey: 'wickDown' },
  ];

  const renderColorControl = (field: ColorFieldKey, ariaLabel: string) => {
    const val = colors[field];
    const isActive = activeField === field;
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveField(isActive ? null : field)}
          title={`${ariaLabel} swatches (${val})`}
          aria-label={ariaLabel}
          className={`w-6 h-6 rounded border transition-all cursor-pointer shrink-0 ${
            isActive
              ? 'border-[#2962FF] ring-2 ring-[#2962FF]/40'
              : 'border-[var(--border-strong)] hover:border-[#2962FF]'
          }`}
          style={{ backgroundColor: val }}
        />
        <input
          type="color"
          value={val.startsWith('#') && val.length === 7 ? val : '#089981'}
          onChange={(e) => onChange({ [field]: e.target.value })}
          aria-label={`${ariaLabel} custom color`}
          title={`Pick custom ${ariaLabel.toLowerCase()}`}
          className="w-5 h-6 p-0 bg-transparent border-0 cursor-pointer shrink-0"
        />
      </div>
    );
  };

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Candle colors"
      style={{ left, top, width: POPOVER_WIDTH }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute z-40 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl text-[var(--text-primary)] select-none"
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)]">
        <span className="text-xs font-semibold tracking-tight">Candle Colors</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close candle colors"
          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3 space-y-2.5">
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2 text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-medium">
          <span>Element</span>
          <span className="w-12 text-center">Up</span>
          <span className="w-12 text-center">Down</span>
        </div>

        {rows.map((row) => (
          <div
            key={row.label}
            className="grid grid-cols-[1fr_auto_auto] items-center gap-2 text-xs"
          >
            <label className="flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={row.visible}
                onChange={(e) => onChange({ [row.visKey]: e.target.checked })}
                className="accent-[#2962FF] rounded cursor-pointer"
              />
              <span>{row.label}</span>
            </label>
            {renderColorControl(row.upKey, `${row.label} up color`)}
            {renderColorControl(row.downKey, `${row.label} down color`)}
          </div>
        ))}

        {activeField && (
          <div className="pt-1.5 border-t border-[var(--border-subtle)]">
            <div className="text-[10px] text-[var(--text-muted)] mb-1.5">
              Quick swatches
            </div>
            <div className="grid grid-cols-10 gap-1">
              {QUICK_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onChange({ [activeField]: hex })}
                  title={hex}
                  aria-label={`Set color ${hex}`}
                  className={`w-5 h-5 rounded-sm border cursor-pointer transition-transform hover:scale-110 ${
                    colors[activeField].toLowerCase() === hex.toLowerCase()
                      ? 'border-[#2962FF] ring-1 ring-[#2962FF]'
                      : 'border-[var(--border-subtle)]'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={colorByPrevClose}
            onChange={(e) => onChange({ colorByPrevClose: e.target.checked })}
            className="accent-[#2962FF] rounded cursor-pointer"
          />
          <span>Color bars based on previous close</span>
        </label>

        <div className="flex items-center justify-between pt-1.5 border-t border-[var(--border-subtle)]">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onChange(DEFAULT_CANDLE_PATCH)}
          >
            <RotateCcw className="w-3 h-3" />
            Reset to default
          </Button>
          <Button type="button" variant="primary" size="xs" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
