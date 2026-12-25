// 行情中心的股票快照。日线和财务每分钟取一次，现价每 8 秒取一次；市值、成交额折成人民币，单位亿元。
import { useMemo } from '../../vendor/preact.js';
import { market, useTick } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { REGION, baseline, snapshot } from '../../lib/markets.js';

export const ALL = '全部';
export const REGIONS = [...Object.values(REGION), ALL];
export const simStocks = () => market.list({ type: 'stock', source: 'sim' });

export function useBoard(region) {
  const slow = useTick(60000), quick = useTick(8000);
  const base = useMemo(() => simStocks().map(i => {
    const f = market.fundamentals(i.symbol), k = fx.rate(i.currency, 'CNY');
    return { symbol: i.symbol, name: i.name, sector: i.sector, region: REGION[i.currency], k, pe: f.pe, earn: f.netIncome * k, shares: f.shares, b: baseline(market.bars(i.symbol, '1d', { count: 400 })) };
  }), [slow]);
  const rows = useMemo(() => base.map(({ b, ...r }) => {
    const q = market.quote(r.symbol);
    return { ...r, ...snapshot(b, q), price: q.price, cap: q.price * r.shares * r.k, amount: (q.turnover * r.k) / 1e8 };
  }), [base, quick]);
  return useMemo(() => (region === ALL ? rows : rows.filter(r => r.region === region)), [rows, region]);
}
