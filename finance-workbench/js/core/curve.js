// 组合净值曲线与历史价格查询，总览、投资组合、净资产共用。
import { useMemo } from '../vendor/preact.js';
import { equityCurve } from '../lib/portfolio.js';
import { market, useTick } from './market.js';
import { store, useCollection, useDoc } from './store.js';
import { fx } from './fx.js';
import { today } from './format.js';

const DAY = 86400000;
const FRESH = 30000;
const series = new Map(); // symbol → {at, t, c}

function closes(symbol) {
  const hit = series.get(symbol);
  const now = Date.now();
  if (hit && now - hit.at < FRESH) return hit;
  const s = { at: now, ...market.closes(symbol) };
  series.set(symbol, s);
  return s;
}

/** 某个自然日的收盘价；当天没有报价时取之前最近一个，早于首日返回 NaN */
export function priceAt(symbol, date) {
  const { t, c } = closes(symbol);
  if (!t.length) return NaN;
  const at = Date.parse(`${date}T00:00:00Z`);
  // 连续交易的品种可以直接定位，其余二分
  const guess = Math.round((at - t[0]) / DAY);
  if (t[guess] === at) return c[guess];
  if (at < t[0]) return NaN;
  let lo = 0, hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return c[lo];
}

const cache = new Map();
/** 逐日净值 [{date, value, flow, invested, …}]，30 秒内重复调用直接复用 */
export function portfolioCurve(portfolioId = 'all', base) {
  const portfolio = store.all('portfolios').find(p => p.id === portfolioId);
  const ccy = base ?? portfolio?.currency ?? store.getDoc('prefs').currency ?? 'CNY';
  const txs = store.all('transactions');
  const key = `${portfolioId}|${ccy}`;
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && hit.txs === txs && hit.rates === store.getDoc('prefs').fx && hit.inst === store.all('instruments') && now - hit.at < FRESH) return hit.curve;
  const mine = portfolio ? txs.filter(t => t.portfolioId === portfolio.id) : txs;
  const curve = equityCurve(mine, { priceAt, convert: fx.convert, base: ccy, to: today(), method: portfolio?.method ?? 'avg' });
  cache.set(key, { txs, rates: store.getDoc('prefs').fx, inst: store.all('instruments'), at: now, curve });
  return curve;
}

export function useCurve(portfolioId = 'all', base) {
  const tick = useTick(FRESH);
  const txs = useCollection('transactions');
  const pfs = useCollection('portfolios');
  const inst = useCollection('instruments');
  const [prefs] = useDoc('prefs');
  return useMemo(() => portfolioCurve(portfolioId, base), [portfolioId, base, tick, txs, pfs, inst, prefs]);
}
