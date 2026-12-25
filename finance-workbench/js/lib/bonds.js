// 债券与收益率曲线（纯函数）。利率一律小数，价格按 face（默认 100）计。
// ytm 是名义年利率，按付息频率 freq 复利；只剩最后一次付息时改用单利，与 Excel PRICE、中债估值口径一致，
// 传 lastSimple:false 则始终复利（ICMA 口径）。

import { brent, dayNumber, dayString, isMonthEnd, shiftMonths } from './tvm.js';

const ok = (...xs) => xs.every(Number.isFinite);
const FREQS = [1, 2, 3, 4, 6, 12];

// ---------- 计息天数 ----------

const ymd = n => {
  const d = new Date(n * 86400000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};

const convOf = conv => {
  const key = String(conv ?? '').toUpperCase().replace(/\s/g, '');
  return { '30/360': '30/360', 'ACT/ACT': 'ACT/ACT', 'ACT/365': 'ACT/365', 'ACT/365F': 'ACT/365', 'ACT/360': 'ACT/360' }[key] ?? null;
};

function countDays(a, b, conv) {
  if (conv !== '30/360') return b - a;
  // 美国（SIA）30/360，规则有先后：先把 2 月末当 30 日，再处理 31 日
  let [y1, m1, d1] = ymd(a), [y2, m2, d2] = ymd(b);
  if (m1 === 2 && isMonthEnd(a)) {
    if (m2 === 2 && isMonthEnd(b)) d2 = 30;
    d1 = 30;
  }
  if (d2 === 31 && d1 >= 30) d2 = 30;
  if (d1 === 31) d1 = 30;
  return 360 * (y2 - y1) + 30 * (m2 - m1) + d2 - d1;
}

/** 两个日期之间的计息天数。conv：'30/360' | 'ACT/ACT' | 'ACT/365' | 'ACT/360' */
export function dayCount(a, b, conv = 'ACT/ACT') {
  const x = dayNumber(a), y = dayNumber(b), c = convOf(conv);
  return ok(x, y) && c ? countDays(x, y, c) : NaN;
}

/** 两个日期之间的年数。这里的 ACT/ACT 是 ISDA 口径（按平年、闰年分段）；债券应计利息用的是 ICMA 口径 */
export function yearFraction(a, b, conv = 'ACT/ACT') {
  const x = dayNumber(a), y = dayNumber(b), c = convOf(conv);
  if (!ok(x, y) || !c) return NaN;
  if (c === 'ACT/365') return (y - x) / 365;
  if (c !== 'ACT/ACT') return countDays(x, y, c) / 360;
  if (y < x) return -yearFraction(b, a, conv);
  let sum = 0;
  for (let from = x; from < y;) {
    const year = ymd(from)[0], start = Date.UTC(year, 0, 1) / 86400000, next = Date.UTC(year + 1, 0, 1) / 86400000;
    const to = Math.min(y, next);
    sum += (to - from) / (next - start);
    from = to;
  }
  return sum;
}

// ---------- 现金流 ----------

// 统一两种写法：years（剩余年数），或 settle + maturity（从到期日往回推付息日）。
// 每笔现金流的 n 是距结算日的付息周期数，首期可以是小数
function layout({ face = 100, coupon, freq = 2, years, settle, maturity, conv = 'ACT/ACT', eom = true, lastSimple = true } = {}) {
  const f = freq === 0 && coupon === 0 ? 1 : freq;
  if (!ok(face, coupon) || face <= 0 || coupon < 0 || !FREQS.includes(f)) return null;
  const c = face * coupon / f;
  let count, first, accrued, dates = null, info = {};
  if (maturity == null) {
    if (!ok(years) || years <= 0 || years > 200) return null;
    count = Math.ceil(years * f - 1e-9);
    first = years * f - (count - 1);
    accrued = c * (1 - first);
  } else {
    const end = dayNumber(maturity), now = dayNumber(settle), day = convOf(conv);
    if (!ok(end, now) || !day || end <= now || end - now > 73200) return null;
    dates = [end];
    let prev = end;
    while (prev > now) {
      prev = shiftMonths(end, -dates.length * 12 / f, eom);
      if (prev > now) dates.push(prev);
    }
    dates.reverse();
    count = dates.length;
    const period = { '30/360': 360 / f, 'ACT/360': 360 / f, 'ACT/365': 365 / f, 'ACT/ACT': dates[0] - prev }[day];
    const gone = countDays(prev, now, day);
    // ACT/365、ACT/360 的周期是名义长度，距下次付息要单独数；另两种与已计天数互补（同 Excel）
    const left = day === 'ACT/ACT' || day === '30/360' ? period - gone : dates[0] - now;
    first = left / period;
    accrued = c * gone / period;
    info = { prev: dayString(prev), next: dayString(dates[0]), accruedDays: gone, periodDays: period, now };
  }
  const flows = Array.from({ length: count }, (_, i) => {
    const n = first + i, principal = i === count - 1 ? face : 0;
    return { n: i + 1, date: dates ? dayString(dates[i]) : '', t: n / f, coupon: c, principal, amount: c + principal };
  });
  return { f, face, flows, accrued, info, simple: lastSimple && count === 1 };
}

/** 结算日之后的现金流 [{n,date,days,t,coupon,principal,amount}]；从到期日往回推，月末到期的付息日都落在月末（eom:false 关闭） */
export function schedule(bond) {
  const lay = bond?.maturity == null ? null : layout({ coupon: 0, ...bond });
  return lay ? lay.flows.map(x => ({ ...x, days: dayNumber(x.date) - lay.info.now })) : [];
}

// 折现因子及其对收益率的一、二阶导数
function dfAt(lay, t, y) {
  if (lay.simple) {
    const b = 1 + y * t;
    return b > 0 ? [1 / b, -t / (b * b), 2 * t * t / (b * b * b)] : [NaN, NaN, NaN];
  }
  const b = 1 + y / lay.f, n = t * lay.f;
  if (!(b > 0)) return [NaN, NaN, NaN];
  const v = b ** -n;
  return [v, -t * v / b, t * (n + 1) / lay.f * v / (b * b)];
}

function valueAt(lay, y) {
  let pv = 0, d1 = 0, d2 = 0, tw = 0;
  for (const x of lay.flows) {
    const [v, a, b] = dfAt(lay, x.t, y);
    pv += x.amount * v;
    d1 += x.amount * a;
    d2 += x.amount * b;
    tw += x.amount * v * x.t;
  }
  return { pv, d1, d2, tw };
}

/**
 * 由收益率算价格。期限用 years，或 settle + maturity（配 conv 计息规则）。
 * dirty 全价、clean 净价、accrued 应计利息；flows 附每笔的折现因子 df 和现值 pv。
 */
export function priceBond(input) {
  const { ytm: y, ...bond } = input ?? {};
  const lay = layout(bond);
  const dirty = lay && ok(y) ? valueAt(lay, y).pv : NaN;
  if (!ok(dirty)) return { dirty: NaN, clean: NaN, accrued: NaN, flows: [] };
  const { now, ...info } = lay.info;
  return {
    dirty, clean: dirty - lay.accrued, accrued: lay.accrued, ...info,
    flows: lay.flows.map(x => {
      const [df] = dfAt(lay, x.t, y);
      return { ...x, df, pv: x.amount * df };
    }),
  };
}

// 目标全价：优先 dirty，其次 price（净价）
const targetOf = (lay, { price, dirty }) => (ok(dirty) ? dirty : ok(price) ? price + lay.accrued : NaN);

function solveYield(lay, target) {
  if (!(target > 0)) return NaN;
  // 对数价格关于收益率近似线性，收敛快；下界取复利基数的 1%，容得下深度负利率
  const f = y => Math.log(valueAt(lay, y).pv) - Math.log(target);
  const lo = lay.simple ? -0.99 / lay.flows[0].t : -0.99 * lay.f;
  let hi = 1;
  while (f(hi) > 0 && hi < 1e6) hi *= 4;
  return f(lo) > 0 ? brent(f, lo, hi, 1e-15) : NaN;
}

/** 到期收益率。price 是净价，也可改传全价 dirty */
export function ytm(input) {
  const { price, dirty, ...bond } = input ?? {};
  const lay = layout(bond);
  return lay ? solveYield(lay, targetOf(lay, { price, dirty })) : NaN;
}

/**
 * 久期与凸性。给 ytm，或给 price（净价）/ dirty（全价）由函数反推收益率。
 * dv01 是收益率变动 1 个基点时全价的变动额；effective、effectiveConvexity 由收益率上下平移 bump 重新定价得到。
 */
export function duration(input) {
  const { ytm: y, price, dirty, bump = 0.0001, ...bond } = input ?? {};
  const lay = layout(bond);
  const rate = lay ? (ok(y) ? y : solveYield(lay, targetOf(lay, { price, dirty }))) : NaN;
  const p = ok(rate) ? valueAt(lay, rate) : { pv: NaN };
  if (!ok(p.pv)) return { macaulay: NaN, modified: NaN, convexity: NaN, dv01: NaN, effective: NaN, effectiveConvexity: NaN, dirty: NaN, clean: NaN, ytm: NaN };
  const up = valueAt(lay, rate + bump).pv, down = valueAt(lay, rate - bump).pv;
  const modified = -p.d1 / p.pv;
  return {
    macaulay: p.tw / p.pv,
    modified,
    convexity: p.d2 / p.pv,
    dv01: modified * p.pv / 10000,
    effective: (down - up) / (2 * bump * p.pv),
    effectiveConvexity: (up + down - 2 * p.pv) / (bump * bump * p.pv),
    dirty: p.pv, clean: p.pv - lay.accrued, ytm: rate,
  };
}

/**
 * 贴现国库券：贴现率、价格、货币市场收益率（ACT/360）与债券等价收益率互换，已知任意一个即可。
 * 超过 182 天的按美国财政部的半年复利口径算 bey。
 */
export function bill(input) {
  const { days, face = 100, price, discount, bey } = input ?? {};
  const n = days / 365, long = days > 182;
  let p = NaN;
  if (ok(days, face) && days > 0 && days <= 366 && face > 0) {
    if (ok(price)) p = price;
    else if (ok(discount)) p = face * (1 - discount * days / 360);
    else if (ok(bey)) p = long ? face / ((1 + bey / 2) * (1 + bey * (n - 0.5))) : face / (1 + bey * n);
  }
  if (!(p > 0)) return { price: NaN, discount: NaN, mmy: NaN, bey: NaN };
  const a = n / 2 - 0.25, c = 1 - face / p;
  return {
    price: p,
    discount: (1 - p / face) * 360 / days,
    mmy: (face / p - 1) * 360 / days,
    bey: long ? -2 * c / (n + Math.sqrt(n * n - 4 * a * c)) : (face / p - 1) / n,
  };
}

// ---------- 收益率曲线 ----------
// 曲线是 [{t, rate}]（零息利率，默认按年复利，可用 comp 改）或 [{t, df}]，bootstrap 的结果可直接传入。
// comp：'annual' | 'cont' | 每年计息次数。插值前统一换成 g(t) = −ln DF(t)。

const compOf = comp => (comp === 'cont' ? Infinity : comp === 'annual' ? 1 : comp);
const growth = (rate, t, m) => (m === Infinity ? rate * t : m * t * Math.log1p(rate / m));
const rateOf = (g, t, m) => (m === Infinity ? g / t : m * Math.expm1(g / (t * m)));

function knots(curve, comp) {
  const m = compOf(comp);
  if (!Array.isArray(curve) || !(m > 0)) return null;
  const list = curve
    .map(p => ({ t: p?.t, g: ok(p?.df) ? -Math.log(p.df) : growth(p?.rate ?? p?.zero, p?.t, m) }))
    .filter(p => ok(p.t, p.g) && p.t > 0)
    .sort((a, b) => a.t - b.t)
    .filter((p, i, all) => !i || p.t > all[i - 1].t);
  return list.length ? list : null;
}

// 返回 t → g(t)。首个节点之前零息利率持平，最后一个节点之后远期利率持平
function curveFn(list, method) {
  const n = list.length, last = list[n - 1];
  const z = list.map(p => p.g / p.t);
  if (method === 'cubic' && n > 2) {
    const h = [], s = [];
    for (let i = 0; i < n - 1; i++) {
      h.push(list[i + 1].t - list[i].t);
      s.push((z[i + 1] - z[i]) / h[i]);
    }
    const d = slopes(h, s), tail = z[n - 1] + last.t * d[n - 1];
    return t => {
      if (t <= list[0].t) return z[0] * t;
      if (t >= last.t) return last.g + tail * (t - last.t);
      const i = list.findIndex(p => p.t > t) - 1;
      const u = (t - list[i].t) / h[i], w = 1 - u;
      return t * (z[i] * w * w * (1 + 2 * u) + z[i + 1] * u * u * (1 + 2 * w) + h[i] * u * w * (d[i] * w - d[i + 1] * u));
    };
  }
  const tail = n > 1 ? (last.g - list[n - 2].g) / (last.t - list[n - 2].t) : z[0];
  return t => {
    if (t <= list[0].t) return z[0] * t;
    if (t >= last.t) return last.g + tail * (t - last.t);
    const i = list.findIndex(p => p.t > t);
    const a = list[i - 1], b = list[i];
    return a.g + (b.g - a.g) * (t - a.t) / (b.t - a.t);
  };
}

// Fritsch–Butland 单调三次插值的节点斜率（与 SciPy PchipInterpolator 相同）
function slopes(h, s) {
  const n = s.length + 1, d = new Array(n);
  for (let i = 1; i < n - 1; i++) {
    const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
    d[i] = s[i - 1] * s[i] > 0 ? (a + b) / (a / s[i - 1] + b / s[i]) : 0;
  }
  const edge = (h0, h1, s0, s1) => {
    const e = ((2 * h0 + h1) * s0 - h0 * s1) / (h0 + h1);
    if (Math.sign(e) !== Math.sign(s0)) return 0;
    return Math.sign(s0) !== Math.sign(s1) && Math.abs(e) > 3 * Math.abs(s0) ? 3 * s0 : e;
  };
  d[0] = edge(h[0], h[1], s[0], s[1]);
  d[n - 1] = edge(h[n - 2], h[n - 3], s[n - 2], s[n - 3]);
  return d;
}

/** 曲线上 t 年的零息利率。method：'loglinear'（贴现因子对数线性）| 'cubic'（零息利率单调三次） */
export function interp(curve, t, opt) {
  const { method = 'loglinear', comp = 'annual' } = opt ?? {};
  const list = knots(curve, comp);
  if (!list || !ok(t) || t < 0) return NaN;
  const at = Math.max(t, 1e-9);
  return rateOf(curveFn(list, method)(at), at, compOf(comp));
}

/** 曲线上 t 年的贴现因子 */
export function discount(curve, t, opt) {
  const { method = 'loglinear', comp = 'annual' } = opt ?? {};
  const list = knots(curve, comp);
  return list && ok(t) && t >= 0 ? Math.exp(-curveFn(list, method)(t)) : NaN;
}

/** t1 到 t2 年之间的年化远期利率 */
export function forward(curve, t1, t2, opt) {
  const { method = 'loglinear', comp = 'annual' } = opt ?? {};
  const list = knots(curve, comp);
  if (!list || !ok(t1, t2) || t1 < 0 || t2 <= t1) return NaN;
  const g = curveFn(list, method);
  return rateOf(g(t2) - g(t1), t2 - t1, compOf(comp));
}

/**
 * 由平价收益率曲线 [{t, rate}] 逐点剥出零息曲线，中间的付息日用对数线性贴现因子插值。
 * 也接受债券报价 {t, coupon, price}（面值 100 的全价）。freq 是付息频率，可在单点上覆盖。
 * 返回 [{t, par, zero, rate, df, fwd}]：zero 与 rate 相同，按年复利；fwd 是上一节点到本节点的远期利率。
 */
export function bootstrap(points, opt) {
  const { freq = 1 } = opt ?? {};
  if (!Array.isArray(points)) return [];
  const input = points.filter(p => ok(p?.t) && p.t > 0).sort((a, b) => a.t - b.t);
  const known = [];
  const out = [];
  for (const p of input) {
    const f = p.freq ?? freq;
    if (!FREQS.includes(f) || p.t > 200 || (known.length && p.t <= known[known.length - 1].t)) return [];
    const quoted = ok(p.price), rate = quoted ? p.coupon ?? 0 : p.rate;
    if (!ok(rate)) return [];
    const flows = [];
    for (let t = p.t; t > 1e-9; t -= 1 / f) flows.push(t);
    const last = known[known.length - 1] ?? { t: 0, g: 0 };
    const value = fwd => {
      const g = curveFn([...known, { t: p.t, g: last.g + fwd * (p.t - last.t) }], 'loglinear');
      let sum = Math.exp(-g(p.t));
      flows.forEach((t, i) => {
        // 平价债的首期不足一个周期时按比例付息，债券报价则付足额
        const span = i === flows.length - 1 && !quoted ? t : 1 / f;
        sum += rate * span * Math.exp(-g(t));
      });
      return sum - (quoted ? p.price / 100 : 1);
    };
    const fwd = brent(value, -2, 20, 1e-15);
    if (!ok(fwd)) return [];
    const g = last.g + fwd * (p.t - last.t), zero = Math.expm1(g / p.t);
    known.push({ t: p.t, g });
    out.push({ t: p.t, par: quoted ? NaN : rate, zero, rate: zero, df: Math.exp(-g), fwd: Math.expm1(fwd) });
  }
  return out;
}

// ---------- Nelson–Siegel(–Svensson) ----------

const load1 = x => (x < 1e-8 ? 1 - x / 2 : -Math.expm1(-x) / x);
const load2 = x => load1(x) - Math.exp(-x);

/** p = {b0, b1, b2, tau}，Svensson 另加 {b3, tau2}；tau 是衰减时间（年） */
export function nelsonSiegel(p, t) {
  if (!p || !ok(p.b0, p.b1, p.b2, p.tau, t) || p.tau <= 0 || t < 0) return NaN;
  const base = p.b0 + p.b1 * load1(t / p.tau) + p.b2 * load2(t / p.tau);
  return p.b3 ? (p.tau2 > 0 ? base + p.b3 * load2(t / p.tau2) : NaN) : base;
}

/**
 * 最小二乘拟合：给定 tau 时其余参数是线性的，所以在 tau 上做网格搜索再精修。
 * 返回 {b0,b1,b2,tau,(b3,tau2),rmse,fitted:[{t,rate,fit,err}]}
 */
export function fitNS(points, opt) {
  const { svensson = false } = opt ?? {};
  const data = (Array.isArray(points) ? points : []).map(p => ({ t: p?.t, rate: p?.rate ?? p?.zero })).filter(p => ok(p.t, p.rate) && p.t > 0);
  const bad = { b0: NaN, b1: NaN, b2: NaN, tau: NaN, ...(svensson && { b3: NaN, tau2: NaN }), rmse: NaN, fitted: [] };
  if (data.length < (svensson ? 6 : 4)) return bad;
  const rates = data.map(p => p.rate);
  // x 是 [ln tau] 或 [ln tau, ln tau2]
  const solve = x => {
    const [tau, tau2] = x.map(Math.exp);
    const rows = data.map(p => [1, load1(p.t / tau), load2(p.t / tau), ...(tau2 ? [load2(p.t / tau2)] : [])]);
    const b = leastSquares(rows, rates);
    if (!b) return { x, sse: Infinity };
    const res = rows.map((row, i) => row.reduce((v, z, k) => v + z * b[k], 0) - rates[i]);
    return { x, b, res, sse: res.reduce((v, e) => v + e * e, 0) };
  };
  const at = x => (x.length > 1 && x[1] - x[0] < 0.1 ? { x, sse: Infinity } : solve(x));

  // tau 限制在 0.1 到 30 年，按对数等距取起点
  const size = svensson ? 30 : 80, lo = Math.log(0.1), hi = Math.log(30);
  const grid = Array.from({ length: size }, (_, i) => lo + i / (size - 1) * (hi - lo));
  const cells = (svensson ? grid.flatMap(u => grid.map(v => [u, v])) : grid.map(u => [u])).map(at).filter(c => c.b).sort((u, v) => u.sse - v.sse);
  // 起点彼此隔开，避免都落在同一个谷里
  const starts = [];
  for (const c of cells) {
    if (starts.length < 8 && starts.every(o => Math.hypot(...o.x.map((v, k) => v - c.x[k])) > 0.6)) starts.push(c);
  }
  // Levenberg–Marquardt 精修：tau 与 tau2 高度相关，逐坐标搜索会在狭长的谷底停滞
  const polish = start => {
    let cur = start;
    for (let i = 0, damp = 1e-3; i < 80 && damp < 1e9; i++) {
      const cols = cur.x.map((_, k) => {
        const [up, down] = [1e-4, -1e-4].map(h => solve(cur.x.map((v, j) => (j === k ? v + h : v))));
        return up.b && down.b ? up.res.map((v, j) => (v - down.res[j]) / 2e-4) : null;
      });
      if (cols.includes(null)) break;
      const ridge = cols.map((c, k) => cols.map((_, j) => (j === k ? Math.sqrt(damp) * Math.hypot(...c) : 0)));
      const step = leastSquares([...data.map((_, j) => cols.map(c => c[j])), ...ridge], [...cur.res.map(v => -v), ...ridge.map(() => 0)]);
      if (!step) break;
      const next = at(cur.x.map((v, k) => Math.min(hi, Math.max(lo, v + step[k]))));
      if (!(next.sse < cur.sse)) { damp *= 10; continue; }
      const done = cur.sse - next.sse < 1e-13 * cur.sse;
      cur = next;
      damp /= 10;
      if (done) break;
    }
    return cur;
  };
  if (!starts.length) return bad;
  const best = starts.map(polish).reduce((u, v) => (v.sse < u.sse ? v : u));
  const [b0, b1, b2, b3] = best.b, [tau, tau2] = best.x.map(Math.exp);
  const p = { b0, b1, b2, tau, ...(svensson && { b3, tau2 }) };
  const fitted = data.map(d => {
    const fit = nelsonSiegel(p, d.t);
    return { t: d.t, rate: d.rate, fit, err: fit - d.rate };
  });
  return { ...p, rmse: Math.sqrt(best.sse / data.length), fitted };
}

// 修正 Gram–Schmidt 求最小二乘，列接近共线时比法方程稳定；共线返回 null
function leastSquares(rows, y) {
  const n = rows.length, k = rows[0].length;
  const q = Array.from({ length: k }, (_, j) => rows.map(r => r[j])), r = q.map(() => new Array(k).fill(0));
  const rhs = [...y], c = new Array(k);
  for (let j = 0; j < k; j++) {
    const norm = Math.sqrt(q[j].reduce((s, v) => s + v * v, 0));
    if (!(norm > 1e-9 * Math.sqrt(n))) return null;
    r[j][j] = norm;
    q[j] = q[j].map(v => v / norm);
    for (let l = j + 1; l < k; l++) {
      r[j][l] = q[j].reduce((s, v, i) => s + v * q[l][i], 0);
      q[l] = q[l].map((v, i) => v - r[j][l] * q[j][i]);
    }
    c[j] = q[j].reduce((s, v, i) => s + v * rhs[i], 0);
    for (let i = 0; i < n; i++) rhs[i] -= c[j] * q[j][i];
  }
  for (let j = k - 1; j >= 0; j--) {
    for (let l = j + 1; l < k; l++) c[j] -= r[j][l] * c[l];
    c[j] /= r[j][j];
  }
  return c;
}

// ---------- 基于曲线的分析 ----------

// 把债券放到零息曲线上，用固定的 Z 利差对齐当前价格；没给曲线时以自身收益率作平坦曲线
function onCurve({ curve, method = 'loglinear', comp = 'annual', ytm: y, price, dirty, ...bond }) {
  const lay = layout(bond);
  if (!lay) return null;
  const known = targetOf(lay, { price, dirty });
  const target = ok(known) ? known : ok(y) ? valueAt(lay, y).pv : NaN;
  if (!(target > 0)) return null;
  let m, zero;
  if (curve) {
    const list = knots(curve, comp);
    if (!list) return null;
    const g = curveFn(list, method);
    m = compOf(comp);
    zero = t => rateOf(g(Math.max(t, 1e-9)), Math.max(t, 1e-9), m);
  } else {
    const flat = ok(y) ? y : solveYield(lay, target);
    if (!ok(flat)) return null;
    m = lay.f;
    zero = () => flat;
  }
  // roll 年后尚未支付的现金流，按 零息利率 + 利差 + 额外变动 move(t) 折现
  const value = (spread, move = () => 0, roll = 0) => {
    let sum = 0;
    for (const x of lay.flows) {
      const t = x.t - roll;
      if (t > 1e-9 || !roll) sum += x.amount * Math.exp(-growth(zero(t) + spread + move(t), t, m));
    }
    return sum;
  };
  const f = s => Math.log(value(s)) - Math.log(target);
  // 利差下界受限于折现基数必须为正
  const lowest = Math.min(...lay.flows.map(x => zero(x.t)));
  const lo = m === Infinity ? -5 : -0.99 * m - lowest;
  let hi = 1;
  while (f(hi) > 0 && hi < 1e4) hi *= 4;
  const spread = f(lo) > 0 ? brent(f, lo, hi, 1e-15) : NaN;
  return ok(spread) ? { lay, value, spread, target } : null;
}

/** Z 利差：零息曲线整体加多少后，折现值等于债券全价（price 净价，或 dirty 全价）。口径随曲线的 comp */
export function zSpread(opt) {
  if (!opt?.curve) return NaN;
  return onCurve(opt)?.spread ?? NaN;
}

const KEYS = [0.5, 1, 2, 3, 5, 7, 10, 20, 30];

/**
 * 关键利率久期：逐个关键期限把零息利率上下推 bump（相邻期限间按三角形衰减）后重新定价。
 * 参数同 zSpread，另可用 ytm 代替 curve（平坦曲线）。返回 [{t, duration, dv01}]，duration 之和约等于有效久期。
 */
export function keyRates(input) {
  const { tenors = KEYS, bump = 0.0001, ...opt } = input ?? {};
  const c = onCurve(opt);
  const ks = Array.isArray(tenors) ? tenors.filter(t => t > 0).sort((a, b) => a - b) : [];
  if (!c || !ks.length || !(bump > 0)) return [];
  const weight = i => t => {
    const a = ks[i - 1], k = ks[i], b = ks[i + 1];
    if (t <= k) return a === undefined ? 1 : Math.max(0, (t - a) / (k - a));
    return b === undefined ? 1 : Math.max(0, (b - t) / (b - k));
  };
  return ks.map((t, i) => {
    const w = weight(i);
    const up = c.value(c.spread, x => bump * w(x)), down = c.value(c.spread, x => -bump * w(x));
    const d = (down - up) / (2 * bump * c.target);
    return { t, duration: d, dv01: d * c.target / 10000 };
  });
}

/**
 * 利率情景。shift 平行移动；twist 是 10 年与 2 年利差的变化（正 = 变陡，2 年动 −twist/2、10 年动 +twist/2，中间线性、两端持平）；
 * roll 是持有年数（赚票息并沿曲线下滑）。bond 的参数同 keyRates，可带 curve。
 * parts 依次为 持有、平移、扭曲 三步的损益；approx 是平移那一步的久期、凸性近似。
 */
export function scenario(input) {
  const { bond, curve, shift = 0, twist = 0, roll = 0 } = input ?? {};
  const c = bond && ok(shift, twist, roll) && roll >= 0 ? onCurve({ ...bond, ...(curve && { curve }) }) : null;
  if (!c) {
    return {
      before: NaN, after: NaN, coupons: NaN, pnl: NaN, pct: NaN,
      parts: { roll: NaN, shift: NaN, twist: NaN }, approx: { duration: NaN, convexity: NaN, residual: NaN },
    };
  }
  const tilt = t => twist * (Math.min(10, Math.max(2, t)) - 6) / 8;
  const at = (s, k) => c.value(c.spread, t => s + k * tilt(t), roll);
  const coupons = roll ? c.lay.flows.filter(x => x.t - roll <= 1e-9).reduce((s, x) => s + x.amount, 0) : 0;
  const held = at(0, 0), moved = at(shift, 0), after = at(shift, 1);
  const h = 0.0005, up = at(h, 0), down = at(-h, 0);
  const first = (up - down) / (2 * h) * shift, second = (up + down - 2 * held) / (h * h) * shift * shift / 2;
  const pnl = after + coupons - c.target;
  return {
    before: c.target, after, coupons, pnl, pct: pnl / c.target,
    parts: { roll: held + coupons - c.target, shift: moved - held, twist: after - moved },
    approx: { duration: first, convexity: second, residual: moved - held - first - second },
  };
}
