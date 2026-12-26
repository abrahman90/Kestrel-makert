import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Star } from 'lucide-react';
import { Timeframe } from '../../types/market';
import {
  parseQuickTimeframeInput,
  SUPPORTED_TIMEFRAMES,
  TIMEFRAME_GROUPS,
} from '../../utils/timeframes';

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
  const [searchQuery, setSearchQuery] = useState('');
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 92, left: 160 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const orderedFavorites = SUPPORTED_TIMEFRAMES.filter((tf) => favorites.includes(tf));

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return TIMEFRAME_GROUPS;
    const directMatch = parseQuickTimeframeInput(searchQuery);
    return TIMEFRAME_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.value === directMatch ||
          item.shortLabel.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          group.label.toLowerCase().includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [searchQuery]);

  const updateMenuPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 316;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.left));
    setMenuPos({ top: rect.bottom + 6, left });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open]);

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      return;
    }
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);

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
      window.clearTimeout(focusTimer);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const parsed = parseQuickTimeframeInput(searchQuery);
      if (parsed) {
        onChange(parsed);
        setOpen(false);
        return;
      }
      const firstMatch = filteredGroups[0]?.items[0];
      if (firstMatch) {
        onChange(firstMatch.value);
        setOpen(false);
      }
    }
  };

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

      {/* Current Timeframe / Chart Interval Dropdown Trigger */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Select timeframe (current: ${value})`}
        title="Chart interval & favorites (or type digits + Enter on chart)"
        className={`h-8 px-2 flex items-center gap-1 text-xs font-mono font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
          open || !favorites.includes(value)
            ? 'bg-[#2962FF]/15 text-[#2962FF] font-semibold'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)]'
        }`}
      >
        {!favorites.includes(value) && <span>{value}</span>}
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {/* TradingView-style Chart Interval Popover */}
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Chart interval"
          style={{ top: menuPos.top, left: menuPos.left }}
          className="fixed z-50 w-[316px] max-h-[78vh] overflow-y-auto rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl p-3.5 select-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Chart interval
            </span>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {SUPPORTED_TIMEFRAMES.length} intervals
            </span>
          </div>

          {/* Search / Quick Jump Input */}
          <div className="relative mb-3">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search or jump: 5m, 2h, 1D, 3M"
              aria-label="Search chart interval"
              className="w-full h-8 pl-8 pr-2.5 text-xs rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2962FF]"
            />
          </div>

          {/* 4-column Interval Sections */}
          {filteredGroups.length === 0 ? (
            <div className="py-5 text-center text-xs text-[var(--text-muted)]">
              No matching interval for &ldquo;{searchQuery}&rdquo;
            </div>
          ) : (
            <div className="space-y-3">
              {filteredGroups.map((group) => (
                <div key={group.label}>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {group.label}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {group.items.map((item) => {
                      const isActive = value === item.value;
                      const isFav = favorites.includes(item.value);
                      return (
                        <div key={item.value} className="relative group/tf">
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={isActive}
                            title={item.label}
                            onClick={() => {
                              onChange(item.value);
                              setOpen(false);
                            }}
                            className={`w-full h-8 rounded-md text-xs font-mono font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                              isActive
                                ? 'bg-[var(--text-primary)] text-[var(--bg-canvas)] border-[var(--text-primary)] font-semibold'
                                : 'bg-[var(--bg-panel)]/70 text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-panel)]'
                            }`}
                          >
                            {item.shortLabel}
                          </button>

                          <button
                            type="button"
                            aria-label={
                              isFav
                                ? `Remove ${item.value} from favorites`
                                : `Add ${item.value} to favorites`
                            }
                            aria-pressed={isFav}
                            title={isFav ? 'Remove from favorites' : 'Pin to toolbar'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(item.value);
                            }}
                            className={`absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full flex items-center justify-center transition-opacity cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                              isFav
                                ? 'opacity-100 bg-[var(--bg-surface)] text-[#F59E0B] shadow-sm border border-[var(--border-subtle)]'
                                : 'opacity-0 group-hover/tf:opacity-100 focus-visible:opacity-100 bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[#F59E0B] border border-[var(--border-subtle)]'
                            }`}
                          >
                            <Star className={`w-2.5 h-2.5 ${isFav ? 'fill-[#F59E0B]' : ''}`} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 pt-2 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] flex items-center justify-between">
            <span>Click ★ to pin to toolbar</span>
            <span className="font-mono text-[var(--text-secondary)]">Type + Enter</span>
          </div>
        </div>
      )}
    </div>
  );
}
