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
}

interface BarPosition {
  x: number;
  y: number;
}

function getDefaultPos(): BarPosition {
  if (typeof window !== 'undefined' && window.innerWidth < 640) {
    return { x: Math.max(12, Math.round(window.innerWidth * 0.42)), y: 68 };
  }
  return { x: 20, y: 64 };
}

function loadBarPosition(): BarPosition {
  if (typeof window === 'undefined') return getDefaultPos();
  try {
    const raw = window.localStorage.getItem(FAVORITES_BAR_POS_STORAGE_KEY);
    if (!raw) return getDefaultPos();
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
  return getDefaultPos();
}

export function FavoriteDrawingToolbar({
  favoriteTools,
  activeTool,
  zoomMode = false,
  onSelectTool,
}: FavoriteDrawingToolbarProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<BarPosition>(loadBarPosition);
  const [isDragging, setIsDragging] = useState(false);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const resolvedTools = useMemo(() => {
    const byId = new Map(ALL_DRAWING_TOOLS.map((t) => [t.id, t]));
    return favoriteTools
      .map((id) => byId.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [favoriteTools]);

  // Clamp saved position inside parent chart container on resize or tool count change
  useEffect(() => {
    const clampToParent = () => {
      const el = wrapperRef.current;
      const parent = el?.parentElement;
      if (!el || !parent) return;
      const pRect = parent.getBoundingClientRect();
      const bRect = el.getBoundingClientRect();
      const rightPad = pRect.width < 520 ? 64 : 84;
      const bottomPad = pRect.width < 520 ? 36 : 44;
      const maxX = Math.max(8, pRect.width - bRect.width - rightPad);
      const maxY = Math.max(8, pRect.height - bRect.height - bottomPad);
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
      const maxX = Math.max(8, pRect.width - bRect.width - 10);
      const maxY = Math.max(8, pRect.height - bRect.height - 28);
      const nx = Math.max(8, Math.min(maxX, e.clientX - pRect.left - dragOffsetRef.current.dx));
      const ny = Math.max(8, Math.min(maxY, e.clientY - pRect.top - dragOffsetRef.current.dy));
      setPos({ x: Math.round(nx), y: Math.round(ny) });
    };
    const handlePointerUp = () => {
      setIsDragging(false);
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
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

  return (
    <div
      ref={wrapperRef}
      style={{ left: pos.x, top: pos.y }}
      className="block absolute z-20 select-none max-w-[calc(100%-76px)]"
    >
      <div
        role="toolbar"
        aria-label="Favorite drawing tools"
        className="flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-[#131722]/95 border border-[#2A2E39] shadow-[0_8px_24px_rgba(0,0,0,0.48)] overflow-x-auto no-scrollbar"
      >
        {/* 6-dot Drag Handle (mouse + touch draggable) */}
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
            e.stopPropagation();
          }}
          className={`w-5 h-8 flex items-center justify-center rounded-md text-[#64748B] hover:text-[#CBD5E1] transition-colors shrink-0 touch-none ${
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
