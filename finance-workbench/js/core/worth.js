// 净资产快照：账户余额 + 全部投资组合市值。总览和净资产页共用，保证两处数字一致。
import { useMemo } from '../vendor/preact.js';
import { netWorth, netWorthSeries } from '../lib/ledger.js';
import { holdings } from './holdings.js';
import { portfolioCurve } from './curve.js';
import { store, useCollection, useDoc } from './store.js';
import { useTick } from './market.js';
import { fx } from './fx.js';
import { today } from './format.js';

const baseOf = base => base ?? store.getDoc('prefs').currency ?? 'CNY';
export const toBase = base => (x, ccy) => fx.convert(x, ccy || base, base);

/** {assets, liabilities, net, byKind, accounts, base}。投资组合合并成一行，关联账户不重复计算 */
export function worth(base, date = today()) {
  const ccy = baseOf(base);
  const invested = store.all('transactions').length ? holdings('all', ccy).total : undefined;
  return { base: ccy, invested: invested ?? 0, ...netWorth({ accounts: store.all('accounts'), entries: store.all('entries'), convert: toBase(ccy), investValue: invested, asOf: date }) };
}

/** 最近 months 个月末的净资产，投资部分用组合当日市值 */
export function worthSeries(months = 12, base) {
  const ccy = baseOf(base);
  const curve = store.all('transactions').length ? portfolioCurve('all', ccy) : [];
  const at = new Map(curve.map(p => [p.date, p.value]));
  const investValue = curve.length ? date => at.get(date) ?? (date < curve[0].date ? 0 : curve[curve.length - 1].value) : undefined;
  return netWorthSeries({ accounts: store.all('accounts'), entries: store.all('entries'), convert: toBase(ccy), investValue, months });
}

const useInputs = () => [useCollection('accounts'), useCollection('entries'), useCollection('transactions'), useCollection('portfolios'), useCollection('instruments'), useDoc('prefs')[0]];
export function useWorth(base) {
  const tick = useTick(5000);
  const deps = useInputs();
  return useMemo(() => worth(base), [base, tick, ...deps]);
}
export function useWorthSeries(months = 12, base) {
  const tick = useTick(60000);
  const deps = useInputs();
  return useMemo(() => worthSeries(months, base), [months, base, tick, ...deps]);
}
