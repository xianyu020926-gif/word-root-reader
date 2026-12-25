// 风险分析与组合优化共用的纯计算：对齐行情、一组权重的风险数字、回归、聚类排序、变现天数、情景叠加与历史重放。
import { corrMatrix, cov, covMatrix, cumulate, drawdown, matInv, mean, std, variance } from './stats.js';
import { SCENARIOS, cvarHist, portfolioReturns, stress, varHist } from './risk.js';

const DAY = 86400000;
const isNum = Number.isFinite;
const sum = a => a.reduce((x, y) => x + y, 0);

/* ---------- 行情对齐 ---------- */

/**
 * 多条日线按日期取交集。list:[{t,c}]，t 升序；早于 from 的不看。
 * 有效天数不足 min 的先剔除；交集仍不足时，再逐个去掉让样本缩得最短的。
 * @returns {{t, close, used, dropped}} used、dropped 是 list 的下标
 */
export function alignSeries(list, { from = -Infinity, min = 60 } = {}) {
  const maps = list.map(s => {
    const m = new Map();
    for (let i = 0; i < s.t.length; i++) if (s.t[i] >= from && s.c[i] > 0) m.set(s.t[i], s.c[i]);
    return m;
  });
  const common = ids => {
    if (!ids.length) return [];
    const small = ids.reduce((a, b) => (maps[b].size < maps[a].size ? b : a));
    return [...maps[small].keys()].filter(t => ids.every(i => maps[i].has(t)));
  };
  let used = maps.flatMap((m, i) => (m.size >= min ? [i] : []));
  let t = common(used);
  while (t.length < min && used.length > 1) {
    const worst = used.map(i => ({ i, n: common(used.filter(j => j !== i)).length })).reduce((a, b) => (b.n > a.n ? b : a));
    used = used.filter(i => i !== worst.i);
    t = common(used);
  }
  return { t, close: used.map(i => t.map(x => maps[i].get(x))), used, dropped: list.flatMap((_, i) => (used.includes(i) ? [] : [i])) };
}

/** 每个日期取序列最近一个已知值；没有数据或已停更超过 tail 天时为 NaN */
export function asof(t, s, tail = 10) {
  let j = -1;
  return t.map(x => {
    while (j + 1 < s.t.length && s.t[j + 1] <= x) j++;
    return j >= 0 && x - s.t[j] <= tail * DAY ? s.c[j] : NaN;
  });
}

/* ---------- 一组权重的风险 ---------- */

/** w 合计不足 1 的部分是现金，收益按 0 算。rets 按资产排列，bench 是等长的基准收益 */
export function measure(w, { rets, bench, ppy = 365, cov: sigma = covMatrix(rets) }) {
  const r = portfolioReturns(rets, w), root = Math.sqrt(ppy), sd = std(r), nav = cumulate(r), dd = drawdown(nav);
  const alone = sum(w.map((x, i) => Math.abs(x) * Math.sqrt(Math.max(0, sigma[i][i]))));
  const worst = r.reduce((k, x, i) => (x < r[k] ? i : k), 0), end = nav[nav.length - 1];
  return {
    r, nav, dd, vol: sd * root, maxDD: dd.max, worst, worstRet: r[worst] ?? NaN, div: sd > 0 ? alone / sd : NaN,
    var95: varHist(r, 0.95), cvar95: cvarHist(r, 0.95), var99: varHist(r, 0.99), cvar99: cvarHist(r, 0.99),
    beta: bench ? cov(r, bench) / variance(bench) : NaN, ret: end > 0 ? end ** (ppy / r.length) - 1 : NaN,
  };
}

/** 由超额峰度反推 t 分布自由度（峰度 = 6/(ν−4)），限制在 4.2–30 */
export const tDf = exKurt => (exKurt > 0 ? Math.min(30, Math.max(4.2, 4 + 6 / exKurt)) : 30);

/** 按类别合并风险贡献。rows:[{weight,pct,cvar}] */
export function groupRisk(rows, keyOf) {
  const out = new Map();
  for (const x of rows) {
    const key = keyOf(x), g = out.get(key) ?? { key, name: key, weight: 0, pct: 0, cvar: 0, n: 0 };
    out.set(key, { ...g, weight: g.weight + x.weight, pct: g.pct + x.pct, cvar: g.cvar + x.cvar, n: g.n + 1 });
  }
  return [...out.values()].sort((a, b) => b.pct - a.pct);
}

/* ---------- 相关性 ---------- */

/** 两两相关系数的简单平均 */
export function avgCorr(m) {
  let s = 0, k = 0;
  for (let i = 0; i < m.length; i++) for (let j = 0; j < i; j++) if (isNum(m[i][j])) { s += m[i][j]; k++; }
  return k ? s / k : NaN;
}

/** 平均相关：全部日子、基准下跌的日子、基准上涨的日子 */
export function splitCorr(rets, bench) {
  const on = test => avgCorr(corrMatrix(rets.map(r => r.filter((_, i) => test(bench[i])))));
  return { all: avgCorr(corrMatrix(rets)), down: on(x => x < 0), up: on(x => x > 0) };
}

/** 滚动 n 期平均相关，每 step 期取一点 → {at:[末根下标], v:[]} */
export function rollingAvgCorr(rets, n = 90, step = 5) {
  const at = [], v = [], T = rets[0]?.length ?? 0;
  for (let end = T; end >= n; end -= step) {
    at.unshift(end - 1);
    v.unshift(avgCorr(corrMatrix(rets.map(r => r.slice(end - n, end)))));
  }
  return { at, v };
}

/** 平均链接层次聚类（距离 1−ρ）的叶子顺序，让相关高的挨在一起；先后约定与 scipy 相同 */
export function clusterOrder(corr) {
  const n = corr.length;
  let list = corr.map((_, i) => ({ id: i, leaves: [i] }));
  const gap = (a, b) => sum(a.leaves.flatMap(i => b.leaves.map(j => 1 - (isNum(corr[i][j]) ? corr[i][j] : 0)))) / a.leaves.length / b.leaves.length;
  for (let id = n; list.length > 1; id++) {
    let best = Infinity, pair = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const d = gap(list[i], list[j]); if (d < best - 1e-12) { best = d; pair = [list[i], list[j]]; } }
    if (!pair.length) pair = list.slice(0, 2);
    const [a, b] = pair.sort((x, y) => x.id - y.id);
    list = [...list.filter(c => c !== a && c !== b), { id, leaves: [...a.leaves, ...b.leaves] }];
  }
  return list[0]?.leaves ?? [];
}

/* ---------- 因子回归 ---------- */

/**
 * 含截距的多元最小二乘。xs 是各因子序列，含缺失的日子整行剔除。
 * share[j] = bⱼ·cov(xⱼ,y)/var(y)，合计等于 R²，即每个因子解释了多少方差。
 * @returns {{a, tA, b, t, share, r2, adjR2, n, resid}|null}
 */
export function ols(y, xs) {
  const rows = [];
  for (let i = 0; i < y.length; i++) if (isNum(y[i]) && xs.every(x => isNum(x[i]))) rows.push(i);
  const n = rows.length, k = xs.length;
  if (!k || n < k + 3) return null;
  const Y = rows.map(i => y[i]), X = xs.map(x => rows.map(i => x[i])), S = covMatrix(X), inv = matInv(S), c = X.map(x => cov(x, Y)), my = mean(Y), mx = X.map(mean);
  const b = inv.map(r => sum(r.map((v, j) => v * c[j])));
  if (!b.every(isNum)) return null;
  const a = my - sum(b.map((v, j) => v * mx[j]));
  const resid = Y.map((v, i) => v - a - sum(b.map((q, j) => q * X[j][i])));
  const sse = sum(resid.map(e => e * e)), vy = variance(Y), sst = vy * (n - 1), s2 = sse / (n - k - 1);
  const se = b.map((_, j) => Math.sqrt(s2 * inv[j][j] / (n - 1)));
  const lean = sum(inv.map((r, i) => mx[i] * sum(r.map((v, j) => v * mx[j])))) / (n - 1);
  return {
    a, tA: a / Math.sqrt(s2 * (1 / n + lean)), b, t: b.map((v, j) => v / se[j]), share: b.map((v, j) => v * c[j] / vy),
    r2: 1 - sse / sst, adjR2: 1 - sse / (n - k - 1) / vy, n, resid,
  };
}

/* ---------- 流动性 ---------- */

/** 每天只成交日均量的 share，卖完要几天。rows:[{qty, adv}] */
export const daysToSell = (row, share) => (row.adv > 0 && share > 0 ? Math.abs(row.qty) / (row.adv * share) : NaN);

/** d 天内能变现的市值占比；没有成交量数据的不算进来 */
export function soldWithin(rows, d) {
  const known = rows.filter(r => isNum(r.days)), all = sum(known.map(r => Math.abs(r.value)));
  return all > 0 ? sum(known.map(r => Math.abs(r.value) * (r.days > 0 ? Math.min(1, d / r.days) : 1))) / all : NaN;
}

/* ---------- 情景 ---------- */

const RATE_SHOCKS = SCENARIOS.find(s => s.id === 'rates100').shocks;

/** 情景冲击再叠加利率变动 bp：利率部分按内置"利率 +100bp"情景同比例缩放，两部分连乘 */
export function stressWith(positions, shocks, { base, bp = 0 } = {}) {
  const first = stress(positions, shocks, { base });
  if (!bp) return first;
  const rate = stress(positions, Object.fromEntries(Object.entries(RATE_SHOCKS).map(([k, v]) => [k, v * bp / 100])), { base });
  const items = first.items.map((x, i) => {
    const shock = (1 + x.shock) * (1 + rate.items[i].shock) - 1;
    return { ...x, shock, pnl: x.value * shock, after: x.value * (1 + shock), by: x.by === 'none' && rate.items[i].by !== 'none' ? 'rate' : x.by };
  });
  const total = sum(items.map(x => x.pnl)), size = sum(items.map(x => x.value));
  return { total, pct: size > 0 ? total / size : NaN, items };
}

/** 情景里真正作用到这些持仓的键，和每个键覆盖的持仓数 */
export function activeShocks(positions, shocks) {
  const has = k => isNum(shocks[k]), keys = new Map(), hit = k => keys.set(k, (keys.get(k) ?? 0) + 1);
  for (const p of positions) {
    const key = [p.symbol, p.sector, p.type].find(k => k && has(k)) ?? (['index', 'etf', 'custom', 'history'].includes(p.type) && has('stock') ? 'stock' : null);
    if (key) hit(key);
    if (has(`ccy:${p.currency}`)) hit(`ccy:${p.currency}`);
  }
  return keys;
}

/**
 * 历史情景重放：按 weights 买入持有，paths[i] 是第 i 个资产在情景里的逐日收益（真实行情，或 beta × 大盘），现金不动。
 * @returns {{nav: number[], gain: number[]}} nav 从 1 起步；gain 是各资产对最终净值的贡献
 */
export function replay(weights, paths) {
  const v = [...weights], cash = 1 - sum(weights), nav = [1], len = paths.length ? Math.min(...paths.map(p => p.length)) : 0;
  for (let t = 0; t < len; t++) {
    for (let i = 0; i < v.length; i++) v[i] *= Math.max(0, 1 + (isNum(paths[i][t]) ? paths[i][t] : 0));
    nav.push(cash + sum(v));
  }
  return { nav, gain: v.map((x, i) => x - weights[i]) };
}
