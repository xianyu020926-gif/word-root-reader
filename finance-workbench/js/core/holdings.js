// 组合快照：把交易记录、实时价格、汇率合成一份持仓，首页、组合、风险、优化、净资产共用。
import { useMemo } from '../vendor/preact.js';
import { positions } from '../lib/portfolio.js';
import { market, useTick } from './market.js';
import { store, useCollection, useDoc } from './store.js';
import { fx } from './fx.js';

const calcCache = new Map();
function ledger(txs, key, method) {
  const hit = calcCache.get(key);
  if (hit?.txs === txs && hit.method === method) return hit.out;
  const mine = key === 'all' ? txs : txs.filter(t => t.portfolioId === key);
  const out = positions(mine, { method });
  calcCache.set(key, { txs, method, out });
  return out;
}

/** 非 Hook 版本，按当前时刻的价格计算 */
export function holdings(portfolioId = 'all', baseCcy) {
  const list = store.all('portfolios');
  const portfolio = list.find(p => p.id === portfolioId) ?? null;
  const base = baseCcy ?? portfolio?.currency ?? store.getDoc('prefs').currency ?? 'CNY';
  const { list: pos, cash, closed } = ledger(store.all('transactions'), portfolio ? portfolio.id : 'all', portfolio?.method ?? 'avg');

  let marketValue = 0, prevValue = 0, unrealized = 0, realized = 0, dividends = 0, invested = 0;
  const rows = pos.map(p => {
    const inst = market.get(p.symbol);
    const q = market.quote(p.symbol);
    const k = fx.rate(p.currency, base);
    const price = Number.isFinite(q.price) ? q.price : p.avgCost;
    const prev = Number.isFinite(q.prevClose) ? q.prevClose : price;
    const mv = p.qty * price * k;
    const cost = p.cost * k;
    const row = {
      symbol: p.symbol, name: inst?.name ?? p.symbol, type: inst?.type ?? 'custom', sector: inst?.sector || '', currency: p.currency, source: q.source,
      qty: p.qty, avgCost: p.avgCost, price, priced: Number.isFinite(q.price), marketValue: mv, cost,
      unrealized: mv - cost, unrealizedPct: cost ? (mv - cost) / Math.abs(cost) : NaN,
      dayChange: p.qty * (price - prev) * k, dayPct: prev ? price / prev - 1 : NaN,
      realized: p.realized * k, dividends: p.dividends * k, first: p.first,
    };
    marketValue += mv;
    prevValue += p.qty * prev * k;
    unrealized += row.unrealized;
    realized += row.realized;
    dividends += row.dividends;
    invested += cost;
    return row;
  });
  const cashTotal = Object.entries(cash).reduce((a, [c, x]) => a + fx.convert(x, c, base), 0);
  const total = marketValue + cashTotal;
  const open = rows.filter(r => Math.abs(r.qty) > 1e-9).map(r => ({ ...r, weight: total ? r.marketValue / total : 0 })).sort((a, b) => b.marketValue - a.marketValue);
  const dayChange = marketValue - prevValue;
  return {
    portfolio, base, positions: open, all: rows, closed, cash: cashTotal, cashByCcy: cash, marketValue, total,
    dayChange, dayPct: total - dayChange ? dayChange / (total - dayChange) : NaN,
    unrealized, realized, dividends, invested,
  };
}

export function useHoldings(portfolioId = 'all') {
  const tick = useTick();
  const txs = useCollection('transactions');
  const pfs = useCollection('portfolios');
  const inst = useCollection('instruments');
  const [prefs] = useDoc('prefs');
  return useMemo(() => holdings(portfolioId), [portfolioId, tick, txs, pfs, inst, prefs]);
}
