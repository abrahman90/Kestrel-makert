import React from 'react';

export interface KestrelLoaderProps {
  /**
   * - `fullscreen`: pure black full-viewport loader (app boot, login, route transitions)
   * - `overlay`: dimmed container overlay with a smaller orbiting loader (chart candle loads)
   * - `inline`: self-contained dark block loader for empty/loading panels
   */
  variant?: 'fullscreen' | 'overlay' | 'inline';
  /** Ring/core scale; defaults to `md` (64px ring / 34px core / 14px dot) for fullscreen and `sm` for overlay. */
  size?: 'md' | 'sm';
  /** Screen-reader status message announced via aria-live="polite". */
  label?: string;
  /** Optional placement for overlay variant (e.g. left edge during lazy history fetch). */
  position?: 'center' | 'left';
  className?: string;
}

const DIMENSIONS = {
  md: {
    ring: 64,
    core: 34,
    dot: 14,
  },
  sm: {
    ring: 48,
    core: 24,
    dot: 10,
  },
} as const;

export function KestrelLoader({
  variant = 'fullscreen',
  size,
  label = 'Loading...',
  position = 'center',
  className = '',
}: KestrelLoaderProps) {
  const effectiveSize = size ?? (variant === 'overlay' ? 'sm' : 'md');
  const dims = DIMENSIONS[effectiveSize];

  const graphic = (
    <div
      className="relative flex items-center justify-center shrink-0"
      style={{ width: dims.ring, height: dims.ring }}
      aria-hidden="true"
    >
      {/* Thin low-opacity outer orbit ring */}
      <div
        className="absolute inset-0 rounded-full border border-white/20"
        style={{ width: dims.ring, height: dims.ring }}
      />

      {/* Solid white centre circle with subtle pulse */}
      <div
        className="kestrel-loader-core rounded-full bg-white shadow-[0_0_24px_rgba(255,255,255,0.12)]"
        style={{ width: dims.core, height: dims.core }}
      />

      {/* Rotating track holding the orbiting white dot directly on the ring */}
      <div className="kestrel-loader-orbit absolute inset-0">
        <div
          className="absolute left-1/2 top-0 rounded-full bg-white"
          style={{
            width: dims.dot,
            height: dims.dot,
            transform: 'translate(-50%, -50%)',
          }}
        />
      </div>
    </div>
  );

  if (variant === 'fullscreen') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className={`fixed inset-0 z-50 flex items-center justify-center bg-black ${className}`}
      >
        {graphic}
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (variant === 'overlay') {
    if (position === 'left') {
      return (
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className={`pointer-events-none absolute inset-y-0 left-0 z-20 flex items-center pl-4 ${className}`}
        >
          <div className="p-3 rounded-lg bg-black/75 backdrop-blur-[2px] border border-white/10 shadow-xl">
            {graphic}
          </div>
          <span className="sr-only">{label}</span>
        </div>
      );
    }

    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className={`absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-[1px] ${className}`}
      >
        {graphic}
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`w-full min-h-[240px] flex items-center justify-center bg-black rounded-md ${className}`}
    >
      {graphic}
      <span className="sr-only">{label}</span>
    </div>
  );
}
