import React, { useEffect, useRef } from 'react';
import { BellPlus, Copy, Minus, RotateCcw } from 'lucide-react';
import { computeContextMenuPosition } from '../../utils/alertHelpers';

export interface ChartContextMenuProps {
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  symbol: string;
  formattedPrice: string;
  readOnly?: boolean;
  onAddAlert: () => void;
  onDrawHorizontalLine: () => void;
  onCopyPrice: () => void;
  onResetView: () => void;
  onClose: () => void;
}

export function ChartContextMenu({
  x,
  y,
  containerWidth,
  containerHeight,
  symbol,
  formattedPrice,
  readOnly = false,
  onAddAlert,
  onDrawHorizontalLine,
  onCopyPrice,
  onResetView,
  onClose,
}: ChartContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const pos = computeContextMenuPosition(x, y, containerWidth, containerHeight, 280, 200);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Chart actions at ${formattedPrice}`}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="absolute z-40 w-[280px] rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl py-1 select-none"
    >
      <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[10.5px]">
        <span className="font-mono font-semibold text-[var(--text-primary)]">{symbol}</span>
        <span className="font-mono tabular-nums text-[var(--text-secondary)]">{formattedPrice}</span>
      </div>

      {!readOnly && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAddAlert();
              onClose();
            }}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <BellPlus className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />
              <span className="truncate">
                Add alert on {symbol} at {formattedPrice}
              </span>
            </span>
            <kbd className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">Alt+A</kbd>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDrawHorizontalLine();
              onClose();
            }}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Minus className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
              <span className="truncate">Draw horizontal line at {formattedPrice}</span>
            </span>
            <kbd className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">Alt+H</kbd>
          </button>
        </>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyPrice();
          onClose();
        }}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
          <span>Copy price {formattedPrice}</span>
        </span>
      </button>

      <div className="my-1 h-px bg-[var(--border-subtle)]" role="separator" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onResetView();
          onClose();
        }}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-panel)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-[var(--bg-panel)]"
      >
        <span className="flex items-center gap-2 min-w-0">
          <RotateCcw className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
          <span>Reset chart view</span>
        </span>
      </button>
    </div>
  );
}
