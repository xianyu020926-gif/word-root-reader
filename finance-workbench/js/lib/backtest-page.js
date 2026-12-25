// 策略回测页的纯计算：取样区间、仓位换算、分段指标、参数范围与邻域、组合轮动。
import { barsPerYear } from './stats.js';
import { hv } from './indicators.js';
import { perf } from './perf.js';
import { tradeStats } from './backtest.js';

const isNum = Number.isFinite;
const DAY = 86400000;
const dayMs = s => Date.parse(`${s}T00:00:00Z`);

// ───────────────────────── 区间与仓位 ─────────────────────────

/** 区间预设（all、5y…）或 custom 的起止日 → [首下标, 末下标]，没有数据时是 [0, -1]。 */
export function pickRange(times, { range = 'all', from, to } = {}) {
  const n = times.length;
  let a = 0, b = n - 1;
  const years = /^(\d+)y$/.exec(range);
  if (years && n) {
    const d = new Date(times[n - 1]);
    d.setUTCFullYear(d.getUTCFullYear() - +years[1]);
    a = times.findIndex(t => t >= d.getTime());
  } else if (range === 'custom') {
    if (from) { a = times.findIndex(t => t >= dayMs(from)); if (a < 0) a = n; }
    if (to) b = times.findLastIndex(t => t <= dayMs(to));
  }
  return a <= b ? [a, b] : [0, -1];
}

/** 样本外首根的下标；share 为 0 时返回 n，表示没有样本外。 */
export const splitIndex = (n, share) => (share > 0 && n > 1 ? Math.min(n - 1, Math.max(1, Math.round(n * (1 - share)))) : n);

/** 目标波动率仓位：信号 × min(1, 目标波动 ÷ 近期波动)。信号不变时，仓位变化超过 band 才调。 */
export function volSize(target, bars, { vol, n = 20, band = 0.1, ppy = barsPerYear(bars) }) {
  const s = hv(bars.map(b => b.c), n, ppy);
  let signal = 0, w = 0;
  return target.map((t, i) => {
    if (!t || !isNum(t)) { signal = w = 0; return 0; }
    if (!isNum(s[i])) return w;
    const next = t * (s[i] > 0 ? Math.min(1, vol / s[i]) : 1);
    if (t !== signal || !w || Math.abs(next - w) > band * Math.abs(t)) { signal = t; w = next; }
    return w;
  });
}

// ───────────────────────── 指标 ─────────────────────────

/** 分段指标。a…b 是结果里的下标（含两端），以前一根的净值为基数；交易按平仓时间归段。 */
export function segment(result, a, b, { rf = 0, ppy } = {}) {
  const cut = x => x.slice(Math.max(0, a - 1), b + 1), held = result.qty.slice(a, b + 1);
  const base = perf(cut(result.equity), cut(result.times), { rf, bench: cut(result.bench), ppy });
  return {
    ...base, periodWinRate: base.winRate, ...tradeStats(result.trades.filter(t => t.exitIndex >= a && t.exitIndex <= b)),
    exposure: held.filter(Boolean).length / held.length,
  };
}

/** 每笔交易对净值的影响（盈亏 ÷ 平仓前净值），依次连乘等于期末净值 ÷ 本金。 */
export function tradeReturns(trades, capital) {
  let worth = capital;
  return trades.map(t => { const r = t.pnl / worth; worth += t.pnl; return r; });
}

/** 按 key 分组统计交易：笔数、胜率、平均收益、盈亏合计、平均持有。 */
export function groupTrades(trades, key) {
  const groups = new Map();
  for (const t of trades) { const k = key(t); groups.set(k, [...(groups.get(k) ?? []), t]); }
  return [...groups].map(([name, list]) => ({ name, n: list.length, pnl: list.reduce((s, t) => s + t.pnl, 0), ...tradeStats(list.map(t => ({ ...t, open: false }))) }));
}

// ───────────────────────── 参数范围与邻域 ─────────────────────────

const tidy = x => +x.toFixed(10);
const NICE = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

/** 寻优的默认范围：围绕当前值取十档左右，步长取整齐的数。 */
export function defaultRange(p, value = p.def) {
  const lo = Math.max(p.min, value * 0.4), hi = Math.min(p.max, value > 0 ? value * 2.5 : p.min + (p.max - p.min) / 4);
  const gap = k => Math.abs(Math.log((hi - lo) / 8 / (k * p.step)));
  const step = NICE.reduce((a, k) => (gap(k) < gap(a) ? k : a)) * p.step;
  let min = Math.round(lo / step) * step;
  if (min < p.min) min += step;
  return { min: tidy(min), max: tidy(Math.min(p.max, Math.round(hi / step) * step)), step: tidy(step) };
}

/** 每格与周围一圈的平均，只数有值的格子；自身没有值的格子是 NaN。一维参数传单行。 */
export function neighborMean(grid) {
  return grid.map((row, r) => row.map((v, c) => {
    if (!isNum(v)) return NaN;
    let sum = 0, n = 0;
    for (let i = r - 1; i <= r + 1; i++) for (let j = c - 1; j <= c + 1; j++) if (isNum(grid[i]?.[j])) { sum += grid[i][j]; n++; }
    return sum / n;
  }));
}

/** 最大的一格 → {r, c, v}，全都没有值时为 null。 */
export function bestCell(grid) {
  let best = null;
  grid.forEach((row, r) => row.forEach((v, c) => { if (isNum(v) && !(v <= best?.v)) best = { r, c, v }; }));
  return best;
}

// ───────────────────────── 组合轮动 ─────────────────────────

const monthNo = t => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
const PERIOD = { week: t => Math.floor((t / DAY + 3) / 7), month: monthNo, quarter: t => Math.floor(monthNo(t) / 3) };

/** 发出调仓信号的下标：起始根，以及之后每周、每月、每季的最后一根。末根之后没有成交机会，不算。 */
export function rebalanceDays(times, every, start = 0) {
  const key = PERIOD[every], last = times.length - 1, out = start < last ? [start] : [];
  for (let i = start + 1; i < last; i++) if (key(times[i]) !== key(times[i + 1])) out.push(i);
  return out;
}

/**
 * 动量轮动的调仓计划 [{i, weights, picks, ranks}]。动量是截至 skip 根之前、lookback 根的涨幅。
 * 持有前 top 名，每名占 1/top；absolute 要求动量跑赢现金，没跑赢或数据不够的名额留给现金（cash 是现金替代标的）。
 */
export function momentumPlan({ times, close, symbols, lookback = 120, skip = 0, top = 3, every = 'month', absolute = true, cash = null, cashRate = 0, start = 0, ppy = barsPerYear(times) }) {
  const mom = (s, i) => close[s][i - skip] / close[s][i - skip - lookback] - 1;
  const idleReturn = Math.pow(1 + cashRate, lookback / ppy) - 1;
  return rebalanceDays(times, every, start).map(i => {
    const ranks = symbols.filter(s => s !== cash).map(symbol => ({ symbol, mom: mom(symbol, i) })).filter(x => isNum(x.mom)).sort((a, b) => b.mom - a.mom);
    const bar = !absolute ? -Infinity : cash ? mom(cash, i) : idleReturn;
    const picks = ranks.slice(0, top).filter(x => x.mom > bar);
    const weights = Object.fromEntries(picks.map(x => [x.symbol, 1 / top]));
    if (cash && picks.length < top) weights[cash] = 1 - picks.length / top;
    return { i, weights, picks, ranks };
  });
}

const evenly = symbols => Object.fromEntries(symbols.map(s => [s, 1 / symbols.length]));
/** 等权再平衡；every 不填时只在起点买入一次，之后不动。 */
export const equalPlan = ({ times, symbols, every, start = 0 }) => (every ? rebalanceDays(times, every, start) : [start]).map(i => ({ i, weights: evenly(symbols) }));

/**
 * 按计划调仓。信号在第 i 根收盘给出，第 i+1 根收盘成交；权重不足 1 的部分是现金，按 cashRate 计息。
 * cost 是单边成本率，买卖都收，从净值里扣，所以调仓后各标的正好是目标权重。
 */
export function simulate({ times, close, plan, start = 0, capital = 100000, cost = 0, cashRate = 0, ppy = barsPerYear(times) }) {
  const grow = Math.pow(1 + cashRate, 1 / ppy), out = { equity: [], times: times.slice(start), fills: [], idle: 0 };
  let cash = capital, units = [], next = 0;
  for (let i = start; i < times.length; i++) {
    if (i > start) cash *= grow;
    let worth = units.reduce((s, [k, u]) => s + u * close[k][i], cash);
    if (plan[next]?.i === i - 1) {
      const { weights } = plan[next++], held = new Map(units.map(([k, u]) => [k, u * close[k][i]])), keys = new Set([...held.keys(), ...Object.keys(weights)]);
      const traded = w => [...keys].reduce((s, k) => s + Math.abs((weights[k] ?? 0) * w - (held.get(k) ?? 0)), 0);
      let after = worth;
      for (let k = 0; k < 40; k++) after = worth - cost * traded(after);
      units = Object.entries(weights).filter(([, w]) => w > 0).map(([k, w]) => [k, w * after / close[k][i]]);
      cash = after * (1 - units.reduce((s, [k]) => s + weights[k], 0));
      out.fills.push({ i, signal: i - 1, traded: traded(after), cost: worth - after, before: worth, after });
      worth = after;
    }
    out.idle += Math.max(0, cash) / worth / (times.length - start);
    out.equity.push(worth);
  }
  const years = (times.at(-1) - times[start]) / (365.2425 * DAY), sum = k => out.fills.reduce((s, f) => s + f[k], 0);
  return { ...out, turnover: sum('traded') / (out.equity.reduce((s, v) => s + v, 0) / out.equity.length) / years, costs: sum('cost') };
}
