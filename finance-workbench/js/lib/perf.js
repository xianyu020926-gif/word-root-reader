// 业绩指标。values 是净值或价格序列，times 与之等长（毫秒或 'YYYY-MM-DD'）。
// 比率一律小数。maxDD、回撤 depth 是负数（−0.25）；var95、cvar95 与 risk.js 一致，是正的损失比例。

import { barsPerYear, corr, cov, drawdown, kurt, mean, quantile, returns, skew, std, toMs, variance } from './stats.js';

const DAY = 86400000;
const YEAR = 365.2425 * DAY;
const isNum = Number.isFinite;

/** 剔除净值缺失的点，时间和基准同步剔除。 */
function align(values, times, bench) {
  const v = [], t = [], b = [], n = values?.length || 0;
  const hasTimes = times?.length === n, hasBench = bench?.length === n;
  for (let i = 0; i < n; i++) {
    if (!isNum(values[i])) continue;
    v.push(values[i]);
    if (hasTimes) t.push(times[i]);
    if (hasBench) b.push(bench[i]);
  }
  return { v, t, b };
}

const geoMean = r => Math.exp(mean(r.map(x => Math.log(1 + x)))) - 1;

/**
 * 业绩汇总。rf 是年化无风险利率；bench 是与 values 等长的基准净值；ppy 可指定每年期数，不填时由 times 推断，没有 times 按 252。
 * - cagr 按日历时间折算；vol、sharpe、sortino、te、ir 按每年期数折算
 * - sortino 的分母是全部期数的下行均方根；omega 以无风险收益为门槛
 * - winRate 是上涨期数 ÷ 有涨跌的期数；best、worst、var95、cvar95 都是单期口径
 * - ddLength 是最大回撤从高点到收复（或到末尾）的根数，ddDays 是对应的自然日
 * - alpha 是年化詹森阿尔法；upCapture、downCapture 是基准上涨（下跌）期内两者几何平均收益之比
 */
export function perf(values, times, opts) {
  const { rf = 0, bench, ppy: given } = opts || {};
  const { v, t, b } = align(values, times, bench), n = v.length;
  const ppy = given > 0 ? given : t.length ? barsPerYear(t) : 252;
  const r = returns(v), root = Math.sqrt(ppy), rfp = Math.pow(1 + rf, 1 / ppy) - 1;

  const span = t.length > 1 ? (toMs(t[n - 1]) - toMs(t[0])) / YEAR : (n - 1) / ppy;
  const growth = n > 1 ? v[n - 1] / v[0] : NaN;
  const cagr = growth > 0 ? Math.pow(growth, 1 / span) - 1 : growth <= 0 ? -1 : NaN;
  const m = mean(r), sd = std(r), dd = drawdown(v);
  const good = r.filter(isNum), over = good.map(x => x - rfp);
  const downside = Math.sqrt(mean(over.map(x => Math.min(x, 0) ** 2)));
  const gain = over.reduce((s, x) => s + Math.max(x, 0), 0), loss = over.reduce((s, x) => s + Math.max(-x, 0), 0);
  const wins = good.filter(x => x > 0).length, losses = good.filter(x => x < 0).length;
  const q05 = quantile(good, 0.05);

  const out = {
    total: growth - 1,
    cagr,
    vol: sd * root,
    sharpe: sd > 0 ? (m - rfp) / sd * root : NaN,
    sortino: (m - rfp) / downside * root,
    calmar: cagr / Math.abs(dd.max),
    maxDD: dd.max,
    ddLength: dd.length,
    ddDays: t.length && isNum(dd.peak) ? Math.round((toMs(t[dd.peak + dd.length]) - toMs(t[dd.peak])) / DAY) : t.length ? 0 : NaN,
    best: good.length ? good.reduce((a, x) => Math.max(a, x), -Infinity) : NaN,
    worst: good.length ? good.reduce((a, x) => Math.min(a, x), Infinity) : NaN,
    winRate: wins / (wins + losses),
    skew: skew(good),
    kurt: kurt(good),
    var95: 0 - q05,
    cvar95: 0 - mean(good.filter(x => x <= q05)),
    ulcer: Math.sqrt(mean(dd.series.map(x => x * x))),
    omega: gain / loss,
    beta: NaN, alpha: NaN, te: NaN, ir: NaN, corr: NaN, upCapture: NaN, downCapture: NaN,
    benchTotal: NaN, benchCagr: NaN,
    years: span, ppy, n,
  };
  if (b.length < 2) return out;

  const rb = returns(b), pairs = [];
  for (let i = 0; i < r.length; i++) if (isNum(r[i]) && isNum(rb[i])) pairs.push([r[i], rb[i]]);
  const x = pairs.map(p => p[0]), y = pairs.map(p => p[1]), diff = pairs.map(p => p[0] - p[1]);
  const side = s => pairs.filter(p => p[1] * s > 0);
  const capture = set => geoMean(set.map(p => p[0])) / geoMean(set.map(p => p[1]));
  const vb = variance(y), te = std(diff);
  out.beta = vb > 0 ? cov(x, y) / vb : NaN;
  out.alpha = (mean(x) - rfp - out.beta * (mean(y) - rfp)) * ppy;
  out.te = te * root;
  out.ir = te > 0 ? mean(diff) / te * root : NaN;
  out.corr = corr(x, y);
  out.upCapture = capture(side(1));
  out.downCapture = capture(side(-1));
  const gb = b[b.length - 1] / b[0];
  out.benchTotal = gb - 1;
  out.benchCagr = gb > 0 ? Math.pow(gb, 1 / span) - 1 : NaN;
  return out;
}

/** 日线及以上（UTC 零点）按 UTC 取年月，日内时间戳按本地时区取，和界面显示一致。 */
function calendar(times) {
  const ms = Array.from(times || [], toMs), utc = ms.every(t => t % DAY === 0);
  return ms.map(t => { const d = new Date(t); return utc ? [d.getUTCFullYear(), d.getUTCMonth() + 1] : [d.getFullYear(), d.getMonth() + 1]; });
}

/** 按自然期间汇总收益：以上一期间末值为基数，首个期间以序列首值为基数。 */
function byPeriod(values, times, keyOf) {
  const { v, t } = align(values, times), cal = calendar(t), out = [];
  let base = v[0];
  for (let i = 0; i < cal.length; i++) {
    if (i + 1 < cal.length && keyOf(cal[i]) === keyOf(cal[i + 1])) continue;
    out.push({ cal: cal[i], r: base > 0 ? v[i] / base - 1 : NaN });
    base = v[i];
  }
  return out;
}

export const monthlyReturns = (values, times) => byPeriod(values, times, c => c[0] * 100 + c[1]).map(p => ({ y: p.cal[0], m: p.cal[1], r: p.r }));
export const yearlyReturns = (values, times) => byPeriod(values, times, c => c[0]).map(p => ({ y: p.cal[0], r: p.r }));

/** 滚动 n 期收益，与 values 等长，前 n 个为 NaN。 */
export function rollingReturn(values, n = 252) {
  return Array.from(values || [], (v, i) => (i >= n && values[i - n] > 0 ? v / values[i - n] - 1 : NaN));
}

/**
 * 最深的 top 次回撤，互不重叠，按深度排序。peak、trough、recovery 取自 times，未收复时 recovery 为 NaN；
 * days 是从高点到收复（或到末尾）的自然日，iPeak 等是在有效点中的下标。
 */
export function drawdownTable(values, times, top = 5) {
  const { v, t } = align(values, times), rows = [], n = v.length;
  if (t.length !== n) return rows;
  let peak = 0, trough = 0;
  const push = end => {
    if (!(v[trough] < v[peak])) return;
    const last = isNum(end) ? end : n - 1;
    rows.push({
      peak: t[peak], trough: t[trough], recovery: isNum(end) ? t[end] : NaN, depth: v[trough] / v[peak] - 1,
      days: Math.round((toMs(t[last]) - toMs(t[peak])) / DAY), bars: last - peak, iPeak: peak, iTrough: trough, iRecovery: end,
    });
  };
  for (let i = 1; i < n; i++) {
    if (v[i] >= v[peak]) { push(i); peak = trough = i; } else if (v[i] < v[trough]) trough = i;
  }
  if (n) push(NaN);
  return rows.sort((a, b) => a.depth - b.depth).slice(0, top);
}
