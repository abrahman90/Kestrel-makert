export interface NavLinkItem {
  label: string;
  to: string;
  description: string;
}

export interface MarketCardSeed {
  symbol: string;
  name: string;
  category: 'Forex' | 'Crypto' | 'Commodity' | 'Index';
  price: number;
  changePct: number;
  decimals: number;
  step: number;
  sparkline: number[];
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface FooterColumn {
  heading: string;
  links: Array<{ label: string; to: string }>;
}

export const SITE_BRAND = {
  name: 'Kestrel',
  tagline: 'Precision multi-asset charting, replay, alerts, and journaling.',
  copyright: `© ${new Date().getFullYear()} Kestrel Markets. All rights reserved.`,
};

export const MENU_LINKS: NavLinkItem[] = [
  { label: 'Journal', to: '/journal', description: 'Log setups, screenshots, and execution stats.' },
  { label: 'Calendar', to: '/calendar', description: 'Track high-impact macro releases and sessions.' },
  { label: 'Affiliate', to: '/affiliate', description: 'Partner with Kestrel and share recurring revenue.' },
  { label: 'Blog', to: '/blog', description: 'Research notes, release logs, and engineering deep dives.' },
  { label: 'Contact', to: '/contact', description: 'Reach support, partnerships, or enterprise sales.' },
];

export const HERO_CONTENT = {
  eyebrow: 'Institutional-grade charting in your browser',
  headline: 'Read every tick with zero noise.',
  subheadline:
    'Canvas-accelerated candlesticks, 5,000-bar history, bar replay, server-side alerts, and trade journaling unified in one calm workspace.',
  primaryCta: 'Launch Chart',
  secondaryCta: 'Sign up free',
  metrics: [
    { label: 'Historical bars on Free', value: 5000, suffix: '+', prefix: '' },
    { label: 'Frame budget', value: 60, suffix: ' fps', prefix: '' },
    { label: 'Global instruments', value: 90, suffix: '+', prefix: '' },
    { label: 'Timeframes', value: 9, suffix: '', prefix: '' },
  ],
};

export const MARKETS_CONTENT = {
  eyebrow: 'Multi-asset coverage',
  heading: 'Forex, crypto, metals, and indices on one canvas.',
  subheading:
    'Switch between 1D, 4H, 1H, 30m, 15m, and 5m without redraw flicker or stale candle spikes.',
  disclaimer: 'Sample preview prices shown below are illustrative only; launch the chart for live market feeds.',
  cards: [
    {
      symbol: 'EUR/USD',
      name: 'Euro / US Dollar',
      category: 'Forex',
      price: 1.07451,
      changePct: 0.24,
      decimals: 5,
      step: 0.00004,
      sparkline: [1.0721, 1.0726, 1.0723, 1.0732, 1.0738, 1.0735, 1.0742, 1.07451],
    },
    {
      symbol: 'GBP/JPY',
      name: 'British Pound / Yen',
      category: 'Forex',
      price: 194.285,
      changePct: -0.38,
      decimals: 3,
      step: 0.015,
      sparkline: [195.12, 194.95, 194.88, 195.01, 194.64, 194.45, 194.39, 194.285],
    },
    {
      symbol: 'XAU/USD',
      name: 'Gold Spot / US Dollar',
      category: 'Commodity',
      price: 2685.4,
      changePct: 0.62,
      decimals: 2,
      step: 0.35,
      sparkline: [2669.2, 2672.0, 2671.5, 2676.8, 2680.1, 2679.4, 2683.6, 2685.4],
    },
    {
      symbol: 'BTC/USD',
      name: 'Bitcoin / US Dollar',
      category: 'Crypto',
      price: 95420.5,
      changePct: 1.84,
      decimals: 2,
      step: 14.5,
      sparkline: [93600, 94120, 93890, 94450, 94810, 95110, 95020, 95420.5],
    },
    {
      symbol: 'SPX',
      name: 'S&P 500 Index',
      category: 'Index',
      price: 6048.25,
      changePct: 0.41,
      decimals: 2,
      step: 0.75,
      sparkline: [6021.0, 6024.5, 6029.8, 6027.2, 6035.0, 6041.2, 6044.8, 6048.25],
    },
    {
      symbol: 'USD/ZAR',
      name: 'US Dollar / South African Rand',
      category: 'Forex',
      price: 18.1425,
      changePct: -0.19,
      decimals: 5,
      step: 0.0012,
      sparkline: [18.185, 18.179, 18.192, 18.168, 18.161, 18.155, 18.149, 18.1425],
    },
  ] satisfies MarketCardSeed[],
};

export const REPLAY_CONTENT = {
  eyebrow: 'Bar Replay',
  heading: 'Practice any session candle by candle.',
  description:
    'Rewind up to 5,000 historical bars, step forward at 1× to 10× speed, mark structure, and test your risk-to-reward without risking live capital.',
  bullets: [
    'Pick any historical anchor bar directly on the canvas',
    'Drawings, risk/reward tools, and indicators stay synced as bars print',
    'Zero lookahead leakage on hidden future price action',
  ],
  stats: [
    { label: 'Replay speed range', value: '1× – 10×' },
    { label: 'History depth', value: '5,000 bars' },
    { label: 'Supported timeframes', value: '1m to 1M' },
  ],
};

export const JOURNAL_SECTION_CONTENT = {
  eyebrow: 'Execution Journal',
  heading: 'Turn every setup into measurable edge.',
  description:
    'Link saved chart layouts, entry/stop/target coordinates, and session tags directly to your trade log so reviews take seconds instead of hours.',
  entries: [
    { pair: 'EUR/USD', tf: '15m', setup: 'London Sweep + BOS', rr: '+2.8R', outcome: 'Win' as const },
    { pair: 'XAU/USD', tf: '1H', setup: 'NY Open Retest', rr: '+1.9R', outcome: 'Win' as const },
    { pair: 'GBP/JPY', tf: '5m', setup: 'Asia Range Break', rr: '-1.0R', outcome: 'Loss' as const },
    { pair: 'BTC/USD', tf: '4H', setup: 'EMA20 Continuation', rr: '+3.4R', outcome: 'Win' as const },
  ],
};

export const INDICATORS_CONTENT = {
  eyebrow: 'Indicators & Scripts',
  heading: 'Incremental math that stays smooth at 5,000 bars.',
  description:
    'Heavy series calculations offload to a Web Worker while live ticks update only the forming bar in O(1) time. Compose custom overlays with clean TypeScript-inspired syntax.',
  codeTitle: 'session-vwap-breakout.ks',
  codeLines: [
    'indicator("Session Breakout", overlay = true)',
    'const fastEma = ema(close, 20)',
    'const slowEma = ema(close, 50)',
    'const bullShift = crossOver(fastEma, slowEma)',
    'const bearShift = crossUnder(fastEma, slowEma)',
    'plot(fastEma, { color: "#F0B90B", width: 1.5 })',
    'plot(slowEma, { color: "#2962FF", width: 1.5 })',
    'alertIf(bullShift, "EMA 20/50 bullish cross")',
  ],
};

export const ALERTS_CONTENT = {
  eyebrow: 'Server-side Alerts',
  heading: 'Never miss a level — even with the tab closed.',
  description:
    'Kestrel evaluates price conditions on the backend tick pipeline and dispatches deduplicated in-app audio chimes, desktop notifications, webhooks, and email alerts.',
  items: [
    { symbol: 'EUR/USD', condition: 'Crossing Up 1.07850', channel: 'Sound + Email', status: 'Active' },
    { symbol: 'XAU/USD', condition: 'Crossing Down 2,680.00', channel: 'Desktop + Audio', status: 'Triggered' },
    { symbol: 'BTC/USD', condition: 'Crossing Up 96,000.00', channel: 'Webhook + Email', status: 'Active' },
  ],
};

export const MULTICHART_CONTENT = {
  eyebrow: 'Multi-Chart & Layouts',
  heading: 'Compare pairs, save templates, share snapshots.',
  description:
    'Keep layouts persisted to your account with automatic conflict detection, custom drawing templates, and one-click shareable chart links.',
  panes: [
    { symbol: 'EUR/USD', tf: '15m', change: '+0.24%', positive: true },
    { symbol: 'GBP/JPY', tf: '1H', change: '-0.38%', positive: false },
    { symbol: 'XAU/USD', tf: '4H', change: '+0.62%', positive: true },
    { symbol: 'BTC/USD', tf: '1D', change: '+1.84%', positive: true },
  ],
};

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'faq-free',
    question: 'What is included in the free Kestrel plan?',
    answer:
      'Every free account includes real-time canvas charting across Forex, Crypto, Metals, Indices, and Equities, up to 5,000 historical bars per timeframe, drawing tools, built-in indicators, bar replay, and alert notifications.',
  },
  {
    id: 'faq-data',
    question: 'Where does Kestrel market data come from?',
    answer:
      'Crypto pairs stream directly from Binance WebSocket and REST klines, while Forex, Metals, Indices, and Equities combine live Biquote streams with Twelve Data real OHLC history.',
  },
  {
    id: 'faq-alerts',
    question: 'Do alerts still trigger if my browser tab is closed?',
    answer:
      'Yes. Alert rules are evaluated continuously on the backend streaming pipeline. When triggered, Kestrel sends email or webhook notifications immediately, and plays audio or desktop notifications whenever your app tab is open.',
  },
  {
    id: 'faq-layouts',
    question: 'Are my drawings and chart layouts saved across devices?',
    answer:
      'Yes. When signed in, drawings, templates, watchlists, and visual settings sync to your Kestrel account automatically so you can pick up right where you left off.',
  },
  {
    id: 'faq-mobile',
    question: 'Does Kestrel work on mobile and tablets?',
    answer:
      'Yes. Both the landing site and the charting workspace are responsive from 360px phones up to ultrawide monitors, with pinch-to-zoom, touch panning, and keyboard shortcuts.',
  },
];

export const FINAL_CTA_CONTENT = {
  heading: 'Open your workspace in seconds.',
  subheading: 'No bloated widgets, no sluggish DOM charts — just fast price action and clean tools.',
  primaryCta: 'Launch Chart',
  secondaryCta: 'Create free account',
};

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    heading: 'Platform',
    links: [
      { label: 'Launch Chart', to: '/chart' },
      { label: 'Journal', to: '/journal' },
      { label: 'Economic Calendar', to: '/calendar' },
    ],
  },
  {
    heading: 'Resources',
    links: [
      { label: 'Blog', to: '/blog' },
      { label: 'Affiliate Program', to: '/affiliate' },
      { label: 'Contact', to: '/contact' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Terms of Service', to: '/contact?topic=terms' },
      { label: 'Privacy Policy', to: '/contact?topic=privacy' },
    ],
  },
];
