import React, { useEffect, useMemo, useState } from 'react';
import { DollarSign, Plus, RefreshCw } from 'lucide-react';
import { kestrelApi, PortfolioSummaryDto } from '../../api/kestrelApi';
import { usePlatform } from '../../context/PlatformContext';
import { formatPrice } from '../../utils/indicators';
import { Button, EmptyState, Input, Modal, Panel, SegmentedTabs, Select } from '../ui/DesignSystem';
import { getInstrumentServerName, InstrumentLogo } from '../ui/InstrumentLogo';

type AccountScope = 'All' | 'Real' | 'Simulated';

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
}

export function PortfolioScreen() {
  const {
    holdings,
    transactions,
    portfolioSummary,
    instruments,
    openChart,
    addPortfolioTransaction,
    depositPortfolioCash,
    refreshMarketData,
  } = usePlatform();

  const [scope, setScope] = useState<AccountScope>('All');
  const [scopedSummary, setScopedSummary] = useState<PortfolioSummaryDto | null>(portfolioSummary);
  const [refreshing, setRefreshing] = useState(false);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txSymbol, setTxSymbol] = useState(instruments[0]?.symbol ?? 'NVDA');
  const [txSide, setTxSide] = useState<'Buy' | 'Sell'>('Buy');
  const [txQty, setTxQty] = useState('1');

  const [depositModalOpen, setDepositModalOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState('25000');
  const [depositing, setDepositing] = useState(false);

  useEffect(() => {
    if (instruments.length > 0 && !instruments.some((i) => i.symbol === txSymbol)) {
      setTxSymbol(instruments[0].symbol);
    }
  }, [instruments, txSymbol]);

  // Fetch authoritative backend summary whenever account scope or transactions change
  useEffect(() => {
    let cancelled = false;
    const accountParam = scope === 'All' ? undefined : scope;
    kestrelApi
      .getPortfolioSummary(accountParam)
      .then((res) => {
        if (!cancelled) setScopedSummary(res);
      })
      .catch(() => {
        if (!cancelled) setScopedSummary(portfolioSummary);
      });
    return () => {
      cancelled = true;
    };
  }, [scope, transactions.length, holdings.length, portfolioSummary]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshMarketData();
      const accountParam = scope === 'All' ? undefined : scope;
      const latestSummary = await kestrelApi.getPortfolioSummary(accountParam).catch(() => null);
      if (latestSummary) setScopedSummary(latestSummary);
    } finally {
      setRefreshing(false);
    }
  };

  const enrichedHoldings = useMemo(() => {
    return holdings
      .filter((h) => scope === 'All' || h.accountType === scope)
      .map((h) => {
        const inst = instruments.find((i) => i.symbol === h.symbol);
        const currentPrice = inst?.price ?? h.avgEntryPrice;
        const marketValue = h.quantity * currentPrice;
        const costBasis = h.quantity * h.avgEntryPrice;
        const pnl = marketValue - costBasis;
        const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
        return {
          ...h,
          name: inst?.name ?? h.symbol,
          category: inst?.category ?? 'Stocks',
          exchange: inst?.exchange ?? '',
          decimals: inst?.decimals ?? 2,
          currentPrice,
          marketValue,
          costBasis,
          pnl,
          pnlPct,
        };
      })
      .sort((a, b) => b.marketValue - a.marketValue);
  }, [holdings, instruments, scope]);

  const liveMetrics = useMemo(() => {
    let marketValue = 0;
    let costBasis = 0;
    enrichedHoldings.forEach((h) => {
      marketValue += h.marketValue;
      costBasis += h.costBasis;
    });
    const cashUsd = Number(scopedSummary?.cashUsd ?? 0);
    const realizedPnlUsd = Number(scopedSummary?.realizedPnlUsd ?? 0);
    const totalFeesUsd = Number(scopedSummary?.totalFeesUsd ?? 0);
    const unrealizedPnl = marketValue - costBasis;
    const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
    const totalEquity = cashUsd + marketValue;

    return {
      cashUsd,
      marketValue,
      costBasis,
      totalEquity,
      unrealizedPnl,
      unrealizedPnlPct,
      realizedPnlUsd,
      totalFeesUsd,
    };
  }, [enrichedHoldings, scopedSummary]);

  const categoryDistribution = useMemo(() => {
    const map = new Map<string, number>();
    if (liveMetrics.cashUsd > 0) {
      map.set('Cash (USD)', liveMetrics.cashUsd);
    }
    enrichedHoldings.forEach((h) => {
      map.set(h.category, (map.get(h.category) ?? 0) + h.marketValue);
    });
    const total = liveMetrics.totalEquity || 1;
    const colors: Record<string, string> = {
      'Cash (USD)': '#089981',
      Stocks: '#2962FF',
      Crypto: '#F0B90B',
      Indices: '#26A69A',
      Commodities: '#AB47BC',
      Forex: '#06B6D4',
    };
    return Array.from(map.entries())
      .map(([cat, value]) => ({
        category: cat,
        value,
        pct: (value / total) * 100,
        color: colors[cat] ?? '#787B86',
      }))
      .sort((a, b) => b.value - a.value);
  }, [enrichedHoldings, liveMetrics.cashUsd, liveMetrics.totalEquity]);

  const filteredTx = useMemo(
    () => transactions.filter((t) => scope === 'All' || t.accountType === scope),
    [transactions, scope]
  );

  // Real Equity Curve built strictly from backend ledger transactions + live mark-to-market total equity
  const equitySeries = useMemo(() => {
    const ordered = [...filteredTx].reverse();
    const pts: { label: string; value: number }[] = [];
    let runningCash = 0;
    const posQty = new Map<string, number>();
    const lastPrice = new Map<string, number>();

    ordered.forEach((tx) => {
      const side = String(tx.side).toUpperCase();
      if (side === 'DEPOSIT' || side === 'DIVIDEND') {
        runningCash += tx.totalUsd;
      } else if (side === 'WITHDRAWAL') {
        runningCash -= tx.totalUsd;
      } else if (side === 'BUY') {
        runningCash -= tx.totalUsd;
        posQty.set(tx.symbol, (posQty.get(tx.symbol) ?? 0) + tx.quantity);
        lastPrice.set(tx.symbol, tx.price);
      } else if (side === 'SELL') {
        runningCash += tx.totalUsd;
        posQty.set(tx.symbol, Math.max(0, (posQty.get(tx.symbol) ?? 0) - tx.quantity));
        lastPrice.set(tx.symbol, tx.price);
      }

      let holdingsVal = 0;
      posQty.forEach((q, sym) => {
        if (q > 0) holdingsVal += q * (lastPrice.get(sym) ?? 0);
      });
      pts.push({
        label: formatShortDate(tx.timestamp),
        value: Math.max(0, runningCash + holdingsVal),
      });
    });

    // Always append current live mark-to-market equity point
    if (pts.length > 0 || liveMetrics.totalEquity > 0) {
      if (pts.length === 0) {
        pts.push({ label: 'Start', value: liveMetrics.totalEquity });
      }
      pts.push({ label: 'Live Now', value: liveMetrics.totalEquity });
    }

    return pts.slice(-24);
  }, [filteredTx, liveMetrics.totalEquity]);

  const chartPoints = useMemo(() => {
    if (equitySeries.length < 2) return null;
    const values = equitySeries.map((d) => d.value);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const padRange = Math.max(1, (maxVal - minVal) * 0.15 || maxVal * 0.05 || 100);
    const min = Math.max(0, minVal - padRange);
    const max = maxVal + padRange;
    const w = 640;
    const h = 190;
    const padX = 24;
    const padY = 18;
    const coords = values.map((v, idx) => {
      const x = padX + (idx / Math.max(1, values.length - 1)) * (w - padX * 2);
      const y = h - padY - ((v - min) / (max - min || 1)) * (h - padY * 2);
      return { x, y, value: v, label: equitySeries[idx].label };
    });
    const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h - padY} L ${coords[0].x} ${h - padY} Z`;
    return { coords, linePath, areaPath, w, h, min, max };
  }, [equitySeries]);

  const selectedOrderInst = instruments.find((i) => i.symbol === txSymbol) ?? instruments[0] ?? null;
  const estOrderUsd = (parseFloat(txQty) || 0) * (selectedOrderInst?.price ?? 0);

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] tracking-tight">
            Portfolio Analytics
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Live mark-to-market valuation backed by the PostgreSQL ledger & real-time market quotes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing...' : 'Refresh'}
          </Button>
          <SegmentedTabs
            value={scope}
            onChange={setScope}
            options={[
              { value: 'All', label: 'Combined View' },
              { value: 'Simulated', label: 'Simulated Paper' },
              { value: 'Real', label: 'Real Holdings' },
            ]}
          />
          <Button variant="secondary" onClick={() => setDepositModalOpen(true)}>
            <DollarSign className="w-3.5 h-3.5" />
            Deposit Cash
          </Button>
          <Button variant="primary" onClick={() => setTxModalOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Place Paper Order
          </Button>
        </div>
      </div>

      {/* Portfolio Summary KPI Row (100% Real Backend Ledger + Live Quotes) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Panel className="p-4">
          <div className="text-[11px] text-[var(--text-secondary)]">
            Total Equity ({scope === 'All' ? 'Combined' : scope})
          </div>
          <div className="text-xl font-mono tabular-nums font-bold text-[var(--text-primary)] mt-1">
            ${liveMetrics.totalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">
            Holdings: ${liveMetrics.marketValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Cost: ${liveMetrics.costBasis.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-[11px] text-[var(--text-secondary)]">Unrealized Profit & Loss</div>
          <div
            className={`text-xl font-mono tabular-nums font-bold mt-1 ${
              liveMetrics.unrealizedPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
            }`}
          >
            {liveMetrics.unrealizedPnl >= 0 ? '+' : '-'}$
            {Math.abs(liveMetrics.unrealizedPnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div
            className={`text-xs font-mono tabular-nums mt-1 ${
              liveMetrics.unrealizedPnlPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
            }`}
          >
            {liveMetrics.unrealizedPnlPct >= 0 ? '+' : ''}
            {liveMetrics.unrealizedPnlPct.toFixed(2)}% on open positions
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-[11px] text-[var(--text-secondary)]">Available Cash Balance</div>
          <div className="text-xl font-mono tabular-nums font-bold text-[#089981] mt-1">
            ${liveMetrics.cashUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">
            Ledger Cash · Ready for paper execution
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-[11px] text-[var(--text-secondary)]">Realized P&L & Fees</div>
          <div
            className={`text-xl font-mono tabular-nums font-bold mt-1 ${
              liveMetrics.realizedPnlUsd >= 0 ? 'text-[#2962FF]' : 'text-[#F23645]'
            }`}
          >
            {liveMetrics.realizedPnlUsd >= 0 ? '+' : '-'}$
            {Math.abs(liveMetrics.realizedPnlUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">
            Cumulative Fees: ${liveMetrics.totalFeesUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </Panel>
      </div>

      {/* Real Equity Curve + Asset Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Panel className="lg:col-span-8 p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Real Account Equity Curve ({scope})
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Computed directly from executed ledger transactions and current live prices
              </p>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              {filteredTx.length} ledger events
            </span>
          </div>

          {!chartPoints ? (
            <div className="h-48 flex flex-col items-center justify-center text-center gap-2 border border-dashed border-[var(--border-subtle)] rounded">
              <p className="text-xs font-medium text-[var(--text-primary)]">No portfolio activity yet</p>
              <p className="text-[11px] text-[var(--text-secondary)] max-w-sm">
                Deposit virtual USD cash and execute paper orders at live market prices to track your real equity curve.
              </p>
              <Button variant="primary" size="xs" onClick={() => setDepositModalOpen(true)}>
                <DollarSign className="w-3 h-3" />
                Deposit Virtual Cash
              </Button>
            </div>
          ) : (
            <div className="w-full overflow-hidden">
              <svg
                viewBox={`0 0 ${chartPoints.w} ${chartPoints.h}`}
                className="w-full h-48 overflow-visible"
              >
                <defs>
                  <linearGradient id="portGrad" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="#2962FF" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#2962FF" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <path d={chartPoints.areaPath} fill="url(#portGrad)" />
                <path d={chartPoints.linePath} fill="none" stroke="#2962FF" strokeWidth="2.2" />
                {chartPoints.coords.map((pt, idx) => {
                  const showLabel =
                    chartPoints.coords.length <= 8 ||
                    idx === 0 ||
                    idx === chartPoints.coords.length - 1 ||
                    idx % Math.ceil(chartPoints.coords.length / 6) === 0;
                  return (
                    <g key={`${pt.label}-${idx}`}>
                      <circle cx={pt.x} cy={pt.y} r="3.2" fill="#2962FF" />
                      {showLabel && (
                        <text
                          x={pt.x}
                          y={chartPoints.h - 2}
                          textAnchor="middle"
                          className="fill-[var(--text-muted)] text-[10px] font-mono"
                        >
                          {pt.label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </Panel>

        <Panel className="lg:col-span-4 p-4 space-y-3">
          <div>
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">Asset Distribution</h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Live weighting across cash and open positions
            </p>
          </div>

          {categoryDistribution.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No cash or holdings allocated yet.
            </div>
          ) : (
            <>
              <div className="h-2.5 w-full rounded-sm overflow-hidden flex bg-[var(--bg-canvas)]">
                {categoryDistribution.map((c) => (
                  <div
                    key={c.category}
                    style={{ width: `${c.pct}%`, backgroundColor: c.color }}
                    title={`${c.category}: ${c.pct.toFixed(1)}%`}
                  />
                ))}
              </div>

              <div className="space-y-2.5 pt-2">
                {categoryDistribution.map((c) => (
                  <div key={c.category} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                        style={{ backgroundColor: c.color }}
                      />
                      <span className="font-medium text-[var(--text-primary)]">{c.category}</span>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <span className="text-[var(--text-primary)] font-medium">
                        ${c.value.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </span>
                      <span className="text-[var(--text-muted)] ml-2">{c.pct.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Panel>
      </div>

      {/* Holdings Table */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Open Positions ({enrichedHoldings.length})
          </h3>
          <span className="text-[11px] text-[var(--text-secondary)]">
            Live mark-to-market pricing across all holdings
          </span>
        </div>
        {enrichedHoldings.length === 0 ? (
          <EmptyState
            title="No open positions"
            description="Deposit virtual USD cash and place a Simulated Buy order at live market prices to open a position."
            action={
              <Button variant="primary" onClick={() => setTxModalOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                Place First Paper Order
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
                  <th className="text-left font-medium px-4 py-2.5">Instrument</th>
                  <th className="text-left font-medium px-3 py-2.5">Account Type</th>
                  <th className="text-right font-medium px-3 py-2.5">Quantity</th>
                  <th className="text-right font-medium px-3 py-2.5">Avg Entry</th>
                  <th className="text-right font-medium px-3 py-2.5">Live Price</th>
                  <th className="text-right font-medium px-3 py-2.5">Market Value</th>
                  <th className="text-right font-medium px-3 py-2.5">Unrealized P&L</th>
                  <th className="text-right font-medium px-4 py-2.5">Weight</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {enrichedHoldings.map((h) => {
                  const weight = (h.marketValue / (liveMetrics.totalEquity || 1)) * 100;
                  return (
                    <tr
                      key={h.id}
                      onClick={() => openChart(h.symbol)}
                      className="hover:bg-[var(--bg-panel)]/70 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <InstrumentLogo symbol={h.symbol} category={h.category} size={22} />
                          <div>
                            <div className="font-mono font-semibold text-[var(--text-primary)]">{h.symbol}</div>
                            <div className="text-[11px] text-[var(--text-secondary)]">
                              {h.name} · {getInstrumentServerName({ symbol: h.symbol, exchange: h.exchange, category: h.category })}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded-sm border ${
                            h.accountType === 'Real'
                              ? 'text-[#089981] bg-[#089981]/10 border-[#089981]/25'
                              : 'text-[#2962FF] bg-[#2962FF]/10 border-[#2962FF]/25'
                          }`}
                        >
                          {h.accountType === 'Real' ? 'Real Holding' : 'Simulated Paper'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                        {h.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {formatPrice(h.avgEntryPrice, h.decimals)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                        {formatPrice(h.currentPrice, h.decimals)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                        ${h.marketValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-medium ${
                          h.pnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {h.pnl >= 0 ? '+' : '-'}$
                        {Math.abs(h.pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                        ({h.pnlPct >= 0 ? '+' : ''}
                        {h.pnlPct.toFixed(2)}%)
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {weight.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Transaction History */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Ledger Transaction History ({filteredTx.length})
          </h3>
        </div>
        {filteredTx.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
            No transactions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
                  <th className="text-left font-medium px-4 py-2.5">Timestamp</th>
                  <th className="text-left font-medium px-3 py-2.5">Account</th>
                  <th className="text-left font-medium px-3 py-2.5">Instrument</th>
                  <th className="text-left font-medium px-3 py-2.5">Type</th>
                  <th className="text-right font-medium px-3 py-2.5">Quantity</th>
                  <th className="text-right font-medium px-3 py-2.5">Execution Price</th>
                  <th className="text-right font-medium px-3 py-2.5">Total USD</th>
                  <th className="text-right font-medium px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredTx.map((tx) => {
                  const sideUpper = String(tx.side).toUpperCase();
                  const positive = sideUpper === 'BUY' || sideUpper === 'DEPOSIT' || sideUpper === 'DIVIDEND';
                  return (
                    <tr key={tx.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        {tx.timestamp}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`text-[11px] font-medium ${
                            tx.accountType === 'Real' ? 'text-[#089981]' : 'text-[#2962FF]'
                          }`}
                        >
                          {tx.accountType}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-[var(--text-primary)]">
                        {tx.symbol}
                      </td>
                      <td className={`px-3 py-2.5 font-medium ${positive ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                        {tx.side}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-primary)]">
                        {tx.quantity}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        ${tx.price.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-[var(--text-primary)]">
                        ${tx.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[var(--text-secondary)]">{tx.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Deposit Virtual Cash Modal */}
      <Modal
        open={depositModalOpen}
        onClose={() => setDepositModalOpen(false)}
        title="Deposit Virtual Paper Cash"
        subtitle="Fund your Simulated paper-trading account to execute live-priced orders"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const amt = parseFloat(depositAmount);
            if (!Number.isFinite(amt) || amt <= 0) return;
            setDepositing(true);
            try {
              await depositPortfolioCash(amt);
              setDepositModalOpen(false);
            } finally {
              setDepositing(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Amount (USD)
            </label>
            <Input
              type="number"
              step="any"
              min="1"
              max="1000000"
              required
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="font-mono"
            />
            <div className="flex items-center gap-1.5 mt-2">
              {['5000', '10000', '25000', '100000'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDepositAmount(preset)}
                  className="px-2 py-1 text-[11px] font-mono rounded bg-[var(--bg-panel)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  +${Number(preset).toLocaleString()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button type="button" variant="ghost" onClick={() => setDepositModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={depositing}>
              {depositing ? 'Depositing...' : 'Deposit Virtual USD'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Place Live-Priced Paper Order Modal */}
      <Modal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title="Execute Simulated Paper Order"
        subtitle="Executes server-side using fresh live bid/ask market quotes"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const inst = instruments.find((i) => i.symbol === txSymbol);
            const qty = parseFloat(txQty);
            if (!inst || !Number.isFinite(qty) || qty <= 0) return;
            addPortfolioTransaction({
              accountType: 'Simulated',
              symbol: txSymbol,
              side: txSide,
              quantity: qty,
              price: inst.price,
            });
            setTxModalOpen(false);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Instrument
              </label>
              <Select
                value={txSymbol}
                onChange={(e) => setTxSymbol(e.target.value)}
                className="w-full"
              >
                {instruments.map((i) => (
                  <option key={i.symbol} value={i.symbol}>
                    {i.symbol} — {formatPrice(i.price, i.decimals)}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Side
              </label>
              <Select
                value={txSide}
                onChange={(e) => setTxSide(e.target.value as 'Buy' | 'Sell')}
                className="w-full"
              >
                <option value="Buy">Buy / Open Long</option>
                <option value="Sell">Sell / Reduce</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Quantity
              </label>
              <Input
                type="number"
                step="any"
                min="0.0001"
                required
                value={txQty}
                onChange={(e) => setTxQty(e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Estimated Value / Cash
              </label>
              <div className="h-8 px-2.5 flex items-center justify-between bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded text-[11px] font-mono tabular-nums">
                <span className="text-[var(--text-primary)]">
                  ${estOrderUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                <span className="text-[var(--text-muted)]">
                  Cash: ${liveMetrics.cashUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button type="button" variant="ghost" onClick={() => setTxModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={txSide === 'Buy' ? 'positive' : 'danger'}>
              Submit {txSide} Order
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
