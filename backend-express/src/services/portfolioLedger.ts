export type PortfolioAccountType = 'Simulated' | 'Real';
export type PortfolioSide = 'Buy' | 'Sell' | 'Deposit' | 'Dividend';

export interface LedgerTransactionInput {
  id: string;
  accountType: PortfolioAccountType;
  symbol: string;
  side: PortfolioSide;
  quantity: number;
  price: number;
  totalUsd: number;
  feeUsd: number;
  executedAt: string;
}

export interface AllocationTargetInput {
  accountType: PortfolioAccountType;
  symbol: string;
  targetPct: number;
}

export interface ComputedHolding {
  id: string;
  symbol: string;
  accountType: PortfolioAccountType;
  quantity: number;
  avgEntryPrice: number;
  allocationTargetPct: number;
  marketPrice: number;
  marketValueUsd: number;
  unrealizedPnlUsd: number;
}

export interface ComputedAccountSummary {
  accountType: PortfolioAccountType | null;
  cashUsd: number;
  marketValueUsd: number;
  totalEquityUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  totalFeesUsd: number;
}

export interface PortfolioLedgerState {
  holdings: ComputedHolding[];
  simulated: ComputedAccountSummary;
  real: ComputedAccountSummary;
  combined: ComputedAccountSummary;
}

export const INITIAL_SIMULATED_CASH_USD = 100_000;
export const INITIAL_REAL_CASH_USD = 0;

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function round6(v: number): number {
  return Math.round((v + Number.EPSILON) * 1_000_000) / 1_000_000;
}

interface AccountAccumulator {
  cashUsd: number;
  realizedPnlUsd: number;
  totalFeesUsd: number;
  positions: Map<string, { quantity: number; costBasisUsd: number }>;
}

/**
 * Pure deterministic portfolio ledger calculator.
 * Replays transactions in chronological order to compute cash balances,
 * weighted-average entry prices, realized/unrealized P&L, and holdings.
 */
export function computePortfolioLedger(
  transactions: LedgerTransactionInput[],
  livePrices: Record<string, number>,
  allocationTargets: AllocationTargetInput[] = []
): PortfolioLedgerState {
  const accounts: Record<PortfolioAccountType, AccountAccumulator> = {
    Simulated: {
      cashUsd: INITIAL_SIMULATED_CASH_USD,
      realizedPnlUsd: 0,
      totalFeesUsd: 0,
      positions: new Map(),
    },
    Real: {
      cashUsd: INITIAL_REAL_CASH_USD,
      realizedPnlUsd: 0,
      totalFeesUsd: 0,
      positions: new Map(),
    },
  };

  const targetMap = new Map<string, number>();
  for (const t of allocationTargets) {
    targetMap.set(`${t.accountType}:${t.symbol.toUpperCase()}`, t.targetPct);
  }

  // Sort chronologically (oldest first) for accurate weighted-average cost basis
  const sorted = [...transactions].sort((a, b) => {
    const ta = new Date(a.executedAt).getTime();
    const tb = new Date(b.executedAt).getTime();
    return ta - tb;
  });

  for (const tx of sorted) {
    const acctType: PortfolioAccountType = tx.accountType === 'Real' ? 'Real' : 'Simulated';
    const acc = accounts[acctType];
    const sym = tx.symbol.toUpperCase();
    const fee = Math.max(0, Number(tx.feeUsd) || 0);
    const qty = Math.max(0, Number(tx.quantity) || 0);
    const total = Number(tx.totalUsd) || qty * (Number(tx.price) || 0);

    acc.totalFeesUsd += fee;

    if (tx.side === 'Deposit') {
      acc.cashUsd += total - fee;
      continue;
    }

    if (tx.side === 'Dividend') {
      acc.cashUsd += total - fee;
      acc.realizedPnlUsd += total - fee;
      continue;
    }

    if (tx.side === 'Buy') {
      acc.cashUsd -= total + fee;
      const existing = acc.positions.get(sym) ?? { quantity: 0, costBasisUsd: 0 };
      existing.quantity = round6(existing.quantity + qty);
      existing.costBasisUsd += total;
      acc.positions.set(sym, existing);
      continue;
    }

    if (tx.side === 'Sell') {
      acc.cashUsd += total - fee;
      const existing = acc.positions.get(sym);
      if (existing && existing.quantity > 0) {
        const avgCost = existing.costBasisUsd / existing.quantity;
        const sellQty = Math.min(qty, existing.quantity);
        const costRemoved = avgCost * sellQty;
        acc.realizedPnlUsd += total - costRemoved - fee;
        existing.quantity = round6(existing.quantity - sellQty);
        existing.costBasisUsd = existing.quantity > 1e-8 ? Math.max(0, existing.costBasisUsd - costRemoved) : 0;
        if (existing.quantity <= 1e-8) {
          acc.positions.delete(sym);
        }
      }
    }
  }

  const holdings: ComputedHolding[] = [];

  function finalizeAccount(acctType: PortfolioAccountType): ComputedAccountSummary {
    const acc = accounts[acctType];
    let marketValueUsd = 0;
    let unrealizedPnlUsd = 0;

    for (const [symbol, pos] of acc.positions.entries()) {
      if (pos.quantity <= 1e-8) continue;
      const avgEntryPrice = pos.costBasisUsd / pos.quantity;
      const live = livePrices[symbol] ?? avgEntryPrice;
      const mktVal = pos.quantity * live;
      const unreal = mktVal - pos.costBasisUsd;
      marketValueUsd += mktVal;
      unrealizedPnlUsd += unreal;

      holdings.push({
        id: `${acctType.toLowerCase()}-${symbol}`,
        symbol,
        accountType: acctType,
        quantity: round6(pos.quantity),
        avgEntryPrice: round6(avgEntryPrice),
        allocationTargetPct: targetMap.get(`${acctType}:${symbol}`) ?? 0,
        marketPrice: live,
        marketValueUsd: round2(mktVal),
        unrealizedPnlUsd: round2(unreal),
      });
    }

    return {
      accountType: acctType,
      cashUsd: round2(acc.cashUsd),
      marketValueUsd: round2(marketValueUsd),
      totalEquityUsd: round2(acc.cashUsd + marketValueUsd),
      unrealizedPnlUsd: round2(unrealizedPnlUsd),
      realizedPnlUsd: round2(acc.realizedPnlUsd),
      totalFeesUsd: round2(acc.totalFeesUsd),
    };
  }

  const simulated = finalizeAccount('Simulated');
  const real = finalizeAccount('Real');

  holdings.sort((a, b) => b.marketValueUsd - a.marketValueUsd || a.symbol.localeCompare(b.symbol));

  const combined: ComputedAccountSummary = {
    accountType: null,
    cashUsd: round2(simulated.cashUsd + real.cashUsd),
    marketValueUsd: round2(simulated.marketValueUsd + real.marketValueUsd),
    totalEquityUsd: round2(simulated.totalEquityUsd + real.totalEquityUsd),
    unrealizedPnlUsd: round2(simulated.unrealizedPnlUsd + real.unrealizedPnlUsd),
    realizedPnlUsd: round2(simulated.realizedPnlUsd + real.realizedPnlUsd),
    totalFeesUsd: round2(simulated.totalFeesUsd + real.totalFeesUsd),
  };

  return { holdings, simulated, real, combined };
}
