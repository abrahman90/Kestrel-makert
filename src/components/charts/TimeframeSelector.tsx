import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Star } from 'lucide-react';
import { Timeframe } from '../../types/market';
import { SUPPORTED_TIMEFRAMES, TIMEFRAME_GROUPS } from '../../utils/timeframes';

export interface TimeframeSelectorProps {
  value: Timeframe;
  favorites: Timeframe[];
  onChange: (tf: Timeframe) => void;
  onToggleFavorite: (tf: Timeframe) => void;
}

export function TimeframeSelector({
  value,
  favorites,
  onChange,
  onToggleFavorite,
}: TimeframeSelectorProps) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 92, left: 160 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const orderedFavorites = SUPPORTED_TIMEFRAMES.filter((tf) => favorites.includes(tf));

  const updateMenuPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 224;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.left));
    setMenuPos({ top: rect.bottom + 6, left });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onResize = () => updateMenuPosition();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  return (
    <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Chart timeframe">
      {/* Quick Favorite Buttons in Toolbar */}
      {orderedFavorites.map((tf) => {
        const isActive = value === tf;
        return (
          <button
            key={tf}
            type="button"
            onClick={() => onChange(tf)}
            aria-pressed={isActive}
            title={`Switch to ${tf} timeframe`}
            className={`h-8 px-2 text-xs font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
              isActive
                ? 'bg-[#2962FF]/15 text-[#2962FF] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
            }`}
          >
            {tf}
          </button>
        );
      })}

      {/* Current Timeframe / Grouped Dropdown Trigger */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Select timeframe (current: ${value})`}
        title="Select timeframe & manage favorites (or type digits + Enter on chart)"
        className={`h-8 px-2 flex items-center gap-1 text-xs font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
          open || !favorites.includes(value)
            ? 'bg-[#2962FF]/15 text-[#2962FF] font-semibold'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
        }`}
      >
        {!favorites.includes(value) && <span>{value}</span>}
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {/* Fixed-position Grouped Dropdown Menu (never clipped by toolbar overflow-x-auto) */}
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Timeframes"
          style={{ top: menuPos.top, left: menuPos.left }}
          className="fixed z-50 w-56 max-h-[70vh] overflow-y-auto rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl py-1 select-none"
        >
          {TIMEFRAME_GROUPS.map((group, gIdx) => (
            <div
              key={group.label}
              className={gIdx > 0 ? 'mt-1 pt-1 border-t border-[var(--border-subtle)]' : ''}
            >
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {group.label}
              </div>
              {group.items.map((item) => {
                const isActive = value === item.value;
                const isFav = favorites.includes(item.value);
                return (
                  <div
                    key={item.value}
                    className={`px-2 py-0.5 flex items-center justify-between gap-1 ${
                      isActive ? 'bg-[#2962FF]/12' : 'hover:bg-[var(--bg-panel)]'
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      onClick={() => {
                        onChange(item.value);
                        setOpen(false);
                      }}
                      className={`flex-1 px-1.5 py-1 flex items-center justify-between text-left text-xs rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                        isActive ? 'text-[#2962FF] font-semibold' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="w-7 font-mono text-[11px] opacity-85">{item.shortLabel}</span>
                        <span>{item.label}</span>
                      </span>
                      {isActive && <Check className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />}
                    </button>

                    <button
                      type="button"
                      aria-label={
                        isFav
                          ? `Remove ${item.value} from favorites`
                          : `Add ${item.value} to favorites`
                      }
                      aria-pressed={isFav}
                      title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(item.value);
                      }}
                      className={`p-1.5 rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                        isFav
                          ? 'text-[#F59E0B] hover:bg-[#F59E0B]/15'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#F59E0B]' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}

          <div className="mt-1 px-3 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px] text-[var(--text-muted)]">
            Tip: Type digits + Enter on chart (e.g. <span className="font-mono text-[var(--text-secondary)]">15</span>)
          </div>
        </div>
      )}
    </div>
  );
}
