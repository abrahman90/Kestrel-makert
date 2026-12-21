import React, { useId } from 'react';
import { Instrument, MarketCategory } from '../../types/market';

const BINANCE_SYMBOLS = new Set(['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'AVAX/USD']);

/**
 * Returns the human-readable feed / venue label (e.g. FX Spot, BINANCE, NASDAQ, COMEX).
 */
export function getInstrumentServerName(instrument: Pick<Instrument, 'symbol' | 'exchange' | 'category'>): string {
  const ex = (instrument.exchange || '').trim();
  if (instrument.category === 'Forex' && (!ex || ex.toLowerCase() === 'oanda')) {
    return 'FX Spot';
  }
  if (instrument.category === 'Crypto' && BINANCE_SYMBOLS.has(instrument.symbol.toUpperCase())) {
    if (!ex || ex.toLowerCase().includes('coinbase') || ex.toLowerCase().includes('kraken') || ex.toLowerCase().includes('bitstamp')) {
      return 'BINANCE';
    }
  }
  return ex || 'MARKET';
}

function CurrencyFlagCircle({
  code,
  cx,
  cy,
  r,
  clipId,
}: {
  code: string;
  cx: number;
  cy: number;
  r: number;
  clipId: string;
}) {
  const x = cx - r;
  const y = cy - r;
  const d = r * 2;

  const renderFlagGraphic = () => {
    switch (code) {
      case 'USD':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#B22234" />
            <rect x={x} y={y + d * 0.16} width={d} height={d * 0.14} fill="#FFFFFF" />
            <rect x={x} y={y + d * 0.44} width={d} height={d * 0.14} fill="#FFFFFF" />
            <rect x={x} y={y + d * 0.72} width={d} height={d * 0.14} fill="#FFFFFF" />
            <rect x={x} y={y} width={d * 0.52} height={d * 0.55} fill="#3C3B6E" />
            <circle cx={x + d * 0.17} cy={y + d * 0.18} r={r * 0.08} fill="#FFFFFF" />
            <circle cx={x + d * 0.35} cy={y + d * 0.18} r={r * 0.08} fill="#FFFFFF" />
            <circle cx={x + d * 0.26} cy={y + d * 0.34} r={r * 0.08} fill="#FFFFFF" />
          </>
        );
      case 'EUR':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#003399" />
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
              const rad = (deg * Math.PI) / 180;
              return (
                <circle
                  key={deg}
                  cx={cx + Math.cos(rad) * (r * 0.55)}
                  cy={cy + Math.sin(rad) * (r * 0.55)}
                  r={r * 0.11}
                  fill="#FFCC00"
                />
              );
            })}
          </>
        );
      case 'GBP':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#012169" />
            <line x1={x} y1={y} x2={x + d} y2={y + d} stroke="#FFFFFF" strokeWidth={r * 0.36} />
            <line x1={x + d} y1={y} x2={x} y2={y + d} stroke="#FFFFFF" strokeWidth={r * 0.36} />
            <line x1={x} y1={y} x2={x + d} y2={y + d} stroke="#C8102E" strokeWidth={r * 0.16} />
            <line x1={x + d} y1={y} x2={x} y2={y + d} stroke="#C8102E" strokeWidth={r * 0.16} />
            <rect x={cx - r * 0.26} y={y} width={r * 0.52} height={d} fill="#FFFFFF" />
            <rect x={x} y={cy - r * 0.26} width={d} height={r * 0.52} fill="#FFFFFF" />
            <rect x={cx - r * 0.15} y={y} width={r * 0.3} height={d} fill="#C8102E" />
            <rect x={x} y={cy - r * 0.15} width={d} height={r * 0.3} fill="#C8102E" />
          </>
        );
      case 'JPY':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#FFFFFF" />
            <circle cx={cx} cy={cy} r={r * 0.48} fill="#BC002D" />
          </>
        );
      case 'CHF':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#D52B1E" />
            <rect x={cx - r * 0.18} y={cy - r * 0.52} width={r * 0.36} height={r * 1.04} fill="#FFFFFF" />
            <rect x={cx - r * 0.52} y={cy - r * 0.18} width={r * 1.04} height={r * 0.36} fill="#FFFFFF" />
          </>
        );
      case 'AUD':
      case 'NZD':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#00247D" />
            <rect x={x} y={y} width={d * 0.52} height={d * 0.5} fill="#012169" />
            <rect x={x + d * 0.21} y={y} width={d * 0.1} height={d * 0.5} fill="#FFFFFF" />
            <rect x={x} y={y + d * 0.2} width={d * 0.52} height={d * 0.1} fill="#FFFFFF" />
            <rect x={x + d * 0.23} y={y} width={d * 0.06} height={d * 0.5} fill="#C8102E" />
            <rect x={x} y={y + d * 0.22} width={d * 0.52} height={d * 0.06} fill="#C8102E" />
            <circle cx={cx + r * 0.42} cy={cy - r * 0.1} r={r * 0.12} fill={code === 'NZD' ? '#EF3340' : '#FFFFFF'} />
            <circle cx={cx + r * 0.26} cy={cy + r * 0.42} r={r * 0.12} fill={code === 'NZD' ? '#EF3340' : '#FFFFFF'} />
          </>
        );
      case 'CAD':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#FFFFFF" />
            <rect x={x} y={y} width={d * 0.28} height={d} fill="#D80621" />
            <rect x={x + d * 0.72} y={y} width={d * 0.28} height={d} fill="#D80621" />
            <polygon
              points={`${cx},${cy - r * 0.45} ${cx + r * 0.28},${cy + r * 0.05} ${cx},${cy + r * 0.35} ${cx - r * 0.28},${cy + r * 0.05}`}
              fill="#D80621"
            />
          </>
        );
      case 'ZAR':
        return (
          <>
            <rect x={x} y={y} width={d} height={d * 0.5} fill="#DE3831" />
            <rect x={x} y={cy} width={d} height={d * 0.5} fill="#002395" />
            <polygon points={`${x},${y} ${cx + r * 0.1},${cy} ${x},${y + d}`} fill="#007A4D" />
            <rect x={cx - r * 0.1} y={cy - r * 0.18} width={r * 1.1} height={r * 0.36} fill="#007A4D" />
            <polygon points={`${x},${y + d * 0.22} ${cx - r * 0.22},${cy} ${x},${y + d * 0.78}`} fill="#111111" />
          </>
        );
      case 'DE':
        return (
          <>
            <rect x={x} y={y} width={d} height={d / 3} fill="#111111" />
            <rect x={x} y={y + d / 3} width={d} height={d / 3} fill="#DD0000" />
            <rect x={x} y={y + (2 * d) / 3} width={d} height={d / 3} fill="#FFCE00" />
          </>
        );
      case 'CNY':
      case 'CNH':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#DE2910" />
            <circle cx={x + d * 0.28} cy={y + d * 0.32} r={r * 0.22} fill="#FFDE00" />
            <circle cx={x + d * 0.52} cy={y + d * 0.18} r={r * 0.08} fill="#FFDE00" />
            <circle cx={x + d * 0.58} cy={y + d * 0.30} r={r * 0.08} fill="#FFDE00" />
            <circle cx={x + d * 0.56} cy={y + d * 0.44} r={r * 0.08} fill="#FFDE00" />
            <circle cx={x + d * 0.46} cy={y + d * 0.52} r={r * 0.08} fill="#FFDE00" />
          </>
        );
      case 'MXN':
        return (
          <>
            <rect x={x} y={y} width={d / 3} height={d} fill="#006847" />
            <rect x={x + d / 3} y={y} width={d / 3} height={d} fill="#FFFFFF" />
            <rect x={x + (2 * d) / 3} y={y} width={d / 3} height={d} fill="#CE1126" />
            <circle cx={cx} cy={cy} r={r * 0.16} fill="#8C6239" />
          </>
        );
      case 'TRY':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#E30A17" />
            <circle cx={cx - r * 0.12} cy={cy} r={r * 0.36} fill="#FFFFFF" />
            <circle cx={cx - r * 0.02} cy={cy} r={r * 0.28} fill="#E30A17" />
            <circle cx={cx + r * 0.32} cy={cy} r={r * 0.11} fill="#FFFFFF" />
          </>
        );
      case 'SEK':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#006AA7" />
            <rect x={x + d * 0.28} y={y} width={d * 0.18} height={d} fill="#FECC02" />
            <rect x={x} y={cy - r * 0.18} width={d} height={r * 0.36} fill="#FECC02" />
          </>
        );
      case 'NOK':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#BA0C2F" />
            <rect x={x + d * 0.24} y={y} width={d * 0.24} height={d} fill="#FFFFFF" />
            <rect x={x} y={cy - r * 0.24} width={d} height={r * 0.48} fill="#FFFFFF" />
            <rect x={x + d * 0.3} y={y} width={d * 0.12} height={d} fill="#00205B" />
            <rect x={x} y={cy - r * 0.12} width={d} height={r * 0.24} fill="#00205B" />
          </>
        );
      case 'XAU':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#D99B00" />
            <circle cx={cx} cy={cy} r={r * 0.72} fill="#F5C542" />
            <text
              x={cx}
              y={cy + r * 0.05}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#5C3D00"
              fontSize={r * 0.85}
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
            >
              Au
            </text>
          </>
        );
      case 'XAG':
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#8C96A5" />
            <circle cx={cx} cy={cy} r={r * 0.72} fill="#CBD5E1" />
            <text
              x={cx}
              y={cy + r * 0.05}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#1E293B"
              fontSize={r * 0.85}
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
            >
              Ag
            </text>
          </>
        );
      default:
        return (
          <>
            <rect x={x} y={y} width={d} height={d} fill="#2962FF" />
            <text
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#FFFFFF"
              fontSize={r * 0.78}
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
            >
              {code.slice(0, 2)}
            </text>
          </>
        );
    }
  };

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>{renderFlagGraphic()}</g>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />
    </g>
  );
}

function DualCirclePairLogo({
  baseCode,
  quoteCode,
  size,
}: {
  baseCode: string;
  quoteCode: string;
  size: number;
}) {
  const uid = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      className="shrink-0"
      aria-hidden="true"
    >
      {/* Quote currency circle (top-right, behind) */}
      <CurrencyFlagCircle code={quoteCode} cx={17.5} cy={10.5} r={8.5} clipId={`${uid}-q`} />
      {/* Dark ring separator */}
      <circle cx={10.5} cy={17.5} r={9.6} fill="var(--bg-canvas, #131722)" />
      {/* Base currency circle (bottom-left, front) */}
      <CurrencyFlagCircle code={baseCode} cx={10.5} cy={17.5} r={8.5} clipId={`${uid}-b`} />
    </svg>
  );
}

const SINGLE_BADGE_STYLES: Record<
  string,
  { bg: string; fg: string; label: string; kind?: 'btc' | 'eth' | 'sol' | 'msft' | 'oil' | 'gas' | 'flag_us' | 'flag_de' | 'flag_uk' }
> = {
  'BTC/USD': { bg: '#F7931A', fg: '#FFFFFF', label: '₿', kind: 'btc' },
  'ETH/USD': { bg: '#627EEA', fg: '#FFFFFF', label: 'Ξ', kind: 'eth' },
  'SOL/USD': { bg: '#14F195', fg: '#0B1220', label: 'S', kind: 'sol' },
  'XRP/USD': { bg: '#1E293B', fg: '#FFFFFF', label: '✕' },
  'AVAX/USD': { bg: '#E84142', fg: '#FFFFFF', label: 'A' },
  NVDA: { bg: '#76B900', fg: '#FFFFFF', label: 'N' },
  AAPL: { bg: '#272A34', fg: '#F8FAFC', label: 'A' },
  MSFT: { bg: '#1E222D', fg: '#FFFFFF', label: 'M', kind: 'msft' },
  TSLA: { bg: '#E31937', fg: '#FFFFFF', label: 'T' },
  AMZN: { bg: '#FF9900', fg: '#111827', label: 'a' },
  META: { bg: '#0668E1', fg: '#FFFFFF', label: '∞' },
  SPX: { bg: '#C8102E', fg: '#FFFFFF', label: '500', kind: 'flag_us' },
  NDX: { bg: '#0090DA', fg: '#FFFFFF', label: '100', kind: 'flag_us' },
  DJI: { bg: '#1D4ED8', fg: '#FFFFFF', label: '30', kind: 'flag_us' },
  DAX: { bg: '#111827', fg: '#FFFFFF', label: '40', kind: 'flag_de' },
  FTSE: { bg: '#012169', fg: '#FFFFFF', label: 'UK', kind: 'flag_uk' },
  WTI: { bg: '#1F2937', fg: '#F59E0B', label: 'OIL', kind: 'oil' },
  BRENT: { bg: '#0F172A', fg: '#38BDF8', label: 'OIL', kind: 'oil' },
  NGAS: { bg: '#0EA5E9', fg: '#FFFFFF', label: 'NG', kind: 'gas' },
};

const CURRENCY_FLAG_ALIASES: Record<string, string> = {
  EUR: 'EUR',
  EU: 'EUR',
  EURO: 'EUR',
  EMU: 'EUR',
  GBP: 'GBP',
  UK: 'GBP',
  GB: 'GBP',
  USD: 'USD',
  US: 'USD',
  USA: 'USD',
  JPY: 'JPY',
  JP: 'JPY',
  CHF: 'CHF',
  CH: 'CHF',
  CAD: 'CAD',
  CA: 'CAD',
  AUD: 'AUD',
  AU: 'AUD',
  NZD: 'NZD',
  NZ: 'NZD',
  ZAR: 'ZAR',
  ZA: 'ZAR',
  CNY: 'CNY',
  CNH: 'CNY',
  CN: 'CNY',
  MXN: 'MXN',
  TRY: 'TRY',
  SEK: 'SEK',
  NOK: 'NOK',
  DE: 'DE',
  XAU: 'XAU',
  XAG: 'XAG',
};

/**
 * Renders a circular flag/currency emblem for a single currency or country code
 * (e.g. EUR, GBP, USD, JPY, CHF, CAD, AUD, NZD, ZAR, CNY).
 */
export function CurrencyFlagLogo({
  code,
  size = 20,
  className = '',
}: {
  code: string;
  size?: number;
  className?: string;
}) {
  const uid = useId();
  const normalized = CURRENCY_FLAG_ALIASES[(code || '').trim().toUpperCase()] || (code || '').trim().toUpperCase();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <CurrencyFlagCircle code={normalized} cx={14} cy={14} r={12.5} clipId={`${uid}-ccy`} />
    </svg>
  );
}

export function InstrumentLogo({
  symbol,
  category,
  size = 22,
}: {
  symbol: string;
  category?: MarketCategory;
  size?: number;
}) {
  const uid = useId();
  const sym = (symbol || '').trim().toUpperCase();

  // Dual-flag logo for Forex pairs (EUR/USD, GBP/JPY, etc.) and Spot Metals (XAU/USD, XAG/USD)
  if (sym.includes('/')) {
    const [base, quote] = sym.split('/');
    if (
      category === 'Forex' ||
      base === 'XAU' ||
      base === 'XAG' ||
      ['EUR', 'GBP', 'USD', 'JPY', 'AUD', 'CHF', 'CAD', 'NZD', 'ZAR'].includes(base)
    ) {
      return <DualCirclePairLogo baseCode={base} quoteCode={quote} size={size} />;
    }
  }

  const preset = SINGLE_BADGE_STYLES[sym];
  if (preset) {
    if (preset.kind === 'flag_us' || preset.kind === 'flag_de' || preset.kind === 'flag_uk') {
      const flagCode = preset.kind === 'flag_us' ? 'USD' : preset.kind === 'flag_de' ? 'DE' : 'GBP';
      return (
        <svg width={size} height={size} viewBox="0 0 28 28" className="shrink-0" aria-hidden="true">
          <CurrencyFlagCircle code={flagCode} cx={14} cy={14} r={12.5} clipId={`${uid}-idx`} />
        </svg>
      );
    }

    return (
      <svg width={size} height={size} viewBox="0 0 28 28" className="shrink-0" aria-hidden="true">
        {preset.kind === 'sol' ? (
          <>
            <defs>
              <linearGradient id={`${uid}-sol`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#9945FF" />
                <stop offset="100%" stopColor="#14F195" />
              </linearGradient>
            </defs>
            <circle cx={14} cy={14} r={13} fill="#111827" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
            <path d="M8.5 10.5H19.5L18 12.4H7L8.5 10.5Z" fill={`url(#${uid}-sol)`} />
            <path d="M7 13.8H18L19.5 15.7H8.5L7 13.8Z" fill={`url(#${uid}-sol)`} />
            <path d="M8.5 17.1H19.5L18 19H7L8.5 17.1Z" fill={`url(#${uid}-sol)`} />
          </>
        ) : preset.kind === 'msft' ? (
          <>
            <circle cx={14} cy={14} r={13} fill="#1E222D" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
            <rect x={8} y={8} width={5.2} height={5.2} fill="#F25022" />
            <rect x={14.8} y={8} width={5.2} height={5.2} fill="#7FBA00" />
            <rect x={8} y={14.8} width={5.2} height={5.2} fill="#00A4EF" />
            <rect x={14.8} y={14.8} width={5.2} height={5.2} fill="#FFB900" />
          </>
        ) : preset.kind === 'eth' ? (
          <>
            <circle cx={14} cy={14} r={13} fill="#627EEA" />
            <polygon points="14,6 19,14.2 14,17.2 9,14.2" fill="#FFFFFF" fillOpacity="0.92" />
            <polygon points="14,18.4 19,15.5 14,22 9,15.5" fill="#FFFFFF" fillOpacity="0.72" />
          </>
        ) : preset.kind === 'oil' ? (
          <>
            <circle cx={14} cy={14} r={13} fill={preset.bg} stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
            <path d="M14 6.5C14 6.5 9 12.6 9 16.3C9 19.1 11.2 21.3 14 21.3C16.8 21.3 19 19.1 19 16.3C19 12.6 14 6.5 14 6.5Z" fill={preset.fg} />
          </>
        ) : preset.kind === 'gas' ? (
          <>
            <circle cx={14} cy={14} r={13} fill="#0284C7" />
            <path d="M14.3 6.5C16.8 10 18.5 12.4 18.5 15.8C18.5 18.7 16.5 21 14 21C11.5 21 9.5 18.7 9.5 15.8C9.5 13.7 10.6 12 11.8 10.4C11.9 12.2 12.8 13 13.6 13C13.3 11.1 13.5 8.6 14.3 6.5Z" fill="#FFFFFF" />
          </>
        ) : (
          <>
            <circle cx={14} cy={14} r={13} fill={preset.bg} />
            <text
              x={14}
              y={14.5}
              textAnchor="middle"
              dominantBaseline="central"
              fill={preset.fg}
              fontSize={preset.label.length > 1 ? 11 : 14}
              fontWeight="700"
              fontFamily="system-ui, sans-serif"
            >
              {preset.label}
            </text>
          </>
        )}
      </svg>
    );
  }

  // Fallback circular monogram
  const short = sym.replace(/[^A-Z0-9]/g, '').slice(0, 2) || '?';
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" className="shrink-0" aria-hidden="true">
      <circle cx={14} cy={14} r={13} fill="#2962FF" />
      <text
        x={14}
        y={14.5}
        textAnchor="middle"
        dominantBaseline="central"
        fill="#FFFFFF"
        fontSize={11}
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
      >
        {short}
      </text>
    </svg>
  );
}
