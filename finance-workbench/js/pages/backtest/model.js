// 回测页的计算入口：把界面设置变成 K 线、目标仓位和回测结果。
import { SECTORS, barLabel, market } from '../../core/market.js';
import { feePreset, marketOf } from '../../core/fees.js';
import { store } from '../../core/store.js';
import { fmt } from '../../core/format.js';
import { barsPerYear } from '../../lib/stats.js';
import { STRATEGIES, defaultParams, run } from '../../lib/backtest.js';
import { pickRange, splitIndex, volSize } from '../../lib/backtest-page.js';
import { EXTRA, ruleStrategy, withNumbers } from '../../lib/backtest-page-rules.js';

export const DEFAULTS = {
  symbol: 'H.SPX', interval: '1d', range: 'all', from: '', to: '', oos: 0.3,
  mode: 'builtin', key: 'smaCross', params: {}, kind: 'rules',
  code: { entry: 'cross(ma(10), ma(30))', exit: 'crossdown(ma(10), ma(30))', shortEntry: '', shortExit: '', target: 'close > ma(200)' },
  capital: 100000, fee: null, slip: 0.0005, exec: 'nextOpen', sizing: 'full', size: 0.5, vol: 0.15,
  short: false, stop: 0, takeProfit: 0, trail: 0, rf: 0, savedId: null,
};
export const day = t => barLabel(t, '1d');
const n2 = v => fmt.num(v, 2), p1 = v => fmt.pct(v, 1), s1 = v => fmt.spct(v, 1);
export const METRICS = {
  sharpe: { label: '夏普', fmt: n2 }, sortino: { label: '索提诺', fmt: n2 }, calmar: { label: '卡玛', fmt: n2 }, cagr: { label: '年化收益', fmt: s1 },
  maxDD: { label: '最大回撤', fmt: p1 }, profitFactor: { label: '利润因子', fmt: n2 }, winRate: { label: '胜率', fmt: p1 },
};

// dca、grid 从区间第一根起算；passive 的几种本来就很少平仓，不提示交易太少
const FROM_START = ['dca', 'grid'], PASSIVE = ['dca', 'buyHold', 'volTarget'];
export const ALL = [...STRATEGIES, ...EXTRA].map(s => ({ ...s, fromStart: FROM_START.includes(s.key), passive: PASSIVE.includes(s.key) }));

export function strategyOf(set) {
  const s = set.mode === 'formula' ? ruleStrategy(set.kind, set.code) : ALL.find(x => x.key === set.key) ?? ALL[0];
  return { ...s, values: { ...defaultParams(s), ...(set.mode === 'formula' ? {} : set.params?.[s.key]) } };
}
export const paramText = (strat, params, keys) => strat.params.filter(p => !keys || keys.includes(p.key)).map(p => `${p.label}${strat.key === 'formula' ? ' 改为' : ''} ${params[p.key]}`).join('，');
/** 采用一组参数：内置策略改滑块，公式策略改公式里的数字 */
export const applyParams = (set, params) => (set.mode === 'formula' ? { code: withNumbers(set.kind, set.code, params) } : { params: { ...set.params, [set.key]: { ...set.params[set.key], ...params } } });

/** 已收盘的 K 线。模拟市场最后一根还在走，不能拿来算信号 */
export function closedBars(symbol, interval = '1d') {
  const bars = market.bars(symbol, interval);
  return market.get(symbol)?.source === 'sim' ? bars.slice(0, -1) : bars;
}
/** 单边费率：佣金加规费，印花税按买卖各半摊 */
export function defaultFee(inst) {
  const real = { ...inst, type: inst?.kind ?? inst?.type }, p = feePreset(marketOf(real));
  return +(p.rate + (real.type === 'index' || real.type === 'etf' ? 0 : p.other + (p.stampBuy + p.stampSell) / 2)).toFixed(8);
}

/** 设置 → {inst, all, bars, strat, options, targetOf, result, split…}；做不了时带 problem */
export function prepare(set) {
  const inst = market.get(set.symbol);
  if (!inst) return { set, problem: 'missing' };
  const all = closedBars(set.symbol, set.interval), [from, to] = pickRange(all.map(b => b.t), set), bars = all.slice(from, to + 1), n = bars.length;
  const base = { set, inst, all, bars, n, latest: to === all.length - 1 };
  if (n < 30) return { ...base, problem: 'short' };
  let strat;
  try { strat = strategyOf(set); } catch (error) { return { ...base, problem: 'formula', error }; }
  const ppy = barsPerYear(bars), shape = (w, list) => (set.sizing === 'vol' ? volSize(w, list, { vol: set.vol, ppy }) : w);
  // 指标用区间之前的数据预热，再截取区间
  const targetOf = params => (strat.fromStart ? shape(strat.signal(bars, params), bars) : shape(strat.signal(all, params), all).slice(from, to + 1));
  const options = {
    capital: set.capital, fee: set.fee ?? defaultFee(inst), slip: set.slip, exec: set.exec, stop: set.stop, takeProfit: set.takeProfit, trail: set.trail,
    short: set.short, size: set.sizing === 'fixed' ? set.size : 1, rf: set.rf, ppy,
  };
  return {
    ...base, strat, ppy, options, targetOf, split: splitIndex(n, set.oos), result: run({ ...options, bars, target: targetOf(strat.values) }),
    flat: bars.every(b => b.o === b.c && b.h === b.c && b.l === b.c), hasVolume: bars.some(b => b.v > 0),
  };
}

export function warnings({ result, strat, set, inst, flat, hasVolume }) {
  const closed = result.metrics.trades, out = [];
  if (strat.valid && !strat.valid(strat.values)) out.push('参数的大小顺序不对（例如短周期应小于长周期），结果没有意义。');
  if (strat.volume && !hasVolume) out.push('这个序列没有成交量，量价类条件不会产生有效信号。');
  if (!result.trades.length) out.push('这段数据里没有产生交易。可以放宽条件，或换一段更长的区间。');
  else if (closed < 30 && !strat.passive) out.push(`只有 ${closed} 笔已平仓交易。少于 30 笔时，胜率和盈亏比的偶然性很大。`);
  if (set.exec === 'close') out.push('当日收盘成交假设看到收盘价的同时就能按它成交，结果偏乐观。');
  else if (flat) out.push(`这个序列只有收盘价，信号按下一根的收盘价成交${set.stop || set.takeProfit || set.trail ? '，止损止盈也只按收盘价判断' : ''}。`);
  if (inst.source === 'sim') out.push('模拟行情由程序生成，这里的好坏不能说明策略在真实市场有效。');
  return out;
}

/* ---------- 保存的策略 ---------- */
const KEEP = ['short', 'stop', 'takeProfit', 'trail', 'sizing', 'size', 'vol'];
export const toSaved = (name, set) => ({
  name, kind: set.mode === 'formula' ? set.kind : set.key, params: set.mode === 'formula' ? {} : strategyOf(set).values,
  ...(set.mode === 'formula' ? { code: set.code } : {}), extra: Object.fromEntries(KEEP.map(k => [k, set[k]])),
});
export const fromSaved = (item, set) => ({
  ...item.extra, savedId: item.id,
  ...(item.code ? { mode: 'formula', kind: item.kind, code: { ...DEFAULTS.code, ...item.code } } : { mode: 'builtin', key: item.kind, params: { ...set.params, [item.kind]: item.params } }),
});

/* ---------- 标的分组 ---------- */
const historyOf = kind => () => market.list({ type: 'history' }).filter(i => i.kind === kind && !i.ohlc).map(i => i.symbol);
export function symbolGroups() {
  const sim = (type, extra) => () => market.list({ type, source: 'sim' }).filter(i => !extra || extra(i)).map(i => i.symbol);
  return [
    { value: 'h:stock', label: '美股大盘股（真实历史）', pick: historyOf('stock'), survivor: true },
    { value: 'h:etf', label: '因子 ETF（真实历史）', pick: historyOf('etf') },
    { value: 'h:fx', label: '外汇（真实历史）', pick: historyOf('fx') },
    { value: 'assets', label: '大类资产（模拟）', pick: () => ['IDX300', 'HKIDX', 'USX500', 'JPX225', 'XAU', 'WTIC', 'COPPR', 'BTC', 'ETFBND'] },
    { value: 'index', label: '各地指数（模拟）', pick: sim('index') },
    ...SECTORS.map(s => ({ value: `s:${s}`, label: `${s}（模拟）`, pick: sim('stock', i => i.sector === s) })),
    ...store.all('watchlists').map(w => ({ value: `w:${w.id}`, label: `自选：${w.name}`, pick: () => w.symbols.filter(s => market.get(s) && market.get(s).type !== 'rate') })),
  ];
}
