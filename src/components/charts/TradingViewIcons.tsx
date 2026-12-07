import React from 'react';

interface IconProps {
  className?: string;
}

const baseProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function TvCrosshairIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M12 3v5.5M12 15.5V21M3 12h5.5M15.5 12H21" strokeDasharray="2.5 2" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function TvTrendlineIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="6.4" y1="17.6" x2="17.6" y2="6.4" />
      <circle cx="5" cy="19" r="2" />
      <circle cx="19" cy="5" r="2" />
    </svg>
  );
}

export function TvRayIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="6.4" y1="17.6" x2="10.6" y2="13.4" />
      <line x1="13.4" y1="10.6" x2="20.5" y2="3.5" />
      <circle cx="5" cy="19" r="2" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

export function TvExtendedLineIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="3" y1="21" x2="7.1" y2="16.9" />
      <line x1="9.9" y1="14.1" x2="14.1" y2="9.9" />
      <line x1="16.9" y1="7.1" x2="21" y2="3" />
      <circle cx="8.5" cy="15.5" r="2" />
      <circle cx="15.5" cy="8.5" r="2" />
    </svg>
  );
}

export function TvHorizontalLineIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="3" y1="12" x2="10" y2="12" />
      <line x1="14" y1="12" x2="21" y2="12" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

export function TvHorizontalRayIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="7" y1="12" x2="21" y2="12" />
      <circle cx="5" cy="12" r="2" />
    </svg>
  );
}

export function TvVerticalLineIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="12" y1="3" x2="12" y2="10" />
      <line x1="12" y1="14" x2="12" y2="21" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

export function TvCrossLineIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="3" y1="12" x2="10" y2="12" />
      <line x1="14" y1="12" x2="21" y2="12" />
      <line x1="12" y1="3" x2="12" y2="10" />
      <line x1="12" y1="14" x2="12" y2="21" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  );
}

export function TvParallelChannelIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="6.4" y1="13.6" x2="16.6" y2="4.4" />
      <line x1="7.4" y1="19.6" x2="17.6" y2="10.4" />
      <line x1="5" y1="17.5" x2="19" y2="6.5" strokeDasharray="2 2.5" strokeOpacity="0.6" />
      <circle cx="5" cy="15" r="1.8" />
      <circle cx="18" cy="3.5" r="1.8" />
      <circle cx="19" cy="9.5" r="1.8" />
    </svg>
  );
}

export function TvFibRetracementIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="3" y1="5" x2="21" y2="5" />
      <line x1="3" y1="9.5" x2="21" y2="9.5" strokeOpacity="0.7" />
      <line x1="3" y1="14.5" x2="21" y2="14.5" strokeOpacity="0.7" />
      <line x1="3" y1="19" x2="21" y2="19" />
      <circle cx="6.5" cy="19" r="1.8" fill="var(--bg-surface, #131722)" />
      <circle cx="17.5" cy="5" r="1.8" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvFibExtensionIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <polyline points="4,18 10,8 14,13" strokeDasharray="2 2" />
      <line x1="12" y1="5" x2="21" y2="5" />
      <line x1="12" y1="10" x2="21" y2="10" />
      <line x1="12" y1="15" x2="21" y2="15" />
      <circle cx="4" cy="18" r="1.6" />
      <circle cx="10" cy="8" r="1.6" />
      <circle cx="14" cy="13" r="1.6" />
    </svg>
  );
}

export function TvPitchforkIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="5" y1="19" x2="20" y2="4" />
      <line x1="9" y1="8" x2="16" y2="15" />
      <line x1="9" y1="8" x2="17" y2="3" />
      <line x1="16" y1="15" x2="21" y2="10" />
      <circle cx="5" cy="19" r="1.7" />
      <circle cx="9" cy="8" r="1.7" />
      <circle cx="16" cy="15" r="1.7" />
    </svg>
  );
}

export function TvGannBoxIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4" y="4" width="16" height="16" rx="0.5" />
      <line x1="4" y1="20" x2="20" y2="4" />
      <line x1="4" y1="4" x2="20" y2="20" strokeOpacity="0.6" />
      <line x1="12" y1="4" x2="12" y2="20" strokeOpacity="0.55" />
      <line x1="4" y1="12" x2="20" y2="12" strokeOpacity="0.55" />
    </svg>
  );
}

export function TvRectangleIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4.5" y="6.5" width="15" height="11" rx="0.5" />
      <circle cx="4.5" cy="6.5" r="1.8" fill="var(--bg-surface, #131722)" />
      <circle cx="19.5" cy="17.5" r="1.8" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvRotatedRectangleIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <polygon points="4.5,14 14,5 19.5,10 10,19" />
      <circle cx="4.5" cy="14" r="1.7" fill="var(--bg-surface, #131722)" />
      <circle cx="14" cy="5" r="1.7" fill="var(--bg-surface, #131722)" />
      <circle cx="19.5" cy="10" r="1.7" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvCircleIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="17.3" cy="6.7" r="1.6" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvTriangleIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <polygon points="12,5 20,18.5 4,18.5" />
      <circle cx="12" cy="5" r="1.7" fill="var(--bg-surface, #131722)" />
      <circle cx="20" cy="18.5" r="1.7" fill="var(--bg-surface, #131722)" />
      <circle cx="4" cy="18.5" r="1.7" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvBrushIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M18.5 4.5a2.1 2.1 0 0 1 1 3.5l-7.2 7.2-3.5-3.5 7.2-7.2a2.1 2.1 0 0 1 2.5 0Z" />
      <path d="M8.8 11.7c-2.2.4-3.3 2-3.5 4.1-.2 1.4-1.3 2.4-2.3 2.7 1.9 1.2 4.9 1.3 6.7-.3 1.4-1.2 1.8-2.9 1.6-4.5" />
    </svg>
  );
}

export function TvLongPositionIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4" y="4.5" width="16" height="8.5" fill="currentColor" fillOpacity="0.16" />
      <rect x="4" y="13" width="16" height="6.5" fill="currentColor" fillOpacity="0.06" />
      <line x1="3" y1="13" x2="21" y2="13" strokeWidth="1.7" />
      <line x1="5" y1="13" x2="18.5" y2="5.5" strokeDasharray="2 2" />
      <circle cx="4" cy="13" r="1.6" fill="var(--bg-surface, #131722)" />
      <circle cx="20" cy="4.5" r="1.6" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvShortPositionIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4" y="4.5" width="16" height="6.5" fill="currentColor" fillOpacity="0.06" />
      <rect x="4" y="11" width="16" height="8.5" fill="currentColor" fillOpacity="0.16" />
      <line x1="3" y1="11" x2="21" y2="11" strokeWidth="1.7" />
      <line x1="5" y1="11" x2="18.5" y2="18.5" strokeDasharray="2 2" />
      <circle cx="4" cy="11" r="1.6" fill="var(--bg-surface, #131722)" />
      <circle cx="20" cy="19.5" r="1.6" fill="var(--bg-surface, #131722)" />
    </svg>
  );
}

export function TvPriceRangeIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="4" y1="5" x2="20" y2="5" />
      <line x1="4" y1="19" x2="20" y2="19" />
      <line x1="12" y1="18.5" x2="12" y2="6" />
      <polyline points="8.5,9.5 12,6 15.5,9.5" />
    </svg>
  );
}

export function TvDateRangeIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <line x1="5" y1="4" x2="5" y2="20" />
      <line x1="19" y1="4" x2="19" y2="20" />
      <line x1="5.5" y1="12" x2="18" y2="12" />
      <polyline points="14.5,8.5 18,12 14.5,15.5" />
    </svg>
  );
}

export function TvDatePriceRangeIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4" y="4" width="16" height="16" strokeDasharray="2.5 2.5" strokeOpacity="0.55" />
      <line x1="12" y1="18" x2="12" y2="6.5" />
      <polyline points="9.5,9 12,6.5 14.5,9" />
      <line x1="6" y1="12" x2="17.5" y2="12" />
      <polyline points="15,9.5 17.5,12 15,14.5" />
    </svg>
  );
}

export function TvMeasureIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M16.2 3.8 20.2 7.8 7.8 20.2 3.8 16.2 16.2 3.8Z" />
      <line x1="13" y1="7" x2="15" y2="9" />
      <line x1="10" y1="10" x2="12" y2="12" />
      <line x1="7" y1="13" x2="9" y2="15" />
    </svg>
  );
}

export function TvTextIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M5 6.5V5h14v1.5" />
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="9" y1="19" x2="15" y2="19" />
    </svg>
  );
}

export function TvMagnetIcon({ className }: IconProps) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M6 5v7a6 6 0 0 0 12 0V5" />
      <line x1="4.5" y1="5" x2="7.5" y2="5" />
      <line x1="16.5" y1="5" x2="19.5" y2="5" />
      <line x1="6" y1="8.5" x2="8.5" y2="8.5" />
      <line x1="15.5" y1="8.5" x2="18" y2="8.5" />
    </svg>
  );
}
