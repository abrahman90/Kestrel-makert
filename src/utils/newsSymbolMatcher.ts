import type { EconomicEvent, Instrument, NewsArticle } from '../types/market';

export interface MatchedSymbolNewsItem {
  id: string;
  kind: 'news' | 'economic';
  title: string;
  summary: string;
  source: string;
  publishedAt: string;
  timestampMs: number;
  timestampSec: number;
  relativeTime: string;
  matchedKeys: string[];
  sentiment?: NewsArticle['sentiment'];
  impact?: EconomicEvent['impact'];
  url?: string;
  article?: NewsArticle;
  economicEvent?: EconomicEvent;
}

const KNOWN_FIAT_CURRENCIES = new Set([
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CHF',
  'CAD',
  'AUD',
  'NZD',
  'ZAR',
  'CNY',
  'CNH',
  'MXN',
  'SEK',
  'NOK',
  'TRY',
  'SGD',
  'HKD',
]);

const KNOWN_CRYPTO_NAMES: Record<string, string[]> = {
  BTC: ['BTC', 'BITCOIN', 'CRYPTO'],
  ETH: ['ETH', 'ETHEREUM', 'CRYPTO'],
  SOL: ['SOL', 'SOLANA', 'CRYPTO'],
  XRP: ['XRP', 'RIPPLE', 'CRYPTO'],
  BNB: ['BNB', 'BINANCE', 'CRYPTO'],
  ADA: ['ADA', 'CARDANO', 'CRYPTO'],
  DOGE: ['DOGE', 'DOGECOIN', 'CRYPTO'],
  AVAX: ['AVAX', 'AVALANCHE', 'CRYPTO'],
  LINK: ['LINK', 'CHAINLINK', 'CRYPTO'],
  DOT: ['DOT', 'POLKADOT', 'CRYPTO'],
};

const KNOWN_COMMODITY_KEYS: Record<string, string[]> = {
  XAU: ['XAU', 'GOLD'],
  GOLD: ['XAU', 'GOLD'],
  XAG: ['XAG', 'SILVER'],
  SILVER: ['XAG', 'SILVER'],
  WTI: ['OIL', 'WTI', 'USD'],
  USOIL: ['OIL', 'WTI', 'USD'],
  UKOIL: ['OIL', 'BRENT', 'USD'],
  BRENT: ['OIL', 'BRENT', 'USD'],
  CL: ['OIL', 'WTI', 'USD'],
  NG: ['GAS', 'ENERGY', 'USD'],
  NATGAS: ['GAS', 'ENERGY', 'USD'],
  HG: ['COPPER', 'USD'],
  COPPER: ['COPPER', 'USD'],
};

const REGIONAL_INDEX_KEYS: Record<string, string[]> = {
  SPX: ['US', 'USA', 'USD', 'SPX'],
  SP500: ['US', 'USA', 'USD', 'SPX'],
  US500: ['US', 'USA', 'USD', 'SPX'],
  SPY: ['US', 'USA', 'USD', 'SPX'],
  NDX: ['US', 'USA', 'USD', 'NDX'],
  NAS100: ['US', 'USA', 'USD', 'NDX'],
  US100: ['US', 'USA', 'USD', 'NDX'],
  QQQ: ['US', 'USA', 'USD', 'NDX'],
  DJI: ['US', 'USA', 'USD', 'DJI'],
  US30: ['US', 'USA', 'USD', 'DJI'],
  DXY: ['US', 'USA', 'USD', 'DXY'],
  VIX: ['US', 'USA', 'USD', 'VIX'],
  DAX: ['EUR', 'DE', 'DAX'],
  GER40: ['EUR', 'DE', 'DAX'],
  FTSE: ['GBP', 'UK', 'FTSE'],
  UK100: ['GBP', 'UK', 'FTSE'],
  NKY: ['JPY', 'JP', 'NKY'],
  JP225: ['JPY', 'JP', 'NKY'],
};

/**
 * Maps currency/asset keys to regex patterns that detect relevant macro,
 * central bank, country, and commodity headlines.
 */
const KEYWORD_PATTERNS: Record<string, RegExp[]> = {
  USD: [
    /\busd\b/i,
    /\bu\.s\.(?:a\.?)?\b/i,
    /\busa\b/i,
    /\bunited states\b/i,
    /\bdollar\b/i,
    /\bgreenback\b/i,
    /\bfed\b/i,
    /\bfederal reserve\b/i,
    /\bfomc\b/i,
    /\bpowell\b/i,
    /\bnon[- ]?farm\b/i,
    /\bnfp\b/i,
    /\bus cpi\b/i,
    /\bpce\b/i,
    /\btreasury\b/i,
    /\btreasuries\b/i,
    /\bwall street\b/i,
    /\bjobless claims\b/i,
    /\bpayrolls?\b/i,
    /\bism\b/i,
    /\bcpi\b/i,
  ],
  US: [/\bu\.s\.\b/i, /\busa\b/i, /\bunited states\b/i, /\bwall street\b/i, /\bfed\b/i, /\bfomc\b/i],
  USA: [/\bu\.s\.a\.?\b/i, /\bunited states\b/i, /\bwall street\b/i],
  EUR: [
    /\beur\b/i,
    /\beuro(?:zone| area)?\b/i,
    /\becb\b/i,
    /\blagarde\b/i,
    /\bgerman(?:y)?\b/i,
    /\bfrance\b/i,
    /\bbundesbank\b/i,
    /\bifo\b/i,
    /\bzew\b/i,
  ],
  GBP: [
    /\bgbp\b/i,
    /\bpound\b/i,
    /\bsterling\b/i,
    /\bu\.?k\.?\b/i,
    /\bbritain\b/i,
    /\bbritish\b/i,
    /\bboe\b/i,
    /\bbank of england\b/i,
    /\bbailey\b/i,
    /\bgreene\b/i,
    /\bgilts?\b/i,
    /\bftse\b/i,
  ],
  JPY: [
    /\bjpy\b/i,
    /\byen\b/i,
    /\bjapan(?:ese)?\b/i,
    /\bboj\b/i,
    /\bbank of japan\b/i,
    /\bueda\b/i,
    /\btokyo\b/i,
    /\bnikkei\b/i,
    /\bjgb\b/i,
  ],
  CHF: [/\bchf\b/i, /\bswiss\b/i, /\bswitzerland\b/i, /\bfranc\b/i, /\bsnb\b/i],
  CAD: [/\bcad\b/i, /\bcanad(?:a|ian)\b/i, /\bloonie\b/i, /\bboc\b/i, /\bbank of canada\b/i, /\bmacklem\b/i],
  AUD: [/\baud\b/i, /\baustrali(?:a|an)\b/i, /\baussie\b/i, /\brba\b/i, /\bbullock\b/i],
  NZD: [/\bnzd\b/i, /\bnew zealand\b/i, /\bkiwi\b/i, /\brbnz\b/i],
  ZAR: [/\bzar\b/i, /\brand\b/i, /\bsouth africa(?:n)?\b/i, /\bsarb\b/i],
  CNY: [/\bcny\b/i, /\bcnh\b/i, /\byuan\b/i, /\bchina\b/i, /\bchinese\b/i, /\bpboc\b/i],
  XAU: [/\bxau\b/i, /\bgold\b/i, /\bbullion\b/i, /\bprecious metals?\b/i],
  GOLD: [/\bgold\b/i, /\bxau\b/i, /\bbullion\b/i],
  XAG: [/\bxag\b/i, /\bsilver\b/i, /\bprecious metals?\b/i],
  SILVER: [/\bsilver\b/i, /\bxag\b/i],
  OIL: [/\boil\b/i, /\bwti\b/i, /\bbrent\b/i, /\bcrude\b/i, /\bopec\+?\b/i, /\bpetroleum\b/i],
  WTI: [/\bwti\b/i, /\bcrude\b/i, /\boil\b/i, /\bopec\+?\b/i],
  BRENT: [/\bbrent\b/i, /\bcrude\b/i, /\boil\b/i],
  GAS: [/\bnatural gas\b/i, /\blng\b/i],
  BTC: [/\bbtc\b/i, /\bbitcoin\b/i],
  BITCOIN: [/\bbitcoin\b/i, /\bbtc\b/i],
  ETH: [/\beth\b/i, /\bethereum\b/i, /\bether\b/i],
  ETHEREUM: [/\bethereum\b/i, /\beth\b/i],
  SOL: [/\bsol\b/i, /\bsolana\b/i],
  SOLANA: [/\bsolana\b/i],
  XRP: [/\bxrp\b/i, /\bripple\b/i],
  CRYPTO: [/\bcrypto(?:currency|currencies)?\b/i, /\bdigital assets?\b/i, /\bblockchain\b/i],
  SPX: [/\bs&p\s*500\b/i, /\bspx\b/i, /\bequities\b/i, /\bstocks?\b/i, /\bwall street\b/i],
  NDX: [/\bnasdaq\b/i, /\bndx\b/i, /\btech stocks?\b/i, /\bsemiconductors?\b/i],
  DXY: [/\bdxy\b/i, /\bdollar index\b/i, /\bgreenback\b/i],
  DE: [/\bgermany\b/i, /\bgerman\b/i, /\bdax\b/i],
  UK: [/\bu\.?k\.?\b/i, /\bbritain\b/i, /\bbritish\b/i, /\bboe\b/i, /\bftse\b/i],
  JP: [/\bjapan(?:ese)?\b/i, /\bboj\b/i, /\bnikkei\b/i],
};

const COUNTRY_TO_CURRENCY: Record<string, string> = {
  US: 'USD',
  USA: 'USD',
  'UNITED STATES': 'USD',
  EU: 'EUR',
  EUR: 'EUR',
  EUROZONE: 'EUR',
  'EURO AREA': 'EUR',
  GERMANY: 'EUR',
  FRANCE: 'EUR',
  UK: 'GBP',
  GB: 'GBP',
  'UNITED KINGDOM': 'GBP',
  BRITAIN: 'GBP',
  JP: 'JPY',
  JAPAN: 'JPY',
  CA: 'CAD',
  CANADA: 'CAD',
  AU: 'AUD',
  AUSTRALIA: 'AUD',
  NZ: 'NZD',
  'NEW ZEALAND': 'NZD',
  CH: 'CHF',
  SWITZERLAND: 'CHF',
  ZA: 'ZAR',
  'SOUTH AFRICA': 'ZAR',
  CN: 'CNY',
  CHINA: 'CNY',
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeToken(symbol: string): string {
  return symbol.trim().toUpperCase();
}

/**
 * Extract underlying currencies, commodities, crypto assets, and country keys
 * from any chart symbol (e.g. EUR/USD -> ['EUR', 'USD'], XAU/USD -> ['XAU', 'GOLD', 'USD'],
 * BTC/USD -> ['BTC', 'BITCOIN', 'CRYPTO', 'USD'], NVDA -> ['US', 'USA', 'USD', 'NVDA']).
 */
export function extractSymbolMatchKeys(
  rawSymbol: string,
  instrument?: Pick<Instrument, 'symbol' | 'category' | 'name'>
): string[] {
  const sym = normalizeToken(rawSymbol);
  if (!sym) return [];
  const keys = new Set<string>();
  const add = (k: string) => {
    const clean = k.trim().toUpperCase();
    if (clean) keys.add(clean);
  };

  // Regional indices (SPX, NDX, DXY, DAX, FTSE, NKY, etc.)
  const compact = sym.replace(/[^A-Z0-9]/g, '');
  if (REGIONAL_INDEX_KEYS[sym]) {
    REGIONAL_INDEX_KEYS[sym].forEach(add);
    return Array.from(keys);
  }
  if (REGIONAL_INDEX_KEYS[compact]) {
    REGIONAL_INDEX_KEYS[compact].forEach(add);
    return Array.from(keys);
  }

  // Known standalone commodities (WTI, USOIL, BRENT, etc.)
  if (KNOWN_COMMODITY_KEYS[sym]) {
    KNOWN_COMMODITY_KEYS[sym].forEach(add);
    return Array.from(keys);
  }

  // Slash-delimited pair (EUR/USD, GBP/JPY, XAU/USD, BTC/USD, USD/ZAR, EUR/CAD)
  if (sym.includes('/')) {
    const [rawBase, rawQuote] = sym.split('/');
    const base = normalizeToken(rawBase || '');
    const quote = normalizeToken(rawQuote || '');
    if (base) {
      if (KNOWN_COMMODITY_KEYS[base]) {
        KNOWN_COMMODITY_KEYS[base].forEach(add);
      } else if (KNOWN_CRYPTO_NAMES[base]) {
        KNOWN_CRYPTO_NAMES[base].forEach(add);
      } else {
        add(base);
      }
    }
    if (quote) {
      const normalizedQuote = quote === 'USDT' || quote === 'USDC' ? 'USD' : quote;
      add(normalizedQuote);
    }
    return Array.from(keys);
  }

  // Concatenated 6-character pair (EURUSD, GBPJPY, XAUUSD, BTCUSD, USDZAR)
  if (compact.length === 6) {
    const base = compact.slice(0, 3);
    const quote = compact.slice(3, 6);
    if (KNOWN_FIAT_CURRENCIES.has(quote)) {
      if (KNOWN_COMMODITY_KEYS[base]) {
        KNOWN_COMMODITY_KEYS[base].forEach(add);
        add(quote);
        return Array.from(keys);
      }
      if (KNOWN_CRYPTO_NAMES[base]) {
        KNOWN_CRYPTO_NAMES[base].forEach(add);
        add(quote);
        return Array.from(keys);
      }
      if (KNOWN_FIAT_CURRENCIES.has(base)) {
        add(base);
        add(quote);
        return Array.from(keys);
      }
    }
  }

  // Concatenated USDT/USDC crypto pair (BTCUSDT, ETHUSDT)
  if (compact.endsWith('USDT') || compact.endsWith('USDC')) {
    const base = compact.slice(0, -4);
    if (KNOWN_CRYPTO_NAMES[base]) {
      KNOWN_CRYPTO_NAMES[base].forEach(add);
    } else if (base) {
      add(base);
      add('CRYPTO');
    }
    add('USD');
    return Array.from(keys);
  }

  // Stocks & fallback indices (NVDA, AAPL, MSFT, TSLA, etc.)
  if (instrument?.category === 'Crypto') {
    if (KNOWN_CRYPTO_NAMES[compact]) {
      KNOWN_CRYPTO_NAMES[compact].forEach(add);
    } else {
      add(compact);
      add('CRYPTO');
    }
    add('USD');
    return Array.from(keys);
  }

  add('US');
  add('USA');
  add('USD');
  add(sym);
  return Array.from(keys);
}

/**
 * Parse ISO timestamps, relative strings ("18 mins ago", "2 hrs ago", "yesterday"),
 * or date strings into UTC epoch milliseconds.
 */
export function parseNewsTimestampMs(publishedAt: string | undefined, nowMs = Date.now()): number {
  if (!publishedAt) return nowMs;
  const trimmed = publishedAt.trim();
  if (!trimmed) return nowMs;

  // ISO-8601 or standard parseable date
  const direct = Date.parse(trimmed);
  if (Number.isFinite(direct)) {
    return direct;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'just now' || lower === 'now') return nowMs;
  if (lower === 'yesterday') return nowMs - 24 * 60 * 60 * 1000;

  const relMatch = /^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)\s*ago$/i.exec(
    lower
  );
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (unit.startsWith('s')) return nowMs - qty * 1000;
    if (unit.startsWith('m')) return nowMs - qty * 60 * 1000;
    if (unit.startsWith('h')) return nowMs - qty * 60 * 60 * 1000;
    if (unit.startsWith('d')) return nowMs - qty * 24 * 60 * 60 * 1000;
    if (unit.startsWith('w')) return nowMs - qty * 7 * 24 * 60 * 60 * 1000;
  }

  return nowMs;
}

/**
 * Parse EconomicEvent date + time into UTC epoch ms.
 */
export function parseEconomicEventMs(ev: Pick<EconomicEvent, 'date' | 'time'>, nowMs = Date.now()): number {
  const datePart = (ev.date || '').trim();
  const timePart = (ev.time || '12:00').trim().replace(/\s*UTC$/i, '');
  if (!datePart) return nowMs;
  const candidate = /^\d{2}:\d{2}/.test(timePart)
    ? `${datePart}T${timePart.length === 5 ? `${timePart}:00` : timePart}Z`
    : `${datePart}T12:00:00Z`;
  const parsed = Date.parse(candidate);
  return Number.isFinite(parsed) ? parsed : nowMs;
}

/**
 * Format an epoch timestamp into crisp TradingView relative labels
 * ("just now", "18m ago", "4h ago", "yesterday", "3 days ago", "Mar 14").
 */
export function formatRelativeNewsTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.round((nowMs - timestampMs) / 1000);
  if (diffSec < -60) {
    const absMin = Math.round(Math.abs(diffSec) / 60);
    if (absMin < 60) return `in ${absMin}m`;
    const absHr = Math.round(absMin / 60);
    if (absHr < 24) return `in ${absHr}h`;
    const absDays = Math.round(absHr / 24);
    return absDays === 1 ? 'tomorrow' : `in ${absDays}d`;
  }
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  try {
    return new Date(timestampMs).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return `${diffDays}d ago`;
  }
}

/**
 * Determine which keys of a symbol match a given NewsArticle.
 */
export function findMatchedKeysForArticle(
  symbol: string,
  symbolKeys: readonly string[],
  article: NewsArticle,
  instrument?: Pick<Instrument, 'symbol' | 'category' | 'name'>
): string[] {
  const matched = new Set<string>();
  const normSymbol = normalizeToken(symbol);
  const compactSymbol = normSymbol.replace(/[^A-Z0-9]/g, '');

  // 1. Direct symbol match in relatedSymbols
  for (const rel of article.relatedSymbols || []) {
    const normRel = normalizeToken(rel);
    const compactRel = normRel.replace(/[^A-Z0-9]/g, '');
    if (normRel === normSymbol || compactRel === compactSymbol) {
      matched.add(normSymbol);
    } else if (symbolKeys.includes(normRel)) {
      matched.add(normRel);
    }
  }

  // 2. Headline + summary keyword matching for every currency / asset key
  const haystack = `${article.title || ''} ${article.summary || ''}`;

  for (const key of symbolKeys) {
    const patterns = KEYWORD_PATTERNS[key];
    if (patterns) {
      if (patterns.some((rx) => rx.test(haystack))) {
        matched.add(key);
      }
    } else if (key.length >= 2) {
      const rx = new RegExp(`\\b${escapeRegExp(key)}\\b`, 'i');
      if (rx.test(haystack)) {
        matched.add(key);
      }
    }
  }

  // 3. Company name match for equities (e.g. "NVIDIA" -> NVDA, "Apple" -> AAPL)
  if (instrument?.category === 'Stocks' && instrument.name) {
    const firstWord = instrument.name.split(/[\s,.-]+/)[0];
    if (firstWord && firstWord.length >= 4) {
      const rx = new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, 'i');
      if (rx.test(haystack)) {
        matched.add(normSymbol);
      }
    }
  }

  // Canonicalize US/USA -> USD when USD is already present so pills stay crisp
  if (matched.has('USD')) {
    matched.delete('US');
    matched.delete('USA');
  }
  return Array.from(matched);
}

export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/**
 * Match both NewsArticles and EconomicEvents to a chart symbol by currency & asset
 * exposure, returning unified items sorted strictly newest-first.
 */
export function matchNewsForSymbol(
  symbol: string,
  news: readonly NewsArticle[],
  economicEvents: readonly EconomicEvent[] = [],
  instrument?: Pick<Instrument, 'symbol' | 'category' | 'name'>,
  nowMs = Date.now()
): MatchedSymbolNewsItem[] {
  const symbolKeys = extractSymbolMatchKeys(symbol, instrument);
  if (symbolKeys.length === 0) return [];
  const keySet = new Set(symbolKeys);
  const results: MatchedSymbolNewsItem[] = [];

  for (const article of news) {
    const matchedKeys = findMatchedKeysForArticle(symbol, symbolKeys, article, instrument);
    if (matchedKeys.length === 0) continue;
    const timestampMs = parseNewsTimestampMs(article.publishedAt, nowMs);
    results.push({
      id: `news-${article.id}`,
      kind: 'news',
      title: decodeHtmlEntities(article.title),
      summary: decodeHtmlEntities(article.summary),
      source: decodeHtmlEntities(article.source),
      publishedAt: article.publishedAt,
      timestampMs,
      timestampSec: Math.floor(timestampMs / 1000),
      relativeTime: formatRelativeNewsTime(timestampMs, nowMs),
      matchedKeys,
      sentiment: article.sentiment,
      url: article.url,
      article,
    });
  }

  for (const ev of economicEvents) {
    const evCurr = normalizeToken(ev.currency || '');
    const countryCurr = COUNTRY_TO_CURRENCY[normalizeToken(ev.country || '')] ?? '';
    const matchedKeys: string[] = [];
    if (evCurr && keySet.has(evCurr)) matchedKeys.push(evCurr);
    else if (countryCurr && keySet.has(countryCurr)) matchedKeys.push(countryCurr);
    if (matchedKeys.length === 0) continue;

    const timestampMs = parseEconomicEventMs(ev, nowMs);
    const metaDetails = [
      ev.actual ? `Actual: ${ev.actual}` : null,
      ev.forecast ? `Forecast: ${ev.forecast}` : null,
      ev.previous ? `Prev: ${ev.previous}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    results.push({
      id: `econ-${ev.id}`,
      kind: 'economic',
      title: decodeHtmlEntities(`${evCurr || countryCurr} ${ev.event}`),
      summary: decodeHtmlEntities(
        metaDetails || ev.description || `${ev.country} ${ev.impact} impact macro event`
      ),
      source: `${ev.country} Macro Calendar`,
      publishedAt: `${ev.date} ${ev.time}`,
      timestampMs,
      timestampSec: Math.floor(timestampMs / 1000),
      relativeTime: formatRelativeNewsTime(timestampMs, nowMs),
      matchedKeys,
      impact: ev.impact,
      economicEvent: ev,
    });
  }

  // Sort strictly newest-first (publishedAt descending)
  results.sort((a, b) => b.timestampMs - a.timestampMs);
  return results;
}
