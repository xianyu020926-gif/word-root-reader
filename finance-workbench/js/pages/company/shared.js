import { market } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { fmt } from '../../core/format.js';
import { median } from '../../lib/company.js';

export const show = (v, f) => (!Number.isFinite(v) ? '—' : f === 'pct' ? fmt.pct(v, 1) : f === 'x' ? fmt.num(v, 2) : f === 'days' ? `${fmt.num(v, 0)} 天` : f === 'mult' ? `${fmt.num(v, 1)} 倍` : fmt.num(v, Math.abs(v) >= 100 ? 0 : 2));
export const yi = v => (Number.isFinite(v) ? (Math.abs(v) >= 1e4 ? `${fmt.num(v / 1e4, 2)} 万亿` : `${fmt.num(v, Math.abs(v) >= 100 ? 0 : 1)} 亿`) : '—');
export const capCny = f => fx.convert(f.marketCap, f.currency, 'CNY');
/** 同行：先取同行业，不足 3 家时补充利润率和增速相近的公司 */
export function peersOf(symbol, extra = []) {
  const me = market.get(symbol), all = market.list({ type: 'stock' }).filter(i => i.source === 'sim' && i.symbol !== symbol), fin = market.fundamentals(symbol)?.financial;
  const same = all.filter(i => i.sector === me.sector), have = new Set(same.map(i => i.symbol));
  if (same.length < 3) {
    const f = market.fundamentals(symbol), near = all.filter(i => !have.has(i.symbol)).map(i => ({ i, g: market.fundamentals(i.symbol) })).filter(x => x.g.financial === fin).map(x => ({ i: x.i, d: Math.abs(x.g.netMargin - f.netMargin) * 2 + Math.abs(x.g.revGrowth - f.revGrowth) + Math.abs(x.g.roe - f.roe) })).sort((a, b) => a.d - b.d);
    same.push(...near.slice(0, 4 - same.length).map(x => x.i));
  }
  for (const s of extra) if (s !== symbol && !same.some(i => i.symbol === s) && market.get(s)) same.push(market.get(s));
  return same.map(i => ({ symbol: i.symbol, name: i.name, sector: i.sector, currency: i.currency, ...market.fundamentals(i.symbol), cap: capCny(market.fundamentals(i.symbol)), pct: market.quote(i.symbol).pct }));
}
export const medians = list => Object.fromEntries(['pe', 'pb', 'ps', 'evEbitda', 'dividendYield', 'roe', 'netMargin', 'grossMargin', 'revGrowth', 'profitGrowth', 'debtRatio'].map(k => [k, median(list.map(p => p[k]))]));
