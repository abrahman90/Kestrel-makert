import React, { useState } from 'react';
import { ArrowUpRight, Calendar, Newspaper, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { usePlatform } from '../../context/PlatformContext';
import { Instrument } from '../../types/market';
import { formatPrice } from '../../utils/indicators';
import { Button, Panel, PriceChangeText, SectionHeader, SignalLabel, Sparkline } from '../ui/DesignSystem';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';

function InstrumentFeedPill({
  instrument,
  wsConnected,
  compact = false,
}: {
  instrument: Instrument;
  wsConnected: boolean;
  compact?: boolean;
}) {
  if (instrument.status === 'Closed') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[9.5px] font-medium text-[var(--text-muted)] shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-[#787B86]" />
        Closed
      </span>
    );
  }

  const ds = instrument.dataStatus ?? (wsConnected ? 'LIVE' : 'DELAYED');
  if (ds === 'SIMULATED') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#A855F7]/15 border border-[#A855F7]/30 text-[9.5px] font-mono font-semibold text-[#C084FC] shrink-0">
        SIM
      </span>
    );
  }
  if (ds === 'STALE' || ds === 'UNAVAILABLE') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/30 text-[9.5px] font-mono font-semibold text-[#FBBF24] shrink-0">
        {ds}
      </span>
    );
  }
  if (ds === 'DELAYED') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/12 border border-[#2962FF]/30 text-[9.5px] font-mono font-semibold text-[#60A5FA] shrink-0">
        {compact ? 'OPEN' : ds}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#089981]/15 border border-[#089981]/30 text-[9.5px] font-mono font-semibold text-[#089981] shrink-0">
      <span className="w-1.5 h-1.5 rounded-full bg-[#089981] animate-pulse" />
      {compact ? 'LIVE' : instrument.status === '24/7' ? '24/7 · LIVE' : 'LIVE'}
    </span>
  );
}

export function OverviewScreen() {
  const {
    instruments,
    globalCategory,
    news,
    economicEvents,
    alerts,
    wsConnected,
    openChart,
    setActiveScreen,
    refreshMarketData,
  } = usePlatform();

  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshMarketData();
    } finally {
      setRefreshing(false);
    }
  };

  const indices = instruments.filter((i) => i.category === 'Indices');
  const forex = instruments.filter((i) => i.category === 'Forex');
  const crypto = instruments.filter((i) => i.category === 'Crypto');
  const commodities = instruments.filter((i) => i.category === 'Commodities');
  const stocks = instruments.filter((i) => i.category === 'Stocks');

  const btc = instruments.find((i) => i.symbol === 'BTC/USD');
  const eth = instruments.find((i) => i.symbol === 'ETH/USD');
  const eurusd = instruments.find((i) => i.symbol === 'EUR/USD');
  const gold = instruments.find((i) => i.symbol === 'XAU/USD');
  const latestTriggered = alerts.find((a) => a.status === 'Triggered');
  const highImpactEvents = economicEvents.filter((e) => e.impact === 'High').length;
  const activeAlertsCount = alerts.filter((a) => a.status === 'Active').length;

  const scoped =
    globalCategory === 'All'
      ? instruments
      : instruments.filter((i) => i.category === globalCategory);

  const pricedScoped = scoped.filter(
    (i) => typeof i.changePercent === 'number' && Number.isFinite(i.changePercent)
  );
  const gainers = [...pricedScoped].sort((a, b) => b.changePercent - a.changePercent).slice(0, 5);
  const losers = [...pricedScoped].sort((a, b) => a.changePercent - b.changePercent).slice(0, 5);
  const trending = [...scoped]
    .sort((a, b) => (Number.isFinite(b.volume24h) ? b.volume24h : 0) - (Number.isFinite(a.volume24h) ? a.volume24h : 0))
    .slice(0, 6);

  const advancers = pricedScoped.filter((i) => i.changePercent >= 0).length;
  const decliners = pricedScoped.length - advancers;
  const openMarketCount = scoped.filter((i) => i.status !== 'Closed').length;
  const closedMarketCount = scoped.length - openMarketCount;

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      {/* Page Header & Breadth Summary */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
              Market Overview
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${
                wsConnected
                  ? 'bg-[#089981]/12 border-[#089981]/30 text-[#089981]'
                  : 'bg-[#F59E0B]/12 border-[#F59E0B]/30 text-[#FBBF24]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? 'bg-[#089981] animate-pulse' : 'bg-[#F59E0B]'
                }`}
              />
              {wsConnected ? 'Live Stream Connected' : 'Syncing Quotes'}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Multi-asset pulse · {globalCategory === 'All' ? 'All Global Markets' : globalCategory} ({scoped.length} instruments ·{' '}
            <span className="text-[#089981] font-medium">{openMarketCount} Open</span>
            {closedMarketCount > 0 && (
              <>
                {' '}· <span className="text-[var(--text-muted)]">{closedMarketCount} Closed (Off-Hours)</span>
              </>
            )}
            )
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing...' : 'Refresh'}
          </Button>
          <Button variant="secondary" onClick={() => setActiveScreen('screener')}>
            Open Screener
          </Button>
          <Button variant="primary" onClick={() => openChart(btc?.symbol ?? instruments[0]?.symbol ?? 'NVDA')}>
            Launch Chart Workspace
          </Button>
        </div>
      </div>

      {/* Live Multi-Market KPI Strip (100% Real Backend Data) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Market Breadth ({globalCategory})</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-mono tabular-nums font-bold text-[var(--text-primary)]">
              {advancers} Up / {decliners} Down
            </span>
            <span className="text-xs font-mono text-[#089981]">
              {Math.round((advancers / Math.max(1, scoped.length)) * 100)}% Bullish
            </span>
          </div>
        </Panel>

        <Panel className="p-3.5">
          <button
            type="button"
            onClick={() => btc && openChart(btc.symbol)}
            className="w-full text-left cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">BTC/USD · BINANCE</span>
                {btc && <InstrumentFeedPill instrument={btc} wsConnected={wsConnected} compact />}
              </div>
              {eth && (
                <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                  ETH {formatPrice(eth.price, eth.decimals)}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="text-base font-mono tabular-nums font-bold text-[var(--text-primary)]">
                {btc && btc.price > 0 ? `$${formatPrice(btc.price, btc.decimals)}` : '—'}
              </span>
              {btc && <PriceChangeText value={btc.change} percent={btc.changePercent} decimals={btc.decimals} />}
            </div>
          </button>
        </Panel>

        <Panel className="p-3.5">
          <button
            type="button"
            onClick={() => gold && openChart(gold.symbol)}
            className="w-full text-left cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">XAU/USD Gold</span>
                {gold && <InstrumentFeedPill instrument={gold} wsConnected={wsConnected} compact />}
              </div>
              {eurusd && (
                <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                  EUR/USD {formatPrice(eurusd.price, eurusd.decimals)}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="text-base font-mono tabular-nums font-bold text-[var(--text-primary)]">
                {gold && gold.price > 0 ? `$${formatPrice(gold.price, gold.decimals)}` : '—'}
              </span>
              {gold && <PriceChangeText value={gold.change} percent={gold.changePercent} decimals={gold.decimals} />}
            </div>
          </button>
        </Panel>

        <Panel className="p-3.5">
          <div className="text-[11px] text-[var(--text-secondary)]">Live News & Macro Feed</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-mono tabular-nums font-bold text-[var(--text-primary)]">
              {news.length} News · {economicEvents.length} Events
            </span>
            <span className="text-xs font-mono text-[var(--text-secondary)]">
              {highImpactEvents} High · {activeAlertsCount} Alerts
            </span>
          </div>
        </Panel>
      </div>

      {/* Major Market Indices Strip */}
      <div>
        <SectionHeader
          title="Major Market Indices"
          actions={
            <button
              type="button"
              onClick={() => setActiveScreen('markets')}
              className="text-xs font-medium text-[#2962FF] hover:underline cursor-pointer"
            >
              View All Markets →
            </button>
          }
          className="mb-2.5"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {indices.map((idx) => (
            <Panel
              key={idx.symbol}
              className="p-3.5 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
            >
              <button
                type="button"
                onClick={() => openChart(idx.symbol)}
                className="w-full text-left cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <InstrumentLogo symbol={idx.symbol} category={idx.category} size={20} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold font-mono text-[var(--text-primary)]">
                          {idx.symbol}
                        </span>
                        <InstrumentFeedPill instrument={idx} wsConnected={wsConnected} compact />
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {idx.name}
                      </div>
                    </div>
                  </div>
                  <Sparkline data={idx.sparkline} positive={idx.changePercent >= 0} width={64} height={24} />
                </div>
                <div className="mt-2.5 flex items-baseline justify-between">
                  <span className="text-sm font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                    {formatPrice(idx.price, idx.decimals)}
                  </span>
                  <span className="text-xs">
                    <PriceChangeText value={idx.change} percent={idx.changePercent} decimals={idx.decimals} />
                  </span>
                </div>
              </button>
            </Panel>
          ))}
        </div>
      </div>

      {/* Asset Class Summaries: Forex, Crypto, Commodities, Stocks */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          { title: 'Forex Market Summary', items: forex.slice(0, 4) },
          { title: 'Cryptocurrency Summary', items: crypto.slice(0, 4) },
          { title: 'Commodities Summary', items: commodities.slice(0, 4) },
          { title: 'Equities Summary', items: stocks.slice(0, 4) },
        ].map((group) => (
          <Panel key={group.title} className="overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-panel)]">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">{group.title}</h3>
              <button
                type="button"
                onClick={() => setActiveScreen('markets')}
                className="text-[11px] text-[#2962FF] hover:underline cursor-pointer"
              >
                More
              </button>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {group.items.map((item) => (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => openChart(item.symbol)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <InstrumentLogo symbol={item.symbol} category={item.category} size={20} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-mono font-semibold text-[var(--text-primary)] truncate">
                          {item.symbol}
                        </span>
                        <InstrumentFeedPill instrument={item} wsConnected={wsConnected} compact />
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {getInstrumentServerName(item)} · {item.name}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <Sparkline data={item.sparkline} positive={item.changePercent >= 0} width={44} height={18} />
                    <div className="text-right min-w-[68px]">
                      <div className="text-xs font-mono tabular-nums font-medium text-[var(--text-primary)]">
                        {formatPrice(item.price, item.decimals)}
                      </div>
                      <div className="text-[11px]">
                        <PriceChangeText value={item.change} percent={item.changePercent} decimals={item.decimals} />
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </Panel>
        ))}
      </div>

      {/* Top Gainers & Top Losers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center gap-2 bg-[var(--bg-panel)]">
            <TrendingUp className="w-3.5 h-3.5 text-[#089981]" />
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">Top Market Gainers</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                  <th className="text-left font-medium px-4 py-2">Instrument</th>
                  <th className="text-right font-medium px-3 py-2">Last</th>
                  <th className="text-right font-medium px-3 py-2">Change</th>
                  <th className="text-right font-medium px-4 py-2">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {gainers.map((g) => (
                  <tr
                    key={g.symbol}
                    onClick={() => openChart(g.symbol)}
                    className="hover:bg-[var(--bg-panel)]/70 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">{g.symbol}</span>
                        <InstrumentFeedPill instrument={g} wsConnected={wsConnected} compact />
                      </div>
                      <span className="text-[11px] text-[var(--text-secondary)]">{g.category}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-primary)]">
                      {formatPrice(g.price, g.decimals)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <PriceChangeText value={g.change} percent={g.changePercent} decimals={g.decimals} />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <SignalLabel signal={g.maSignal} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center gap-2 bg-[var(--bg-panel)]">
            <TrendingDown className="w-3.5 h-3.5 text-[#F23645]" />
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">Top Market Losers</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                  <th className="text-left font-medium px-4 py-2">Instrument</th>
                  <th className="text-right font-medium px-3 py-2">Last</th>
                  <th className="text-right font-medium px-3 py-2">Change</th>
                  <th className="text-right font-medium px-4 py-2">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {losers.map((l) => (
                  <tr
                    key={l.symbol}
                    onClick={() => openChart(l.symbol)}
                    className="hover:bg-[var(--bg-panel)]/70 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">{l.symbol}</span>
                        <InstrumentFeedPill instrument={l} wsConnected={wsConnected} compact />
                        <span className="ml-1 text-[11px] text-[var(--text-secondary)]">{l.category}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--text-primary)]">
                      {formatPrice(l.price, l.decimals)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <PriceChangeText value={l.change} percent={l.changePercent} decimals={l.decimals} />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <SignalLabel signal={l.maSignal} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {/* Trending Instruments + Market News + Economic Calendar Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Trending & Recent Activity */}
        <Panel className="overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Trending by Volume & Activity
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">24h Turnover</span>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] flex-1">
            {trending.map((t) => (
              <button
                key={t.symbol}
                type="button"
                onClick={() => openChart(t.symbol)}
                className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer text-left"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-semibold text-[var(--text-primary)]">{t.symbol}</span>
                    <InstrumentFeedPill instrument={t} wsConnected={wsConnected} compact />
                    <span className="text-[11px] text-[var(--text-muted)]">{t.volumeLabel}</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{t.name}</div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-mono tabular-nums text-[var(--text-primary)]">
                    {formatPrice(t.price, t.decimals)}
                  </div>
                  <div className="text-[11px]">
                    <PriceChangeText value={t.change} percent={t.changePercent} decimals={t.decimals} />
                  </div>
                </div>
              </button>
            ))}
          </div>
          <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
            <span>Recent Alert Trigger</span>
            <span className="font-mono text-[var(--text-primary)]">
              {latestTriggered ? `${latestTriggered.symbol} @ ${latestTriggered.targetPrice}` : 'None triggered yet'}
            </span>
          </div>
        </Panel>

        {/* Market News Preview */}
        <Panel className="overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Newspaper className="w-3.5 h-3.5 text-[#2962FF]" />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">Market News</h3>
            </div>
            <button
              type="button"
              onClick={() => setActiveScreen('news')}
              className="text-[11px] text-[#2962FF] hover:underline cursor-pointer"
            >
              All Stories →
            </button>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] flex-1">
            {news.slice(0, 4).map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setActiveScreen('news')}
                className="w-full px-4 py-3 text-left hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-secondary)]">{n.category}</span>
                  <span>·</span>
                  <span>{n.publishedAt}</span>
                  <span>·</span>
                  <span>{n.source}</span>
                </div>
                <p className="text-xs font-semibold text-[var(--text-primary)] mt-1 line-clamp-2 leading-snug">
                  {n.title}
                </p>
              </button>
            ))}
          </div>
        </Panel>

        {/* Economic Calendar Preview */}
        <Panel className="overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="w-3.5 h-3.5 text-[#F0B90B]" />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">Economic Calendar</h3>
            </div>
            <button
              type="button"
              onClick={() => setActiveScreen('calendar')}
              className="text-[11px] text-[#2962FF] hover:underline cursor-pointer"
            >
              Full Calendar →
            </button>
          </div>
          <div className="divide-y divide-[var(--border-subtle)] flex-1">
            {economicEvents.slice(0, 5).map((ev) => (
              <div
                key={ev.id}
                onClick={() => setActiveScreen('calendar')}
                className="px-4 py-2.5 hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{ev.currency}</span>
                    <span className="text-[var(--text-muted)] font-mono">{ev.time}</span>
                    <span
                      className={`text-[10px] font-medium ${
                        ev.impact === 'High'
                          ? 'text-[#F23645]'
                          : ev.impact === 'Medium'
                          ? 'text-[#F0B90B]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {ev.impact} Impact
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[var(--text-primary)] truncate mt-0.5">
                    {ev.event}
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums text-[11px] shrink-0">
                  <div className="text-[var(--text-primary)]">
                    Act: {ev.actual}
                  </div>
                  <div className="text-[var(--text-muted)]">
                    Fcst: {ev.forecast}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50">
            <button
              type="button"
              onClick={() => setActiveScreen('calendar')}
              className="w-full flex items-center justify-center gap-1 text-xs font-medium text-[#2962FF] hover:underline cursor-pointer"
            >
              <span>Inspect Macro Releases</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
