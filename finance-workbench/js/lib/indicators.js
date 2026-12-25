// 技术指标。x 是数值数组（直接传 K 线数组时取收盘价），bars 是 [{t,o,h,l,c,v}]。
// 输出与输入等长，预热期为 NaN。涨跌幅类（roc、bias、trix、boll.width、hv）按全站约定返回小数，
// INDICATORS 里再换算成百分数给图表显示。

import { barsPerYear, logReturns, median } from './stats.js';

const isNum = Number.isFinite;
const nans = n => new Array(n).fill(NaN);
const src = x => (!x || typeof x.length !== 'number' ? [] : x.length && x[0] && typeof x[0] === 'object' ? x.map(b => b.c) : x);
const col = (bars, f) => (Array.isArray(bars) ? bars.map(b => b[f]) : []);
const typical = bars => (Array.isArray(bars) ? bars.map(b => (b.h + b.l + b.c) / 3) : []);
const zip = (a, b, fn) => { const out = new Array(a.length); for (let i = 0; i < a.length; i++) out[i] = fn(a[i], b[i], i); return out; };
const firstFinite = x => { let i = 0; while (i < x.length && !isNum(x[i])) i++; return i; };

// ───────────────────────── 滚动窗口 ─────────────────────────

/** 滚动求和，O(N)。每满一个窗口重新累加一次，不让加减误差一路累积；全为 0 的窗口得到严格的 0。 */
export function rollSum(x, n) {
  const len = x.length, out = nans(len);
  if (!(n >= 1)) return out;
  let s = 0, bad = 0, nonzero = 0;
  const add = v => { if (!isNum(v)) bad++; else if (v) { s += v; nonzero++; } };
  const drop = v => { if (!isNum(v)) bad--; else if (v) { s -= v; nonzero--; } };
  for (let i = 0; i < len; i++) {
    if (i % n === 0) {
      s = bad = nonzero = 0;
      for (let j = Math.max(0, i - n + 1); j <= i; j++) add(x[j]);
    } else {
      add(x[i]);
      if (i >= n) drop(x[i - n]);
    }
    if (i >= n - 1 && !bad) out[i] = nonzero ? s : 0;
  }
  return out;
}

/** 窗口内极值的下标（单调队列，O(N)）；并列时取最近的一根。dir=1 求最大，-1 求最小。 */
function rollExtreme(x, n, dir) {
  const len = x.length, out = nans(len);
  if (!(n >= 1)) return out;
  const q = new Int32Array(len);
  let head = 0, tail = 0, lastBad = -1;
  for (let i = 0; i < len; i++) {
    if (!isNum(x[i])) { lastBad = i; head = tail; continue; }
    while (tail > head && dir * x[q[tail - 1]] <= dir * x[i]) tail--;
    q[tail++] = i;
    if (q[head] <= i - n) head++;
    if (i - lastBad >= n) out[i] = q[head];
  }
  return out;
}

const pick = (x, idx) => idx.map(i => (isNum(i) ? x[i] : NaN));
export const highest = (x, n) => { const a = src(x); return pick(a, rollExtreme(a, Math.floor(n), 1)); };
export const lowest = (x, n) => { const a = src(x); return pick(a, rollExtreme(a, Math.floor(n), -1)); };

// ───────────────────────── 均线 ─────────────────────────

/** 简单均线。窗口内数值全相同时直接取该值，避免 0.1×3/3 之类的末位误差造成假交叉。 */
export function sma(x, n) {
  const a = src(x), out = rollSum(a, n = Math.floor(n));
  let run = 0;
  for (let i = 0; i < a.length; i++) {
    run = i && a[i] === a[i - 1] ? run + 1 : 1;
    if (isNum(out[i])) out[i] = run >= n ? a[i] : out[i] / n;
  }
  return out;
}

/** 从首个有效值起步的指数平滑，不屏蔽预热期。 */
function smooth(x, alpha) {
  const out = nans(x.length);
  let prev = NaN;
  for (let i = 0; i < x.length; i++) {
    if (!isNum(x[i])) continue;
    prev = isNum(prev) ? prev + alpha * (x[i] - prev) : x[i];
    out[i] = prev;
  }
  return out;
}

const mask = (x, upto) => { for (let i = 0; i < Math.min(upto, x.length); i++) x[i] = NaN; return x; };

/** 指数均线，α = 2/(n+1)，以首个收盘价起步（通达信、同花顺、TradingView 口径；TA-Lib 默认以前 n 根均值起步，差异随根数衰减）。 */
export function ema(x, n) {
  const a = src(x);
  n = Math.floor(n);
  return n >= 1 ? mask(smooth(a, 2 / (n + 1)), firstFinite(a) + n - 1) : nans(a.length);
}

/** Wilder 平滑，α = 1/n，以前 n 个值的均值起步（同 TA-Lib）。 */
export function rma(x, n) {
  const a = src(x), out = nans(a.length), from = firstFinite(a);
  n = Math.floor(n);
  if (!(n >= 1) || from + n > a.length) return out;
  let s = 0;
  for (let i = from; i < from + n; i++) s += isNum(a[i]) ? a[i] - a[from] : 0;
  let prev = a[from] + s / n;
  out[from + n - 1] = prev;
  for (let i = from + n; i < a.length; i++) {
    if (isNum(a[i])) prev += (a[i] - prev) / n;
    out[i] = prev;
  }
  return out;
}

/** 线性加权均线：最近一根权重 n，最远一根权重 1。 */
export function wma(x, n) {
  const a = src(x), len = a.length, out = nans(len);
  n = Math.floor(n);
  if (!(n >= 1)) return out;
  const at = i => (isNum(a[i]) ? a[i] : 0);
  let sum = 0, num = 0, bad = 0, run = 0;
  for (let i = 0; i < len; i++) {
    run = i && a[i] === a[i - 1] ? run + 1 : 1;
    if (i % n === 0) {
      sum = num = bad = 0;
      for (let j = Math.max(0, i - n + 1); j <= i; j++) { sum += at(j); num += at(j) * (n - i + j); if (!isNum(a[j])) bad++; }
    } else {
      num += n * at(i) - sum;
      sum += at(i) - (i >= n ? at(i - n) : 0);
      if (!isNum(a[i])) bad++;
      if (i >= n && !isNum(a[i - n])) bad--;
    }
    if (i >= n - 1 && !bad) out[i] = run >= n ? a[i] : num / (n * (n + 1) / 2);
  }
  return out;
}

export function dema(x, n) {
  const e1 = ema(x, n), e2 = ema(e1, n);
  return zip(e1, e2, (a, b) => 2 * a - b);
}

export function tema(x, n) {
  const e1 = ema(x, n), e2 = ema(e1, n), e3 = ema(e2, n);
  return zip(e1, e2, (a, b, i) => 3 * a - 3 * b + e3[i]);
}

/** 赫尔均线：WMA(2·WMA(n/2) − WMA(n), √n)，两处周期都向下取整。 */
export function hma(x, n) {
  n = Math.floor(n);
  const fast = wma(x, Math.max(1, Math.floor(n / 2))), slow = wma(x, n);
  return wma(zip(fast, slow, (a, b) => 2 * a - b), Math.max(1, Math.floor(Math.sqrt(n))));
}

/** 滚动标准差，总体口径（除以 n），布林带用。 */
export function stdev(x, n) {
  const a = src(x), len = a.length, out = nans(len);
  n = Math.floor(n);
  if (!(n >= 1)) return out;
  let ref = 0, s = 0, s2 = 0, bad = 0, run = 0;
  const add = (v, sign) => { if (!isNum(v)) { bad += sign; return; } const d = v - ref; s += sign * d; s2 += sign * d * d; };
  for (let i = 0; i < len; i++) {
    run = i && a[i] === a[i - 1] ? run + 1 : 1;
    if (i % n === 0) {
      ref = isNum(a[i]) ? a[i] : 0;
      s = s2 = bad = 0;
      for (let j = Math.max(0, i - n + 1); j <= i; j++) add(a[j], 1);
    } else {
      add(a[i], 1);
      if (i >= n) add(a[i - n], -1);
    }
    if (i >= n - 1 && !bad) out[i] = run >= n ? 0 : Math.sqrt(Math.max(0, s2 / n - (s / n) * (s / n)));
  }
  return out;
}

// ───────────────────────── 变化与交叉 ─────────────────────────

const lagged = (x, n, fn) => {
  const a = src(x), out = nans(a.length);
  n = Math.floor(n);
  if (n >= 0) for (let i = n; i < a.length; i++) out[i] = fn(a[i], a[i - n]);
  return out;
};

export const change = (x, n = 1) => lagged(x, n, (a, b) => a - b);
export const mom = (x, n = 10) => change(x, n);
/** n 根涨跌幅，小数。 */
export const roc = (x, n = 12) => lagged(x, n, (a, b) => (b ? a / b - 1 : NaN));

/** 交叉：a 上穿 b 为 1，下穿为 -1，其余为 0。a、b 可以是数组或常数。 */
export function cross(a, b) {
  const at = v => (typeof v === 'number' ? () => v : i => v[i]);
  const len = typeof a === 'number' ? src(b).length : src(a).length;
  const fa = at(typeof a === 'number' ? a : src(a)), fb = at(typeof b === 'number' ? b : src(b));
  const out = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const p = fa(i - 1) - fb(i - 1), q = fa(i) - fb(i);
    if (p <= 0 && q > 0) out[i] = 1;
    else if (p >= 0 && q < 0) out[i] = -1;
  }
  return out;
}

// ───────────────────────── 通道 ─────────────────────────

/** 布林带。width = 带宽/中轨，pctB 为价格在带内的位置（0 在下轨、1 在上轨，带宽为零时取 0.5）。 */
export function boll(x, n = 20, k = 2) {
  const a = src(x), mid = sma(a, n), sd = stdev(a, n);
  const up = zip(mid, sd, (m, s) => m + k * s), low = zip(mid, sd, (m, s) => m - k * s);
  return {
    mid, up, low,
    width: zip(up, low, (u, l, i) => (u - l) / mid[i]),
    pctB: zip(up, low, (u, l, i) => (u === l ? 0.5 : (a[i] - l) / (u - l))),
  };
}

export function donchian(bars, n = 20) {
  const up = highest(col(bars, 'h'), n), low = lowest(col(bars, 'l'), n);
  return { up, mid: zip(up, low, (u, l) => (u + l) / 2), low };
}

/** 肯特纳通道：EMA(收盘, n) ± k × ATR(m)。 */
export function keltner(bars, n = 20, k = 2, m = 10) {
  const mid = ema(col(bars, 'c'), n), a = atr(bars, m);
  return { up: zip(mid, a, (e, r) => e + k * r), mid, low: zip(mid, a, (e, r) => e - k * r) };
}

// ───────────────────────── 摆动指标 ─────────────────────────

/** MACD，A 股口径：两条 EMA 与 DEA 都从首根起步，柱 = 2×(DIF−DEA)。 */
export function macd(x, fast = 12, slow = 26, signal = 9) {
  const a = src(x), from = firstFinite(a) + Math.max(fast, slow) - 1;
  const dif = zip(smooth(a, 2 / (fast + 1)), smooth(a, 2 / (slow + 1)), (p, q) => p - q);
  const dea = mask(smooth(dif, 2 / (signal + 1)), from + signal - 1);
  mask(dif, from);
  return { dif, dea, hist: zip(dif, dea, (p, q) => 2 * (p - q)) };
}

/** RSI，Wilder 平滑，首值在第 n+1 根（同 TA-Lib）；涨跌都为零时取中性值 50。 */
export function rsi(x, n = 14) {
  const d = change(x, 1);
  const up = rma(d.map(v => (isNum(v) ? Math.max(v, 0) : NaN)), n);
  const down = rma(d.map(v => (isNum(v) ? Math.max(-v, 0) : NaN)), n);
  return zip(up, down, (u, w) => (u + w === 0 ? 50 : 100 * u / (u + w)));
}

/** 收盘价在近 n 根高低区间中的位置，0–100；区间为零（含末位误差造成的假区间）时取 50。 */
function rsv(h, l, c, n) {
  const hh = highest(h, n), ll = lowest(l, n);
  return zip(hh, ll, (a, b, i) => (a - b <= Math.abs(a) * 1e-12 ? 50 : 100 * (c[i] - b) / (a - b)));
}

/** KDJ：K = (RSV + (m1−1)·K′)/m1，D 同理，K、D 初值取 50，J = 3K − 2D。 */
export function kdj(bars, n = 9, m1 = 3, m2 = 3) {
  const r = rsv(col(bars, 'h'), col(bars, 'l'), col(bars, 'c'), n);
  const k = nans(r.length), d = nans(r.length);
  let pk = 50, pd = 50;
  for (let i = 0; i < r.length; i++) {
    if (!isNum(r[i])) continue;
    pk += (r[i] - pk) / m1;
    pd += (pk - pd) / m2;
    k[i] = pk; d[i] = pd;
  }
  return { k, d, j: zip(k, d, (a, b) => 3 * a - 2 * b) };
}

/** 威廉指标，A 股口径 0–100：越大越靠近区间低点（等于 TA-Lib WILLR 取相反数）。 */
export const wr = (bars, n = 14) => rsv(col(bars, 'h'), col(bars, 'l'), col(bars, 'c'), n).map(v => 100 - v);

export function cci(bars, n = 14) {
  const tp = typical(bars), m = sma(tp, n = Math.floor(n)), out = nans(tp.length);
  for (let i = 0; i < tp.length; i++) {
    if (!isNum(m[i])) continue;
    let dev = 0;
    for (let j = i - n + 1; j <= i; j++) dev += Math.abs(tp[j] - m[i]);
    // 典型价全相同时偏差为零，按 0 处理；1e-13 的相对容差用来挡住均值的末位误差
    out[i] = dev / n > Math.abs(m[i]) * 1e-13 ? (tp[i] - m[i]) / (0.015 * dev / n) : 0;
  }
  return out;
}

/** 随机 RSI：RSI 在自身近 m 根区间中的位置，再做两次简单平滑。 */
export function stochRsi(x, n = 14, m = 14, k = 3, d = 3) {
  const r = rsi(x, n), raw = rsv(r, r, r, m), fast = sma(raw, k);
  return { k: fast, d: sma(fast, d) };
}

/** 三重 EMA 的单根变化率，小数（TA-Lib 与通达信显示为百分数）。 */
export const trix = (x, n = 12) => roc(ema(ema(ema(x, n), n), n), 1);

/** 平行线差：dma = MA(快) − MA(慢)，ama 是它的均线。 */
export function dma(x, fast = 10, slow = 50, m = 10) {
  const d = zip(sma(x, fast), sma(x, slow), (a, b) => a - b);
  return { dma: d, ama: sma(d, m) };
}

/** 乖离率：收盘价偏离均线的幅度，小数。 */
export function bias(x, n = 6) {
  const a = src(x);
  return zip(a, sma(a, n), (v, m) => (m ? v / m - 1 : NaN));
}

/** 心理线：近 n 根里上涨根数的占比，0–100。 */
export const psy = (x, n = 12) => rollSum(change(x, 1).map(v => (isNum(v) ? +(v > 0) : NaN)), Math.floor(n)).map(s => s / Math.floor(n) * 100);

export function aroon(bars, n = 25) {
  n = Math.floor(n);
  const age = idx => idx.map((j, i) => 100 * (n - (i - j)) / n);
  return { up: age(rollExtreme(col(bars, 'h'), n + 1, 1)), down: age(rollExtreme(col(bars, 'l'), n + 1, -1)) };
}

// ───────────────────────── 波动与趋势 ─────────────────────────

/** 真实波幅。首根没有昨收，为 NaN（同 TA-Lib）。 */
export function tr(bars) {
  const out = nans(bars?.length || 0);
  for (let i = 1; i < out.length; i++) {
    const b = bars[i], pc = bars[i - 1].c;
    out[i] = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  }
  return out;
}

export const atr = (bars, n = 14) => rma(tr(bars), n);

/** DMI。Wilder 平滑，起步方式同 TA-Lib：先累加前 n−1 根，再从第 n 根开始递推。adxr = (ADX + n−1 根前的 ADX)/2。 */
export function adx(bars, n = 14) {
  const len = bars?.length || 0, range = tr(bars);
  const pdi = nans(len), mdi = nans(len), avg = nans(len), adxr = nans(len);
  n = Math.floor(n);
  if (!(n >= 1)) return { pdi, mdi, adx: avg, adxr };
  let sp = 0, sm = 0, st = 0, dxSum = 0, prev = NaN;
  for (let i = 1; i < len; i++) {
    const up = bars[i].h - bars[i - 1].h, down = bars[i - 1].l - bars[i].l;
    const plus = up > down && up > 0 ? up : 0, minus = down > up && down > 0 ? down : 0;
    if (i < n) { sp += plus; sm += minus; st += range[i]; continue; }
    sp += plus - sp / n; sm += minus - sm / n; st += range[i] - st / n;
    const p = st > 0 ? 100 * sp / st : 0, m = st > 0 ? 100 * sm / st : 0;
    const dx = p + m > 0 ? 100 * Math.abs(p - m) / (p + m) : NaN;
    pdi[i] = p; mdi[i] = m;
    if (i < 2 * n) dxSum += isNum(dx) ? dx : 0;
    if (i === 2 * n - 1) prev = dxSum / n;
    else if (i >= 2 * n && isNum(dx)) prev += (dx - prev) / n;
    avg[i] = prev;
    if (i >= n - 1) adxr[i] = (avg[i] + avg[i - n + 1]) / 2;
  }
  return { pdi, mdi, adx: avg, adxr };
}

/** 抛物线转向。首个方向按前两根的动向判断，起点取第一根的低点或高点，从第二根开始输出（同 TA-Lib）。 */
export function sar(bars, step = 0.02, max = 0.2) {
  const len = bars?.length || 0, out = nans(len);
  if (len < 2) return out;
  step = Math.min(step, max);
  const drop = bars[0].l - bars[1].l;
  let long = !(drop > 0 && drop > bars[1].h - bars[0].h);
  let af = step, ep = long ? bars[1].h : bars[1].l, s = long ? bars[0].l : bars[0].h;
  for (let i = 1; i < len; i++) {
    const cur = bars[i], prev = i > 1 ? bars[i - 1] : cur;
    // SAR 不得越过今昨两根的低点（多头）或高点（空头）
    const bound = v => (long ? Math.min(v, prev.l, cur.l) : Math.max(v, prev.h, cur.h));
    if (long ? cur.l <= s : cur.h >= s) {
      long = !long;
      s = bound(ep);
      out[i] = s;
      af = step;
      ep = long ? cur.h : cur.l;
    } else {
      out[i] = s;
      if (long ? cur.h > ep : cur.l < ep) { ep = long ? cur.h : cur.l; af = Math.min(max, af + step); }
    }
    s = bound(s + af * (ep - s));
  }
  return out;
}

/** 超级趋势：中价 ± k×ATR，轨道只向有利方向移动，收盘穿过才翻转。dir 1 多、-1 空，起始按空头处理（同 TradingView）。 */
export function supertrend(bars, n = 10, k = 3) {
  const a = atr(bars, n), line = nans(a.length), dir = nans(a.length);
  let up = NaN, low = NaN, d = -1;
  for (let i = 0; i < a.length; i++) {
    if (!isNum(a[i])) continue;
    const mid = (bars[i].h + bars[i].l) / 2, pc = bars[i - 1]?.c;
    const bu = mid + k * a[i], bl = mid - k * a[i];
    const started = isNum(up);
    up = !started || bu < up || pc > up ? bu : up;
    low = !started || bl > low || pc < low ? bl : low;
    if (started) d = d < 0 ? (bars[i].c > up ? 1 : -1) : (bars[i].c < low ? -1 : 1);
    dir[i] = d;
    line[i] = d > 0 ? low : up;
  }
  return { line, dir };
}

/** 吊灯止损：多头 = 近 n 根最高价 − k×ATR，空头 = 近 n 根最低价 + k×ATR；止损线只收紧不放宽，收盘越线翻转。 */
export function chandelier(bars, n = 22, k = 3) {
  const a = atr(bars, n), hh = highest(col(bars, 'h'), n), ll = lowest(col(bars, 'l'), n);
  const line = nans(a.length), dir = nans(a.length), long = nans(a.length), short = nans(a.length);
  let d = 1;
  for (let i = 0; i < a.length; i++) {
    if (!isNum(a[i])) continue;
    const pc = bars[i - 1].c, pl = long[i - 1], ps = short[i - 1];
    long[i] = hh[i] - k * a[i];
    short[i] = ll[i] + k * a[i];
    if (isNum(pl) && pc > pl) long[i] = Math.max(long[i], pl);
    if (isNum(ps) && pc < ps) short[i] = Math.min(short[i], ps);
    if (isNum(ps) && bars[i].c > ps) d = 1;
    else if (isNum(pl) && bars[i].c < pl) d = -1;
    dir[i] = d;
    line[i] = d > 0 ? long[i] : short[i];
  }
  return { line, dir, long, short };
}

/**
 * 一目均衡表。先行带画在 26 根之后、迟行线画在 26 根之前（都含当根，即各移 25 根，同 TradingView）。
 * chikou 用到未来收盘价，只能画图，不能当信号；ahead 是末根之后尚未到来的云带。
 */
export function ichimoku(bars, n1 = 9, n2 = 26, n3 = 52) {
  const h = col(bars, 'h'), l = col(bars, 'l'), c = col(bars, 'c'), len = c.length;
  const mid = n => zip(highest(h, n), lowest(l, n), (a, b) => (a + b) / 2);
  const tenkan = mid(n1), kijun = mid(n2), a = zip(tenkan, kijun, (p, q) => (p + q) / 2), b = mid(n3);
  const lag = Math.max(0, Math.floor(n2) - 1);
  const shift = x => x.map((_, i) => (i >= lag ? x[i - lag] : NaN));
  const tail = x => x.slice(Math.max(0, len - lag));
  return {
    tenkan, kijun, spanA: shift(a), spanB: shift(b),
    chikou: c.map((_, i) => (i + lag < len ? c[i + lag] : NaN)),
    ahead: { spanA: tail(a), spanB: tail(b) },
  };
}

/** 历史波动率：对数收益的滚动样本标准差 × √每年根数，小数。x 是 K 线时自动推断频率，也可以直接给 perYear。 */
export function hv(x, n = 20, perYear) {
  const a = src(x), ppy = perYear ?? (a === x ? 252 : barsPerYear(x)), scale = Math.sqrt(ppy * n / (n - 1));
  return stdev([NaN, ...logReturns(a)].slice(0, a.length), n).map(s => s * scale);
}

// ───────────────────────── 量价 ─────────────────────────

/** 能量潮，以首根成交量起步（同 TA-Lib）。 */
export function obv(bars) {
  const out = nans(bars?.length || 0);
  let s = 0;
  for (let i = 0; i < out.length; i++) {
    const v = bars[i].v || 0;
    s += i ? Math.sign(bars[i].c - bars[i - 1].c) * v : v;
    out[i] = s;
  }
  return out;
}

/** 资金流量指标，0–100；窗口内没有任何资金流时取 50。 */
export function mfi(bars, n = 14) {
  const tp = typical(bars), d = change(tp, 1), flow = tp.map((p, i) => p * (bars[i].v || 0));
  const side = s => rollSum(d.map((v, i) => (isNum(v) ? (v * s > 0 ? flow[i] : 0) : NaN)), Math.floor(n));
  return zip(side(1), side(-1), (p, q) => (p + q === 0 ? 50 : 100 * p / (p + q)));
}

/** 蔡金资金流，-1 到 1：收盘在当根区间的位置按成交量加权。 */
export function cmf(bars, n = 20) {
  const v = col(bars, 'v').map(x => x || 0);
  const flow = v.map((x, i) => { const { h, l, c } = bars[i]; return h > l ? x * ((c - l) - (h - c)) / (h - l) : 0; });
  return zip(rollSum(flow, Math.floor(n)), rollSum(v, Math.floor(n)), (a, b) => (b === 0 ? 0 : a / b));
}

const DAY = 86400000;
const isIntraday = bars => bars.length > 1 && median(bars.slice(1, 200).map((b, i) => b.t - bars[i].t)) < 0.75 * DAY;

/** 每根所属的交易时段编号：有隔夜停盘的以超过 4 小时的间断为界，连续交易的以北京时间 0 点为界。 */
function sessions(bars) {
  const step = median(bars.slice(1).map((b, i) => b.t - bars[i].t));
  const continuous = (bars.length - 1) * step > 0.9 * (bars[bars.length - 1].t - bars[0].t);
  if (continuous) return bars.map(b => Math.floor((b.t + 8 * 3600000) / DAY));
  let id = 0;
  return bars.map((b, i) => (i && b.t - bars[i - 1].t > Math.max(4 * 3600000, 3 * step) ? ++id : id));
}

/**
 * 成交量加权均价（典型价）。不给 n：日内周期每个交易日重新累计，日线及以上从首根累计；给 n：最近 n 根滚动。
 * 累计成交量为零时取典型价的简单平均。
 */
export function vwap(bars, n) {
  const tp = typical(bars), v = col(bars, 'v').map(x => x || 0), pv = zip(tp, v, (p, q) => p * q);
  if (n > 0) {
    const avg = sma(tp, n);
    return zip(rollSum(pv, Math.floor(n)), rollSum(v, Math.floor(n)), (a, b, i) => (b === 0 ? avg[i] : a / b));
  }
  const day = tp.length && isIntraday(bars) ? sessions(bars) : null, out = nans(tp.length);
  let sp = 0, sv = 0, avg = 0, cnt = 0;
  for (let i = 0; i < tp.length; i++) {
    if (day && i && day[i] !== day[i - 1]) sp = sv = avg = cnt = 0;
    sp += pv[i]; sv += v[i]; avg += (tp[i] - avg) / ++cnt;
    out[i] = sv > 0 ? sp / sv : avg;
  }
  return out;
}

/** 量比：当根成交量 ÷ 前 n 根均量（不含当根）。 */
export function volumeRatio(bars, n = 5) {
  const v = col(bars, 'v').map(x => x || 0), avg = sma(v, n);
  return v.map((x, i) => (i && avg[i - 1] > 0 ? x / avg[i - 1] : NaN));
}

/** 成交量变异率 VR：近 n 根（上涨量 + 平盘量/2）÷（下跌量 + 平盘量/2）× 100。 */
export function vr(bars, n = 26) {
  const d = change(col(bars, 'c'), 1);
  const side = test => rollSum(d.map((x, i) => (isNum(x) ? (test(x) ? bars[i].v || 0 : 0) : NaN)), Math.floor(n));
  const up = side(x => x > 0), down = side(x => x < 0), flat = side(x => x === 0);
  return zip(up, down, (u, w, i) => {
    const a = 2 * u + flat[i], b = 2 * w + flat[i];
    return b > 0 ? 100 * a / b : a === 0 ? 100 : NaN;
  });
}

/** 成交量分布：把每根的成交量按价格区间均摊到各价位格，up 是其中收阳部分。 */
export function volumeProfile(bars, bins = 24) {
  if (!bars?.length || !(bins >= 1)) return [];
  let lo = Infinity, hi = -Infinity;
  for (const b of bars) { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; }
  if (!isNum(lo) || !isNum(hi)) return [];
  const k = hi > lo ? Math.floor(bins) : 1, w = (hi - lo) / k;
  const out = Array.from({ length: k }, (_, i) => ({ lo: lo + w * i, hi: i === k - 1 ? hi : lo + w * (i + 1), v: 0, up: 0 }));
  const slot = p => (w > 0 ? Math.min(k - 1, Math.max(0, Math.floor((p - lo) / w))) : 0);
  for (const b of bars) {
    if (!(b.v > 0)) continue;
    const from = slot(b.l), to = slot(b.h), up = b.c >= b.o;
    for (let i = from; i <= to; i++) {
      const share = from === to ? 1 : Math.max(0, Math.min(b.h, out[i].hi) - Math.max(b.l, out[i].lo)) / (b.h - b.l);
      out[i].v += b.v * share;
      if (up) out[i].up += b.v * share;
    }
  }
  return out;
}

// ───────────────────────── 形态与画线 ─────────────────────────

export function heikinAshi(bars) {
  const out = [];
  for (const b of bars || []) {
    const p = out[out.length - 1];
    const c = (b.o + b.h + b.l + b.c) / 4, o = p ? (p.o + p.c) / 2 : (b.o + b.c) / 2;
    out.push({ ...b, o, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), c });
  }
  return out;
}

/**
 * 之字转向：相邻高低点至少相差 pct（小数）。最后一个点是尚未确认的当前极值（confirmed=false）。
 * 拐点要等价格反向走出 pct 才能确认，会重绘，不能当信号回测。
 */
export function zigzag(bars, pct = 0.05) {
  const out = [], n = bars?.length || 0;
  if (!n || !(pct > 0)) return out;
  const point = (i, kind, confirmed) => ({ i, t: bars[i].t, price: kind === 'high' ? bars[i].h : bars[i].l, kind, confirmed });
  let hi = 0, lo = 0, dir = 0;
  for (let i = 1; i < n; i++) {
    const { h, l } = bars[i];
    if (dir >= 0 && h > bars[hi].h) { hi = i; if (dir > 0) continue; }
    if (dir <= 0 && l < bars[lo].l) { lo = i; if (dir < 0) continue; }
    if (dir >= 0 && hi < i && l <= bars[hi].h * (1 - pct)) {
      out.push(point(hi, 'high', true));
      dir = -1; lo = i;
    } else if (dir <= 0 && lo < i && h >= bars[lo].l * (1 + pct)) {
      out.push(point(lo, 'low', true));
      dir = 1; hi = i;
    }
  }
  if (dir) out.push(point(dir > 0 ? hi : lo, dir > 0 ? 'high' : 'low', false));
  return out;
}

/** 斐波那契回撤：从 a 走到 b 之后的回撤价位，r=0 在 b，r=1 回到 a。 */
export function fib(a, b, levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
  return isNum(a) && isNum(b) ? levels.map(r => ({ r, price: b + (a - b) * r })) : [];
}

export const PATTERNS = {
  doji: ['十字星', 0], hammer: ['锤子线', 1], hangingMan: ['上吊线', -1], invertedHammer: ['倒锤子', 1], shootingStar: ['射击之星', -1],
  bullEngulf: ['看涨吞没', 1], bearEngulf: ['看跌吞没', -1], morningStar: ['早晨之星', 1], eveningStar: ['黄昏之星', -1],
  threeSoldiers: ['红三兵', 1], threeCrows: ['三只乌鸦', -1], darkCloud: ['乌云盖顶', -1], piercing: ['刺透形态', 1],
  bullHarami: ['看涨孕线', 1], bearHarami: ['看跌孕线', -1],
};

/**
 * 经典 K 线形态。反转形态要求之前有相应走势；连续交易的市场很少跳空，凡书上要求跳空处放宽为不低于（不高于）前收。
 */
export function patterns(bars) {
  const n = bars?.length || 0, out = [];
  if (n < 12) return out;
  const c = col(bars, 'c'), ma = sma(c, 10);
  const body = i => Math.abs(bars[i].c - bars[i].o), range = i => bars[i].h - bars[i].l;
  const avgBody = sma(bars.map((_, i) => body(i)), 10), avgRange = sma(bars.map((_, i) => range(i)), 10);
  const red = i => bars[i].c > bars[i].o, black = i => bars[i].c < bars[i].o;
  const top = i => Math.max(bars[i].o, bars[i].c), bottom = i => Math.min(bars[i].o, bars[i].c), middle = i => (bars[i].o + bars[i].c) / 2;
  // 截至第 i 根的走势：收盘同时高于 10 根均线和 5 根前收盘为升势，同时低于为跌势
  const trend = i => (!isNum(ma[i]) ? 0 : c[i] > ma[i] && c[i] > c[i - 5] ? 1 : c[i] < ma[i] && c[i] < c[i - 5] ? -1 : 0);
  // 长实体：不小于此前 10 根的平均实体，且占全幅一半以上
  const long = i => body(i) > 0 && body(i) >= (avgBody[i - 1] || 0) && body(i) >= 0.5 * range(i);
  const add = (i, key) => out.push({ i, t: bars[i].t, key, name: PATTERNS[key][0], dir: PATTERNS[key][1] });

  for (let i = 10; i < n; i++) {
    const r = range(i), b = body(i);
    if (!(r > 0)) continue;
    const prior = trend(i - 1), upper = bars[i].h - top(i), lower = bottom(i) - bars[i].l;
    const visible = r >= 0.5 * (avgRange[i - 1] || 0);

    if (b <= 0.1 * r) { if (visible) add(i, 'doji'); }
    else if (visible && lower >= 2 * b && upper <= 0.15 * r && prior) add(i, prior < 0 ? 'hammer' : 'hangingMan');
    else if (visible && upper >= 2 * b && lower <= 0.15 * r && prior) add(i, prior < 0 ? 'invertedHammer' : 'shootingStar');

    const wraps = top(i) >= top(i - 1) && bottom(i) <= bottom(i - 1) && b > body(i - 1) && body(i - 1) > 0;
    if (wraps && long(i) && red(i) && black(i - 1) && prior < 0) add(i, 'bullEngulf');
    if (wraps && long(i) && black(i) && red(i - 1) && prior > 0) add(i, 'bearEngulf');

    const inside = top(i) <= top(i - 1) && bottom(i) >= bottom(i - 1) && b <= 0.5 * body(i - 1) && long(i - 1);
    if (inside && black(i - 1) && prior < 0) add(i, 'bullHarami');
    if (inside && red(i - 1) && prior > 0) add(i, 'bearHarami');

    if (long(i) && long(i - 1)) {
      if (prior < 0 && black(i - 1) && red(i) && bars[i].o <= c[i - 1] && c[i] > middle(i - 1) && c[i] < bars[i - 1].o) add(i, 'piercing');
      if (prior > 0 && red(i - 1) && black(i) && bars[i].o >= c[i - 1] && c[i] < middle(i - 1) && c[i] > bars[i - 1].o) add(i, 'darkCloud');
    }

    if (i < 12) continue;
    const star = long(i - 2) && body(i - 1) <= 0.4 * body(i - 2) && b >= 0.5 * body(i - 2);
    if (star && trend(i - 2) < 0 && black(i - 2) && red(i) && top(i - 1) <= middle(i - 2) && c[i] > middle(i - 2)) add(i, 'morningStar');
    if (star && trend(i - 2) > 0 && red(i - 2) && black(i) && bottom(i - 1) >= middle(i - 2) && c[i] < middle(i - 2)) add(i, 'eveningStar');

    // 三根同向长实体，每根都在前一根实体内开盘、创新收盘，影线不长
    const march = s => [i - 2, i - 1, i].every((j, k) => {
      const tail = s > 0 ? bars[j].h - c[j] : c[j] - bars[j].l;
      const ok = s * (c[j] - bars[j].o) > 0 && body(j) >= 0.6 * (avgBody[i - 3] || 0) && body(j) >= 0.5 * range(j) && tail <= 0.3 * range(j);
      return ok && (!k || (s * (c[j] - c[j - 1]) > 0 && bars[j].o >= bottom(j - 1) && bars[j].o <= top(j - 1)));
    });
    if (trend(i - 3) <= 0 && march(1)) add(i, 'threeSoldiers');
    if (trend(i - 3) >= 0 && march(-1)) add(i, 'threeCrows');
  }
  return out;
}

// ───────────────────────── 图表注册表 ─────────────────────────

const P = (key, label, def, min = 1, max = 250, step = 1) => ({ key, label, def, min, max, step });
const line = (key, name, values, extra) => ({ key, name, values, style: 'line', ...extra });
const hist = (key, name, values, extra) => ({ key, name, values, style: 'hist', ...extra });
const pct = x => x.map(v => v * 100);
const closes = bars => col(bars, 'c');

/** 多条同类均线：周期填 0 表示不画。 */
const maFamily = (label, fn) => (bars, p) => ({
  lines: ['n1', 'n2', 'n3', 'n4'].filter(k => p[k] > 0).map(k => line(k, `${label}${p[k]}`, fn(closes(bars), p[k]))),
});
const maParams = (...defs) => defs.map((d, i) => P(`n${i + 1}`, `周期 ${i + 1}（0 不画）`, d, 0, 500));

/** 分向上色的趋势线：多头段和空头段拆成两条，互相用 NaN 断开。tone 供图表取涨跌色。 */
const twoSided = (r, up, down) => [
  line('up', up, r.line.map((v, i) => (r.dir[i] > 0 ? v : NaN)), { tone: 'up' }),
  line('down', down, r.line.map((v, i) => (r.dir[i] < 0 ? v : NaN)), { tone: 'down' }),
];

function zigzagLine(bars, depth) {
  const out = nans(bars.length), pts = zigzag(bars, depth);
  pts.forEach((p, k) => {
    out[p.i] = p.price;
    const q = pts[k + 1];
    if (q) for (let i = p.i + 1; i < q.i; i++) out[i] = p.price + (q.price - p.price) * (i - p.i) / (q.i - p.i);
  });
  return out;
}

const REGISTRY = [
  // 主图
  ['ma', 'MA 均线', 'main', '近 n 根收盘价的平均；价格在均线上方且均线向上时，趋势偏强。', maParams(5, 10, 20, 60), maFamily('MA', sma)],
  ['ema', 'EMA 指数均线', 'main', '越近的价格权重越大，比 MA 转向更早，也更容易被短期波动带偏。', maParams(12, 26, 0, 0), maFamily('EMA', ema)],
  ['wma', 'WMA 加权均线', 'main', '权重按时间线性递减，灵敏度介于 MA 和 EMA 之间。', [P('n', '周期', 20, 1, 500)],
    (bars, p) => ({ lines: [line('wma', `WMA${p.n}`, wma(closes(bars), p.n))] })],
  ['hma', 'HMA 赫尔均线', 'main', '用加权均线相减来抵消滞后，线条平滑且转向快，看拐头方向。', [P('n', '周期', 20, 2, 500)],
    (bars, p) => ({ lines: [line('hma', `HMA${p.n}`, hma(closes(bars), p.n))] })],
  ['dema', 'DEMA 双重指数均线', 'main', '用两层 EMA 抵消一部分滞后，适合跟踪较快的趋势。', [P('n', '周期', 20, 1, 500)],
    (bars, p) => ({ lines: [line('dema', `DEMA${p.n}`, dema(closes(bars), p.n))] })],
  ['tema', 'TEMA 三重指数均线', 'main', '三层 EMA 组合，滞后更小，但在震荡里假信号更多。', [P('n', '周期', 20, 1, 500)],
    (bars, p) => ({ lines: [line('tema', `TEMA${p.n}`, tema(closes(bars), p.n))] })],
  ['bbi', 'BBI 多空线', 'main', '四条不同周期均线的平均，价格在线上方偏多、下方偏空。', [P('n1', '周期 1', 3), P('n2', '周期 2', 6), P('n3', '周期 3', 12), P('n4', '周期 4', 24)],
    (bars, p) => {
      const x = closes(bars), m = [p.n1, p.n2, p.n3, p.n4].map(n => sma(x, n));
      return { lines: [line('bbi', 'BBI', x.map((_, i) => (m[0][i] + m[1][i] + m[2][i] + m[3][i]) / 4))] };
    }],
  ['boll', 'BOLL 布林带', 'main', '均线上下各 k 倍标准差；带子收窄说明波动变小，触及上下轨说明价格偏离近期均值较远。', [P('n', '周期', 20, 2), P('k', '标准差倍数', 2, 0.5, 5, 0.1)],
    (bars, p) => {
      const b = boll(closes(bars), p.n, p.k);
      return { lines: [line('mid', '中轨', b.mid), line('up', '上轨', b.up), line('low', '下轨', b.low)] };
    }],
  ['donchian', 'DC 唐奇安通道', 'main', '近 n 根的最高价和最低价；收盘创出通道新高或新低常被当作突破信号。', [P('n', '周期', 20, 2)],
    (bars, p) => {
      const d = donchian(bars, p.n);
      return { lines: [line('up', '上轨', d.up), line('mid', '中轨', d.mid), line('low', '下轨', d.low)] };
    }],
  ['keltner', 'KC 肯特纳通道', 'main', '均线上下各 k 倍 ATR，比布林带平稳；价格走出通道说明动能较强。', [P('n', '均线周期', 20, 2), P('k', 'ATR 倍数', 2, 0.5, 6, 0.1), P('m', 'ATR 周期', 10)],
    (bars, p) => {
      const d = keltner(bars, p.n, p.k, p.m);
      return { lines: [line('mid', '中轨', d.mid), line('up', '上轨', d.up), line('low', '下轨', d.low)] };
    }],
  ['vwap', 'VWAP 成交量加权均价', 'main', '按成交量加权的平均成交价，常当作市场平均成本；分时每日重算，日线及以上取最近 n 根。', [P('n', '日线滚动根数', 20)],
    (bars, p) => ({ lines: [line('vwap', 'VWAP', isIntraday(bars) ? vwap(bars) : vwap(bars, p.n))] })],
  ['sar', 'SAR 抛物线转向', 'main', '点在价格下方为多头、上方为空头；价格碰到点即翻转，常用作移动止损。', [P('step', '步长', 0.02, 0.005, 0.2, 0.005), P('max', '上限', 0.2, 0.05, 1, 0.05)],
    (bars, p) => ({ lines: [{ key: 'sar', name: 'SAR', values: sar(bars, p.step, p.max), style: 'dots' }] })],
  ['supertrend', 'ST 超级趋势', 'main', '用 ATR 画出的跟踪线，收盘穿过才翻转；线在价格下方偏多，在上方偏空。', [P('n', 'ATR 周期', 10), P('k', 'ATR 倍数', 3, 0.5, 10, 0.1)],
    (bars, p) => ({ lines: twoSided(supertrend(bars, p.n, p.k), '多头线', '空头线') })],
  ['ichimoku', 'ICHIMOKU 一目均衡表', 'main', '价格在云带上方偏多、下方偏空，云带越厚支撑或压力越强；转换线上穿基准线为转强。', [P('n1', '转换线', 9, 2), P('n2', '基准线', 26, 2), P('n3', '先行带 B', 52, 2)],
    (bars, p) => {
      const k = ichimoku(bars, p.n1, p.n2, p.n3);
      return {
        lines: [
          line('tenkan', '转换线', k.tenkan), line('kijun', '基准线', k.kijun), line('chikou', '迟行线', k.chikou),
          // 两条 cloud 线围成云带：pair 指明另一条边，ahead 是末根之后的延伸
          { key: 'spanA', name: '先行带 A', values: k.spanA, style: 'cloud', pair: 'spanB', ahead: k.ahead.spanA },
          { key: 'spanB', name: '先行带 B', values: k.spanB, style: 'cloud', pair: 'spanA', ahead: k.ahead.spanB },
        ],
      };
    }],
  ['chandelier', 'CE 吊灯止损', 'main', '从近期最高价往下（或最低价往上）留出 k 倍 ATR 的止损线，收盘越线说明趋势可能结束。', [P('n', '周期', 22), P('k', 'ATR 倍数', 3, 0.5, 10, 0.1)],
    (bars, p) => ({ lines: twoSided(chandelier(bars, p.n, p.k), '多头止损', '空头止损') })],
  ['zigzag', 'ZIGZAG 之字转向', 'main', '只连接幅度超过设定值的高低点，便于看清波段；最后一段未确认，会随价格重画。', [P('pct', '转折幅度 %', 5, 0.5, 50, 0.5)],
    (bars, p) => ({ lines: [line('zigzag', `ZIGZAG ${p.pct}%`, zigzagLine(bars, p.pct / 100))] })],

  // 副图
  ['vol', 'VOL 成交量', 'sub', '柱高是成交量；上涨时放量、回落时缩量，通常说明走势得到资金配合。', [P('n1', '均量 1', 5, 0), P('n2', '均量 2', 10, 0)],
    (bars, p) => {
      const v = col(bars, 'v').map(x => x || 0);
      return { lines: [hist('vol', '成交量', v, { updown: true }), ...['n1', 'n2'].filter(k => p[k] > 0).map(k => line(k, `MA${p[k]}`, sma(v, p[k])))] };
    }],
  ['macd', 'MACD 指数平滑异同', 'sub', 'DIF 上穿 DEA 为转强、下穿为转弱；柱子是两者差的 2 倍，在零轴上方说明中期偏多。', [P('fast', '快线', 12), P('slow', '慢线', 26), P('signal', '信号线', 9)],
    (bars, p) => {
      const m = macd(closes(bars), p.fast, p.slow, p.signal);
      return { lines: [hist('hist', 'MACD', m.hist, { sign: true }), line('dif', 'DIF', m.dif), line('dea', 'DEA', m.dea)], levels: [0] };
    }],
  ['kdj', 'KDJ 随机指标', 'sub', '衡量收盘价在近期高低区间的位置；K 上穿 D 转强，高于 80 偏热、低于 20 偏冷，强趋势中会钝化。', [P('n', '周期', 9), P('m1', 'K 平滑', 3, 1, 50), P('m2', 'D 平滑', 3, 1, 50)],
    (bars, p) => {
      const r = kdj(bars, p.n, p.m1, p.m2);
      return { lines: [line('k', 'K', r.k), line('d', 'D', r.d), line('j', 'J', r.j)], levels: [20, 50, 80] };
    }],
  ['rsi', 'RSI 相对强弱', 'sub', '近期涨幅占总波动的比例；高于 70 偏热、低于 30 偏冷，50 是强弱分界。', [P('n1', '周期 1', 6, 0), P('n2', '周期 2', 12, 0), P('n3', '周期 3', 24, 0)],
    (bars, p) => ({ lines: ['n1', 'n2', 'n3'].filter(k => p[k] > 0).map(k => line(k, `RSI${p[k]}`, rsi(closes(bars), p[k]))), levels: [30, 50, 70], range: [0, 100] })],
  ['wr', 'WR 威廉指标', 'sub', '数值越大越接近近期最低价；高于 80 偏冷、低于 20 偏热（A 股口径，0–100）。', [P('n1', '周期 1', 10, 0), P('n2', '周期 2', 6, 0)],
    (bars, p) => ({ lines: ['n1', 'n2'].filter(k => p[k] > 0).map(k => line(k, `WR${p[k]}`, wr(bars, p[k]))), levels: [20, 50, 80], range: [0, 100] })],
  ['cci', 'CCI 顺势指标', 'sub', '价格偏离近期均值的程度；突破 +100 说明上涨加速，跌破 −100 说明下跌加速。', [P('n', '周期', 14)],
    (bars, p) => ({ lines: [line('cci', `CCI${p.n}`, cci(bars, p.n))], levels: [-100, 0, 100] })],
  ['atr', 'ATR 真实波幅', 'sub', '平均每根的波动幅度，含跳空；只说明波动大小，不说明方向，常用来定止损距离。', [P('n', '周期', 14)],
    (bars, p) => ({ lines: [line('atr', `ATR${p.n}`, atr(bars, p.n))] })],
  ['obv', 'OBV 能量潮', 'sub', '上涨日加成交量、下跌日减成交量；与价格背离时，提示走势可能缺少资金支持。', [P('m', '均线周期', 30, 0)],
    (bars, p) => {
      const o = obv(bars);
      return { lines: [line('obv', 'OBV', o), ...(p.m > 0 ? [line('ma', `MA${p.m}`, sma(o, p.m))] : [])] };
    }],
  ['adx', 'DMI 趋向指标', 'sub', 'PDI 高于 MDI 偏多、反之偏空；ADX 只衡量趋势强弱，高于 25 说明趋势明显。', [P('n', '周期', 14)],
    (bars, p) => {
      const d = adx(bars, p.n);
      return { lines: [line('pdi', 'PDI', d.pdi), line('mdi', 'MDI', d.mdi), line('adx', 'ADX', d.adx), line('adxr', 'ADXR', d.adxr)], levels: [25] };
    }],
  ['mfi', 'MFI 资金流量', 'sub', '带成交量的 RSI；高于 80 偏热、低于 20 偏冷。', [P('n', '周期', 14)],
    (bars, p) => ({ lines: [line('mfi', `MFI${p.n}`, mfi(bars, p.n))], levels: [20, 50, 80], range: [0, 100] })],
  ['cmf', 'CMF 蔡金资金流', 'sub', '收盘越靠近当根高点且成交越大，数值越高；大于 0 说明买盘占优。', [P('n', '周期', 20)],
    (bars, p) => ({ lines: [hist('cmf', `CMF${p.n}`, cmf(bars, p.n), { sign: true })], levels: [0] })],
  ['trix', 'TRIX 三重平滑', 'sub', '三次平滑后的单根变化率（%）；上穿信号线转强，过滤了短期噪音，适合看中长期。', [P('n', '周期', 12), P('m', '信号线', 9)],
    (bars, p) => { const t = pct(trix(closes(bars), p.n)); return { lines: [line('trix', 'TRIX', t), line('signal', 'MATRIX', sma(t, p.m))], levels: [0] }; }],
  ['dma', 'DMA 平行线差', 'sub', '短期均线减长期均线；DMA 上穿 AMA 转强，在零轴上方说明短期强于长期。', [P('fast', '短周期', 10), P('slow', '长周期', 50), P('m', '平滑', 10)],
    (bars, p) => { const d = dma(closes(bars), p.fast, p.slow, p.m); return { lines: [line('dma', 'DMA', d.dma), line('ama', 'AMA', d.ama)], levels: [0] }; }],
  ['bias', 'BIAS 乖离率', 'sub', '收盘价偏离均线的百分比；绝对值越大，回到均线附近的可能性通常越高。', [P('n1', '周期 1', 6, 0), P('n2', '周期 2', 12, 0), P('n3', '周期 3', 24, 0)],
    (bars, p) => ({ lines: ['n1', 'n2', 'n3'].filter(k => p[k] > 0).map(k => line(k, `BIAS${p[k]}`, pct(bias(closes(bars), p[k])))), levels: [0] })],
  ['psy', 'PSY 心理线', 'sub', '近 n 根中上涨根数的占比；高于 75 说明情绪偏热，低于 25 说明偏冷。', [P('n', '周期', 12), P('m', '均线', 6, 0)],
    (bars, p) => { const s = psy(closes(bars), p.n); return { lines: [line('psy', `PSY${p.n}`, s), ...(p.m > 0 ? [line('ma', `MA${p.m}`, sma(s, p.m))] : [])], levels: [25, 50, 75], range: [0, 100] }; }],
  ['roc', 'ROC 变动率', 'sub', '与 n 根前相比的涨跌幅（%）；上穿零轴说明动能转正。', [P('n', '周期', 12), P('m', '均线', 6, 0)],
    (bars, p) => { const r = pct(roc(closes(bars), p.n)); return { lines: [line('roc', `ROC${p.n}`, r), ...(p.m > 0 ? [line('ma', `MA${p.m}`, sma(r, p.m))] : [])], levels: [0] }; }],
  ['mom', 'MOM 动量', 'sub', '当前价减 n 根前的价格；数值扩大说明涨跌在加速，收窄说明动能减弱。', [P('n', '周期', 10), P('m', '均线', 6, 0)],
    (bars, p) => { const r = mom(closes(bars), p.n); return { lines: [line('mom', `MOM${p.n}`, r), ...(p.m > 0 ? [line('ma', `MA${p.m}`, sma(r, p.m))] : [])], levels: [0] }; }],
  ['aroon', 'AROON 阿隆', 'sub', '距离最近新高、新低过去了多久；上线高于 70 且下线低于 30 说明升势明显。', [P('n', '周期', 25, 2)],
    (bars, p) => { const a = aroon(bars, p.n); return { lines: [line('up', '上线', a.up), line('down', '下线', a.down)], levels: [30, 50, 70], range: [0, 100] }; }],
  ['stochrsi', 'STOCHRSI 随机 RSI', 'sub', 'RSI 在自身近期区间的位置，比 RSI 更敏感；高于 80 偏热、低于 20 偏冷。', [P('n', 'RSI 周期', 14), P('m', '区间周期', 14), P('k', 'K 平滑', 3, 1, 50), P('d', 'D 平滑', 3, 1, 50)],
    (bars, p) => { const s = stochRsi(closes(bars), p.n, p.m, p.k, p.d); return { lines: [line('k', 'K', s.k), line('d', 'D', s.d)], levels: [20, 50, 80], range: [0, 100] }; }],
  ['hv', 'HV 历史波动率', 'sub', '近 n 根对数收益的标准差，折算成年化百分比；越高说明价格起伏越大。', [P('n1', '周期 1', 20, 2), P('n2', '周期 2（0 不画）', 60, 0)],
    (bars, p) => { const y = barsPerYear(bars); return { lines: ['n1', 'n2'].filter(k => p[k] > 1).map(k => line(k, `HV${p[k]}`, pct(hv(closes(bars), p[k], y)))) }; }],
  ['volratio', 'VOLR 量比', 'sub', '当根成交量与前 n 根均量之比；大于 1 为放量，大于 2 说明成交明显活跃。', [P('n', '周期', 5)],
    (bars, p) => ({ lines: [line('volratio', '量比', volumeRatio(bars, p.n))], levels: [1] })],
  ['vr', 'VR 成交量变异率', 'sub', '上涨日成交量与下跌日成交量之比；高于 160 偏热，低于 70 偏冷。', [P('n', '周期', 26)],
    (bars, p) => ({ lines: [line('vr', `VR${p.n}`, vr(bars, p.n))], levels: [70, 100, 160] })],
];

/** 图表用的指标注册表。calc 会补齐默认参数，并把越界或无效的参数拉回允许范围。 */
export const INDICATORS = REGISTRY.map(([key, name, pane, desc, params, fn]) => ({
  key, name, pane, desc, params,
  calc(bars, input) {
    const p = {};
    for (const d of params) p[d.key] = isNum(input?.[d.key]) ? Math.min(d.max, Math.max(d.min, input[d.key])) : d.def;
    return { levels: [], range: [], ...fn(Array.isArray(bars) ? bars : [], p) };
  },
}));

export const indicator = key => INDICATORS.find(d => d.key === key);
