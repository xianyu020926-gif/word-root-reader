// 对比与相关性的计算：对齐、相关、回归、季节性、配对、分布。价格为升序收盘价，t 是 UTC 零点毫秒。
import { adf, corr, corrMatrix, halfLife, linreg, mean, median, normCdf, normInv, returns, std } from './stats.js';
import { monthlyReturns, yearlyReturns } from './perf.js';

const DAY = 86400000, ok = Number.isFinite;
export const RANGES = [
  { id: '1m', label: '1 月' }, { id: '3m', label: '3 月' }, { id: '6m', label: '6 月' }, { id: 'ytd', label: '今年' }, { id: '1y', label: '1 年' },
  { id: '3y', label: '3 年' }, { id: '5y', label: '5 年' }, { id: 'all', label: '全部' }, { id: 'custom', label: '自定义' },
];

/* ---------- 对齐 ---------- */
/** 多条 {t, c} 按日期取交集，任何一条缺价的日期整行去掉 → {t, c:[…]} */
export function align(series) {
  const at = series.map(() => 0), t = [], c = series.map(() => []);
  scan: for (let i = 0; i < (series[0]?.t.length ?? 0); i++) {
    const x = series[0].t[i];
    at[0] = i;
    for (let k = 1; k < series.length; k++) {
      const s = series[k].t;
      while (at[k] < s.length && s[at[k]] < x) at[k]++;
      if (at[k] >= s.length) break scan;
      if (s[at[k]] !== x) continue scan;
    }
    if (!series.every((s, k) => ok(s.c[at[k]]))) continue;
    t.push(x);
    series.forEach((s, k) => c[k].push(s.c[at[k]]));
  }
  return { t, c };
}
/** 预设区间的基准日：从最后一个共同交易日往回数 */
export function rangeFrom(id, end) {
  const d = new Date(end), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const k = { '1m': 1, '3m': 3, '6m': 6, '1y': 12, '3y': 36, '5y': 60 }[id];
  if (id === 'ytd') return Date.UTC(y, 0, 0);
  return k ? Date.UTC(y, m - k, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m - k + 1, 0)).getUTCDate())) : -Infinity;
}
/** 截取区间。起点取基准日当天或之前最近的一根，这样区间收益从基准日收盘算起 */
export function clip({ t, c }, from, to = Infinity) {
  let a = 0, b = t.length;
  while (a + 1 < t.length && t[a + 1] <= from) a++;
  while (b > a && t[b - 1] > to) b--;
  return { t: t.slice(a, b), c: c.map(x => x.slice(a, b)) };
}
/** 每周最后一根（周一为一周的开始） */
export function weekly({ t, c }) {
  const week = x => Math.floor((x / DAY + 3) / 7);
  const keep = t.map((_, i) => i).filter(i => i === t.length - 1 || week(t[i]) !== week(t[i + 1]));
  return { t: keep.map(i => t[i]), c: c.map(x => keep.map(i => x[i])) };
}

/* ---------- 相关与回归 ---------- */
export function ranks(x) {
  const order = Array.from(x, (v, i) => [v, i]).sort((a, b) => a[0] - b[0]), out = new Array(order.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}
export const corrTable = (rets, method = 'pearson') => corrMatrix(method === 'spearman' ? rets.map(ranks) : rets);
/** 相关矩阵的概括：两两平均，以及最高、最低的一对 */
export function matrixSummary(m) {
  const pairs = m.flatMap((row, i) => row.map((v, j) => ({ i, j, v })).filter(p => p.j > i && ok(p.v))).sort((a, b) => b.v - a.v);
  return { avg: mean(pairs.map(p => p.v)), top: pairs[0], low: pairs[pairs.length - 1], each: m.map((row, i) => mean(row.filter((_, j) => j !== i))) };
}
/** y 对 x 的回归。alphaYear、residYear 按 ppy 年化；betaUp、betaDown 分别只用 x 上涨、下跌的日子 */
export function regress(x, y, ppy = 252) {
  const f = linreg(x, y);
  const side = s => { const at = x.map((_, i) => i).filter(i => x[i] * s > 0); return linreg(at.map(i => x[i]), at.map(i => y[i])).b; };
  return { ...f, corr: corr(x, y), alphaYear: f.a * ppy, residYear: f.s * Math.sqrt(ppy), betaUp: side(1), betaDown: side(-1) };
}

/* ---------- 季节性 ---------- */
const dayOf = t => new Date(t).getUTCDay();
/** 首月没有上月末的基数，末月可能没走完：两者照样画出来，但不计入各月平均 */
export function seasonality({ t, c }) {
  const list = monthlyReturns(c, t), all = yearlyReturns(c, t);
  const weekends = t.some(x => dayOf(x) === 0 || dayOf(x) === 6);
  let next = t[t.length - 1] + DAY;
  while (!weekends && (dayOf(next) === 0 || dayOf(next) === 6)) next += DAY;
  const done = new Date(next).getUTCMonth() !== new Date(t[t.length - 1]).getUTCMonth();
  const good = list.filter((_, i) => i > 0 && (i < list.length - 1 || done));
  const sum = v => ({ n: v.length, avg: mean(v), median: median(v), win: v.length ? v.filter(r => r > 0).length / v.length : NaN, t: mean(v) / (std(v) / Math.sqrt(v.length)) });
  const r = returns(c);
  return {
    years: all.map(y => y.y), totals: all.map(y => y.r), done,
    grid: all.map(({ y }) => Array.from({ length: 12 }, (_, k) => list.find(m => m.y === y && m.m === k + 1)?.r ?? NaN)),
    months: Array.from({ length: 12 }, (_, k) => ({ m: k + 1, ...sum(good.filter(x => x.m === k + 1).map(x => x.r)) })),
    weekdays: (weekends ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5]).map(d => ({ d, ...sum(r.filter((x, i) => ok(x) && dayOf(t[i + 1]) === d)) })),
  };
}

/* ---------- 配对 ---------- */
// 对冲比例是估出来的，所以协整检验的临界值比普通 ADF 更严（MacKinnon 2010，两个变量、含常数项）
const EG = { '1%': [-3.89644, -10.9519, -22.527], '5%': [-3.33613, -6.1101, -6.823], '10%': [-3.04445, -4.2412, -2.72] };
export function egP(t) {
  if (!ok(t)) return NaN;
  if (t > 0.92) return 1;
  return t < -18.86 ? 0 : normCdf(t <= -2.62 ? 2.92 + t * (1.5012 + t * 0.039796) : 2.1945 + t * (0.64695 + t * (-0.29198 - t * 0.042377)));
}
/** ln a = alpha + beta·ln b + 价差。ratio=true 时不估对冲比例，固定为 1，价差就是两者比值的对数 */
export function fitPair(a, b, { ratio = false, lags } = {}) {
  const y = a.map(Math.log), x = b.map(Math.log);
  const fit = ratio ? { a: mean(y.map((v, i) => v - x[i])), b: 1 } : linreg(x, y);
  const spread = y.map((v, i) => v - fit.a - fit.b * x[i]);
  const u = adf(spread, lags);
  const crit = ratio ? u.crit : Object.fromEntries(Object.entries(EG).map(([k, w]) => [k, w[0] + w[1] / u.n + w[2] / u.n ** 2]));
  return { alpha: fit.a, beta: fit.b, spread, t: u.t, p: ratio ? u.p : egP(u.t), crit, lags: u.lags, n: u.n, linked: u.t < crit['5%'], half: halfLife(spread) };
}
/** win 为 0 时用整段的均值和标准差，否则用最近 win 根（含当根） */
export function zscore(x, win = 0) {
  if (!win) { const m = mean(x), s = std(x); return x.map(v => (v - m) / s); }
  return x.map((v, i) => { if (i < win - 1) return NaN; const w = x.slice(i - win + 1, i + 1); return (v - mean(w)) / std(w); });
}
/**
 * 均值回归回测：|z| 到 entry 开仓，回到 exit 以内平仓，超过 stop 认亏并等 z 回到 entry 以内才再开。
 * 收盘得到信号，下一根才有仓位；总敞口固定为 1（做多一边、按对冲比例做空另一边），cost 是开仓或平仓一次的费率。
 */
export function backtestPair({ a, b, beta, z, entry = 2, exit = 0.5, stop = 4, cost = 0.001 }) {
  const ra = returns(a), rb = returns(b), gross = 1 + Math.abs(beta), equity = [1], trades = [];
  let pos = 0, wait = false, open = null;
  for (let i = 1; i < a.length; i++) {
    const s = z[i - 1];
    let next = pos;
    if (ok(s)) {
      if (Math.abs(s) < entry) wait = false;
      if (pos && Math.abs(s) >= stop) { next = 0; wait = true; } else if (pos && pos * s >= -exit) next = 0;
      else if (!pos && !wait && Math.abs(s) >= entry && Math.abs(s) < stop) next = -Math.sign(s);
    }
    let nav = equity[i - 1] * (1 - cost * Math.abs(next - pos));
    if (pos && !next) { trades.push({ ...open, to: i - 1, r: nav / open.nav - 1 }); open = null; }
    if (next && !pos) open = { from: i - 1, side: next, nav: equity[i - 1] };
    nav *= 1 + (next * (ra[i - 1] - beta * rb[i - 1])) / gross;
    equity.push(nav);
    pos = next;
  }
  if (open) trades.push({ ...open, to: a.length - 1, r: equity[equity.length - 1] / open.nav - 1, open: true });
  return { equity, trades };
}

/* ---------- 分布 ---------- */
/** QQ 图：横轴是标准正态分位，纵轴是收益率；点多时中间抽稀，两端全留 */
export function qq(x, keep = 240) {
  const s = Array.from(x).filter(ok).sort((p, q) => p - q), n = s.length, m = mean(s), sd = std(s), step = Math.ceil(n / keep);
  const points = s.map((y, i) => ({ x: normInv((i + 0.5) / n), y })).filter((_, i) => i < 40 || i >= n - 40 || i % step === 0);
  return { points, line: points.length ? [points[0], points[points.length - 1]].map(p => ({ x: p.x, y: m + sd * p.x })) : [] };
}
/** 偏离均值超过 k 个标准差的天数，和正态分布应有的天数 */
export function tails(x, ks = [2, 3, 4]) {
  const s = Array.from(x).filter(ok), m = mean(s), sd = std(s);
  return ks.map(k => ({ k, days: s.filter(v => Math.abs(v - m) > k * sd).length, normal: 2 * normCdf(-k) * s.length }));
}
