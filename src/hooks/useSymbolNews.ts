import { useMemo } from 'react';
import { usePlatform } from '../context/PlatformContext';
import {
  extractSymbolMatchKeys,
  MatchedSymbolNewsItem,
  matchNewsForSymbol,
} from '../utils/newsSymbolMatcher';

export interface UseSymbolNewsResult {
  /** All matched news + economic events sorted newest-first */
  items: MatchedSymbolNewsItem[];
  /** Matched editorial/wire news articles only (newest-first) */
  newsItems: MatchedSymbolNewsItem[];
  /** Matched economic calendar events only (newest-first) */
  economicItems: MatchedSymbolNewsItem[];
  /** Most recent matched news article (or economic event fallback) */
  latest: MatchedSymbolNewsItem | null;
  /** Extracted currency/asset exposure keys for this symbol */
  matchedCurrencies: string[];
}

export function useSymbolNews(symbol: string | undefined): UseSymbolNewsResult {
  const { news, economicEvents, instruments } = usePlatform();

  return useMemo(() => {
    if (!symbol) {
      return {
        items: [],
        newsItems: [],
        economicItems: [],
        latest: null,
        matchedCurrencies: [],
      };
    }
    const inst = instruments.find((i) => i.symbol === symbol);
    const matchedCurrencies = extractSymbolMatchKeys(symbol, inst);
    const items = matchNewsForSymbol(symbol, news, economicEvents, inst);
    const newsItems = items.filter((item) => item.kind === 'news');
    const economicItems = items.filter((item) => item.kind === 'economic');
    const latest = newsItems[0] ?? items[0] ?? null;

    return {
      items,
      newsItems,
      economicItems,
      latest,
      matchedCurrencies,
    };
  }, [symbol, news, economicEvents, instruments]);
}
