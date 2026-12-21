import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_DRAWING_TOOLS } from '../../data/drawingToolsCatalog';
import { DrawingTool } from '../../types/market';
import {
  DrawableToolId,
  FAVORITES_BAR_POS_STORAGE_KEY,
} from '../../utils/drawingToolDocs';

export interface FavoriteDrawingToolbarProps {
  favoriteTools: DrawableToolId[];
  activeTool: DrawingTool;
  zoomMode?: boolean;
  onSelectTool: (tool: DrawableToolId) => void;
  /** Increment to briefly reveal the floating bar (e.g. after adding a favorite). */
  peekSeq?: number;
}

interface BarPosition {
  x: number;
  y: number;
}

const DEFAULT_POS: BarPosition = { x: 20, y: 64 };

function loadBarPosition(): BarPosition {
  if (typeof window === 'undefined') return DEFAULT_POS;
  try {
    const raw = window.localStorage.getItem(FAVORITES_BAR_POS_STORAGE_KEY);
    if (!raw) return DEFAULT_POS;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y)
    ) {
      return { x: Math.max(8, parsed.x), y: Math.max(8, parsed.y) };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_POS;
}

export function FavoriteDrawingToolbar({
  favoriteTools,
  activeTool,
  zoomMode = false,
  onSelectTool,
  peekSeq = 0,
}: FavoriteDrawingToolbarProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<BarPosition>(loadBarPosition);
  const [isDragging, setIsDragging] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isPeeking, setIsPeeking] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const peekTimerRef = useRef<number | null>(null);
  const lastPeekSeqRef = useRef<number>(peekSeq);

  const resolvedTools = useMemo(() => {
    const byId = new Map(ALL_DRAWING_TOOLS.map((t) => [t.id, t]));
    return favoriteTools
      .map((id) => byId.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [favoriteTools]);

  // Briefly reveal the bar when a user stars a tool or toggles the bar on
  useEffect(() => {
    if (peekSeq === lastPeekSeqRef.current) return;
    lastPeekSeqRef.current = peekSeq;
    setIsPeeking(true);
    if (peekTimerRef.current !== null) {
      window.clearTimeout(peekTimerRef.current);
    }
    peekTimerRef.current = window.setTimeout(() => {
      setIsPeeking(false);
      peekTimerRef.current = null;
    }, 2400);
  }, [peekSeq]);

  useEffect(() => {
    return () => {
      if (peekTimerRef.current !== null) {
        window.clearTimeout(peekTimerRef.current);
      }
    };
  }, []);

  // Clamp saved position inside parent chart container on resize or tool count change
  useEffect(() => {
    const clampToParent = () => {
      const el = wrapperRef.current;
      const parent = el?.parentElement;
      if (!el || !parent) return;
      const pRect = parent.getBoundingClientRect();
      const bRect = el.getBoundingClientRect();
      const maxX = Math.max(8, pRect.width - bRect.width - 84);
      const maxY = Math.max(8, pRect.height - bRect.height - 44);
      setPos((prev) => {
        const nx = Math.max(8, Math.min(maxX, prev.x));
        const ny = Math.max(8, Math.min(maxY, prev.y));
        if (nx === prev.x && ny === prev.y) return prev;
        return { x: nx, y: ny };
      });
    };
    clampToParent();
    window.addEventListener('resize', clampToParent);
    return () => window.removeEventListener('resize', clampToParent);
  }, [resolvedTools.length]);

  useEffect(() => {
    if (!isDragging) return;
    const handlePointerMove = (e: PointerEvent) => {
      const el = wrapperRef.current;
      const parent = el?.parentElement;
      if (!el || !parent) return;
      const pRect = parent.getBoundingClientRect();
      const bRect = el.getBoundingClientRect();
      const maxX = Math.max(8, pRect.width - bRect.width - 12);
      const maxY = Math.max(8, pRect.height - bRect.height - 36);
      const nx = Math.max(8, Math.min(maxX, e.clientX - pRect.left - dragOffsetRef.current.dx));
      const ny = Math.max(8, Math.min(maxY, e.clientY - pRect.top - dragOffsetRef.current.dy));
      setPos({ x: Math.round(nx), y: Math.round(ny) });
    };
    const handlePointerUp = () => {
      setIsDragging(false);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDragging]);

  useEffect(() => {
    if (isDragging) return;
    try {
      window.localStorage.setItem(FAVORITES_BAR_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      // ignore
    }
  }, [pos, isDragging]);

  if (resolvedTools.length === 0) return null;

  const isVisible = isHovered || isDragging || isFocused || isPeeking;

  return (
    <div
      ref={wrapperRef}
      style={{ left: pos.x, top: pos.y }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
        }
      }}
      className="hidden sm:block absolute z-20 p-2 -m-2 select-none"
    >
      <div
        role="toolbar"
        aria-label="Favorite drawing tools"
        className={`flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-[#131722]/95 border border-[#2A2E39] shadow-[0_8px_28px_rgba(0,0,0,0.48)] transition-opacity duration-200 ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* 6-dot Drag Handle (matching TradingView floating Favorites pill) */}
        <button
          type="button"
          aria-label="Drag favorite drawing tools toolbar"
          onPointerDown={(e) => {
            const el = wrapperRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            dragOffsetRef.current = {
              dx: e.clientX - rect.left,
              dy: e.clientY - rect.top,
            };
            setIsDragging(true);
            e.preventDefault();
          }}
          className={`w-5 h-8 flex items-center justify-center rounded-md text-[#64748B] hover:text-[#CBD5E1] transition-colors shrink-0 ${
            isDragging ? 'cursor-grabbing text-white' : 'cursor-grab'
          }`}
        >
          <svg
            width="10"
            height="14"
            viewBox="0 0 10 14"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="2.5" cy="2.5" r="1.2" />
            <circle cx="7.5" cy="2.5" r="1.2" />
            <circle cx="2.5" cy="7" r="1.2" />
            <circle cx="7.5" cy="7" r="1.2" />
            <circle cx="2.5" cy="11.5" r="1.2" />
            <circle cx="7.5" cy="11.5" r="1.2" />
          </svg>
        </button>

        {/* Favorite Tool Icon Buttons */}
        {resolvedTools.map((tool) => {
          const Icon = tool.icon;
          const isActive = activeTool === tool.id && !zoomMode;
          return (
            <button
              key={tool.id}
              type="button"
              aria-label={tool.name}
              aria-pressed={isActive}
              onClick={() => onSelectTool(tool.id)}
              className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2962FF] ${
                isActive
                  ? 'bg-[#2962FF]/22 text-[#4B83FF]'
                  : 'text-[#D1D4DC] hover:text-white hover:bg-white/10'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
