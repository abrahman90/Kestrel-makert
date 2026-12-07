import React from 'react';
import {
  ChevronsLeft,
  ChevronsRight,
  Pause,
  Play,
  Rewind,
  X,
} from 'lucide-react';

export const REPLAY_SPEED_OPTIONS = [10, 5, 3, 1, 0.5, 0.3, 0.1] as const;

export interface ReplayControlsProps {
  index: number;
  totalBars: number;
  playing: boolean;
  speed: number;
  onStepBack: () => void;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onSpeedChange: (speed: number) => void;
  onExit: () => void;
}

export function ReplayControls({
  index,
  totalBars,
  playing,
  speed,
  onStepBack,
  onTogglePlay,
  onStepForward,
  onSpeedChange,
  onExit,
}: ReplayControlsProps) {
  const maxIndex = Math.max(1, totalBars - 1);
  const atStart = index <= 1;
  const atEnd = index >= maxIndex;

  return (
    <div
      role="toolbar"
      aria-label="Bar replay controls"
      className="absolute bottom-8 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)]/96 backdrop-blur-sm border border-[var(--border-strong)] shadow-2xl select-none"
    >
      <span
        className="inline-flex items-center gap-1 px-1.5 text-[11px] font-semibold text-[#2962FF] whitespace-nowrap"
        title="Bar replay active"
      >
        <Rewind className="w-3.5 h-3.5" />
        <span className="hidden md:inline">Replay</span>
      </span>

      <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />

      <button
        type="button"
        onClick={onStepBack}
        disabled={atStart}
        title="Step back (Left Arrow)"
        aria-label="Step back"
        className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-primary)] hover:bg-[var(--bg-panel)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        <ChevronsLeft className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={onTogglePlay}
        disabled={atEnd && !playing}
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
        aria-label={playing ? 'Pause replay' : 'Play replay'}
        className={`h-7 px-2.5 flex items-center justify-center gap-1 rounded text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
          playing
            ? 'bg-[#2962FF] text-white hover:bg-[#1E53E5]'
            : 'bg-[#2962FF]/15 text-[#2962FF] hover:bg-[#2962FF]/25'
        }`}
      >
        {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">{playing ? 'Pause' : 'Play'}</span>
      </button>

      <button
        type="button"
        onClick={onStepForward}
        disabled={atEnd}
        title="Step forward (Right Arrow)"
        aria-label="Step forward"
        className="h-7 w-7 flex items-center justify-center rounded text-[var(--text-primary)] hover:bg-[var(--bg-panel)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
      >
        <ChevronsRight className="w-4 h-4" />
      </button>

      <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />

      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
        <span className="sr-only">Replay speed</span>
        <select
          aria-label="Replay speed"
          title="Playback speed (bars per second)"
          value={String(speed)}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
          className="h-7 px-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[#2962FF] cursor-pointer"
        >
          {REPLAY_SPEED_OPTIONS.map((opt) => (
            <option key={opt} value={String(opt)}>
              {opt}x
            </option>
          ))}
        </select>
      </label>

      <span className="hidden sm:inline-block px-1.5 text-[10.5px] font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
        {index + 1} / {totalBars}
      </span>

      <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />

      <button
        type="button"
        onClick={onExit}
        title="Exit bar replay (Esc)"
        aria-label="Exit bar replay"
        className="h-7 px-2 flex items-center gap-1 rounded text-xs font-medium text-[var(--text-secondary)] hover:text-[#F23645] hover:bg-[#F23645]/10 transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
        <span>Exit</span>
      </button>
    </div>
  );
}
