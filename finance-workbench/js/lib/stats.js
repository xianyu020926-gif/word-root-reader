// 统计与线性代数。纯函数，不抛错：样本不足或无定义时返回 NaN 或空数组。
// 缺失值（NaN、±Infinity）按 pandas 的习惯处理：单序列直接剔除，成对或成组的序列整行剔除。

const isNum = Number.isFinite;
const list = x => (x && typeof x.length === 'number' && typeof x !== 'string' ? x : []);

/** 剔除缺失值；全部有效时返回原数组，避免拷贝。 */
export function finite(x) {
  const a = list(x);
  for (let i = 0; i < a.length; i++) if (!isNum(a[i])) return Array.prototype.filter.call(a, isNum);
  return a;
}

function finitePairs(x, y) {
  const a = list(x), b = list(y), n = Math.min(a.length, b.length), xs = [], ys = [];
  for (let i = 0; i < n; i++) if (isNum(a[i]) && isNum(b[i])) { xs.push(a[i]); ys.push(b[i]); }
  return [xs, ys];
}

/** 时间统一成毫秒。接受毫秒数、Date、'YYYY-MM-DD'（按 UTC 零点）、'YYYY-MM' 和 ISO 字符串。 */
export function toMs(t) {
  if (typeof t === 'number') return t;
  if (t instanceof Date) return t.getTime();
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(t ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +(m[3] || 1)) : Date.parse(t);
}

// ───────────────────────── 描述统计 ─────────────────────────

export function mean(x) {
  const a = finite(x);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : NaN;
}

/** 中心矩之和 Σ(x−m)²、³、⁴。先减首个元素再求均值，常数序列因此得到严格的 0。 */
function moments(a) {
  const n = a.length, x0 = a[0];
  let m = 0;
  for (let i = 0; i < n; i++) m += a[i] - x0;
  m /= n;
  let s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - x0 - m, d2 = d * d;
    s1 += d; s2 += d2; s3 += d2 * d; s4 += d2 * d2;
  }
  return { n, mean: x0 + m, s2: Math.max(0, s2 - s1 * s1 / n), s3, s4 };
}

export function variance(x, ddof = 1) {
  const a = finite(x);
  return a.length > ddof && a.length ? moments(a).s2 / (a.length - ddof) : NaN;
}

export const std = (x, ddof = 1) => Math.sqrt(variance(x, ddof));

/** 偏度。默认是样本修正口径（同 Excel SKEW、pandas）；bias=true 为总体矩口径（同 scipy 默认）。 */
export function skew(x, bias = false) {
  const a = finite(x), n = a.length;
  if (n < (bias ? 1 : 3)) return NaN;
  const { s2, s3 } = moments(a);
  if (!(s2 > 0)) return NaN;
  const g = (s3 / n) / Math.pow(s2 / n, 1.5);
  return bias ? g : g * Math.sqrt(n * (n - 1)) / (n - 2);
}

/** 超额峰度（正态为 0）。默认是样本修正口径（同 Excel KURT、pandas）；bias=true 为总体矩口径。 */
export function kurt(x, bias = false) {
  const a = finite(x), n = a.length;
  if (n < (bias ? 1 : 4)) return NaN;
  const { s2, s4 } = moments(a);
  if (!(s2 > 0)) return NaN;
  const g = (s4 / n) / Math.pow(s2 / n, 2) - 3;
  return bias ? g : (n - 1) / ((n - 2) * (n - 3)) * ((n + 1) * g + 6);
}

/** 对已升序数组取分位数，线性插值（同 numpy 默认）。 */
export function quantileSorted(s, p) {
  const n = s.length;
  if (!n || !(p >= 0 && p <= 1)) return NaN;
  const h = (n - 1) * p, i = Math.floor(h);
  return i + 1 < n ? s[i] + (s[i + 1] - s[i]) * (h - i) : s[n - 1];
}

/** 分位数，p 可以是单个数或数组。 */
export function quantile(x, p) {
  const s = Float64Array.from(finite(x)).sort();
  return Array.isArray(p) ? p.map(q => quantileSorted(s, q)) : quantileSorted(s, p);
}

export const median = x => quantile(x, 0.5);

export function histogram(x, bins) {
  const a = finite(x), n = a.length;
  if (!n) return [];
  const k = Math.max(1, Math.floor(bins > 0 ? bins : Math.min(60, Math.ceil(Math.sqrt(n)))));
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; }
  if (lo === hi) { lo -= 0.5; hi += 0.5; }
  const edge = i => (i === k ? hi : lo + (hi - lo) * i / k);
  const out = Array.from({ length: k }, (_, i) => ({ lo: edge(i), hi: edge(i + 1), n: 0 }));
  for (let i = 0; i < n; i++) {
    let j = Math.min(k - 1, Math.floor((a[i] - lo) / (hi - lo) * k));
    if (a[i] < out[j].lo) j--;
    else if (j < k - 1 && a[i] >= out[j].hi) j++;
    out[j].n++;
  }
  return out;
}

// ───────────────────────── 相关与回归 ─────────────────────────

function crossMoments(xs, ys) {
  const n = xs.length, x0 = xs[0], y0 = ys[0];
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i] - x0; my += ys[i] - y0; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - x0 - mx, dy = ys[i] - y0 - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  return { n, mx: x0 + mx, my: y0 + my, sxx, syy, sxy };
}

const clampCorr = r => Math.max(-1, Math.min(1, r));

export function cov(x, y, ddof = 1) {
  const [xs, ys] = finitePairs(x, y);
  return xs.length > ddof && xs.length ? crossMoments(xs, ys).sxy / (xs.length - ddof) : NaN;
}

/** 皮尔逊相关系数；任一序列零方差时无定义，返回 NaN。 */
export function corr(x, y) {
  const [xs, ys] = finitePairs(x, y);
  if (xs.length < 2) return NaN;
  const { sxx, syy, sxy } = crossMoments(xs, ys);
  return sxx > 0 && syy > 0 ? clampCorr(sxy / Math.sqrt(sxx) / Math.sqrt(syy)) : NaN;
}

/** 协方差矩阵。list 是若干条等长序列；任一序列缺失的那一行整行剔除，保证结果半正定。 */
export function covMatrix(series, ddof = 1) {
  const cols = list(series), k = cols.length;
  if (!k) return [];
  const len = Math.min(...Array.from(cols, c => list(c).length)), rows = [];
  for (let i = 0; i < len; i++) {
    let ok = true;
    for (let j = 0; j < k && ok; j++) ok = isNum(cols[j][i]);
    if (ok) rows.push(i);
  }
  const n = rows.length;
  if (n <= ddof || !n) return Array.from({ length: k }, () => new Array(k).fill(NaN));
  const centered = Array.from(cols, c => {
    const x0 = c[rows[0]];
    let m = 0;
    for (const i of rows) m += c[i] - x0;
    m /= n;
    return Float64Array.from(rows, i => c[i] - x0 - m);
  });
  const out = Array.from({ length: k }, () => new Array(k));
  for (let a = 0; a < k; a++) for (let b = a; b < k; b++) {
    const u = centered[a], v = centered[b];
    let s = 0;
    for (let i = 0; i < n; i++) s += u[i] * v[i];
    out[a][b] = out[b][a] = s / (n - ddof);
  }
  return out;
}

export function corrMatrix(series) {
  const c = covMatrix(series), sd = c.map((r, i) => Math.sqrt(r[i]));
  return c.map((r, i) => r.map((v, j) => {
    if (!(sd[i] > 0 && sd[j] > 0)) return NaN;
    return i === j ? 1 : clampCorr(v / sd[i] / sd[j]);
  }));
}

/** 一元最小二乘 y = a + b·x。se、t 属于斜率 b；seA、tA 属于截距；s 是残差标准差（自由度 n−2）。 */
export function linreg(x, y) {
  const [xs, ys] = finitePairs(x, y), n = xs.length;
  const none = { a: NaN, b: NaN, r2: NaN, se: NaN, t: NaN, n, seA: NaN, tA: NaN, s: NaN };
  if (n < 2) return none;
  const { mx, my, sxx, syy, sxy } = crossMoments(xs, ys);
  if (!(sxx > 0)) return none;
  const b = sxy / sxx, a = my - b * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) { const e = ys[i] - my - b * (xs[i] - mx); sse += e * e; }
  const s = n > 2 ? Math.sqrt(sse / (n - 2)) : NaN;
  const se = s / Math.sqrt(sxx), seA = s * Math.sqrt(1 / n + mx * mx / sxx);
  return { a, b, r2: syy > 0 ? 1 - sse / syy : NaN, se, t: b / se, n, seA, tA: a / seA, s };
}

// ───────────────────────── 收益与回撤 ─────────────────────────

/** 简单收益率，比价格少一个；前值不是正数时为 NaN。 */
export function returns(closes) {
  const c = list(closes), out = [];
  for (let i = 1; i < c.length; i++) out.push(c[i - 1] > 0 ? c[i] / c[i - 1] - 1 : NaN);
  return out;
}

export function logReturns(closes) {
  const c = list(closes), out = [];
  for (let i = 1; i < c.length; i++) out.push(c[i - 1] > 0 && c[i] > 0 ? Math.log(c[i] / c[i - 1]) : NaN);
  return out;
}

/** 收益率还原成净值，首项是 v0，所以比 rets 多一个：cumulate(returns(c), c[0]) 等于 c。缺失收益按 0 处理。 */
export function cumulate(rets, v0 = 1) {
  const r = list(rets), out = [v0];
  for (let i = 0; i < r.length; i++) out.push(out[i] * (1 + (isNum(r[i]) ? r[i] : 0)));
  return out;
}

/**
 * 回撤。series 与 values 等长且 ≤ 0；max 是其中最深的一次（负数，如 −0.25）。
 * peak / trough / recovery 是下标，未收复时 recovery 为 NaN；length 是从高点到收复（或到末尾）的根数。
 */
export function drawdown(values) {
  const v = list(values), n = v.length, series = new Array(n);
  let top = NaN, topAt = NaN, max = n ? 0 : NaN, peak = NaN, trough = NaN;
  for (let i = 0; i < n; i++) {
    if (!isNum(v[i])) { series[i] = NaN; continue; }
    if (!(v[i] < top)) { top = v[i]; topAt = i; }
    series[i] = top > 0 ? v[i] / top - 1 : NaN;
    if (series[i] < max) { max = series[i]; peak = topAt; trough = i; }
  }
  let recovery = NaN;
  for (let i = trough + 1; i < n; i++) if (v[i] >= v[peak]) { recovery = i; break; }
  const length = isNum(peak) ? (isNum(recovery) ? recovery : n - 1) - peak : 0;
  return { series, max, peak, trough, recovery, length };
}

// ───────────────────────── 滚动窗口 ─────────────────────────

const nanArray = n => new Array(n).fill(NaN);
const isMissing = v => typeof v === 'number' && !isNum(v);

/** 滚动计算，fn(窗口数组, 末根下标)。窗口未满或含缺失值时为 NaN。 */
export function rolling(x, n, fn) {
  const a = list(x), out = nanArray(a.length);
  if (!(n >= 1)) return out;
  let bad = 0;
  for (let i = 0; i < a.length; i++) {
    if (isMissing(a[i])) bad++;
    if (i >= n && isMissing(a[i - n])) bad--;
    if (i >= n - 1 && !bad) out[i] = fn(Array.prototype.slice.call(a, i - n + 1, i + 1), i);
  }
  return out;
}

/** 滚动相关系数，O(N)。每满一个窗口重新求和一次，避免增量加减的误差一路累积。 */
export function rollingCorr(x, y, n) {
  const a = list(x), b = list(y), len = Math.min(a.length, b.length), out = nanArray(len);
  if (!(n >= 2)) return out;
  let rx = 0, ry = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, bad = 0, runX = 0, runY = 0;
  const add = (i, sign) => {
    if (!isNum(a[i]) || !isNum(b[i])) { bad += sign; return; }
    const dx = a[i] - rx, dy = b[i] - ry;
    sx += sign * dx; sy += sign * dy;
    sxx += sign * dx * dx; syy += sign * dy * dy; sxy += sign * dx * dy;
  };
  for (let i = 0; i < len; i++) {
    runX = i && a[i] === a[i - 1] ? runX + 1 : 1;
    runY = i && b[i] === b[i - 1] ? runY + 1 : 1;
    if (i % n === 0) {
      rx = isNum(a[i]) ? a[i] : 0; ry = isNum(b[i]) ? b[i] : 0;
      sx = sy = sxx = syy = sxy = bad = 0;
      for (let j = Math.max(0, i - n + 1); j <= i; j++) add(j, 1);
    } else {
      add(i, 1);
      if (i >= n) add(i - n, -1);
    }
    if (i < n - 1 || bad || runX >= n || runY >= n) continue;
    const vx = sxx - sx * sx / n, vy = syy - sy * sy / n;
    if (vx > 0 && vy > 0) out[i] = clampCorr((sxy - sx * sy / n) / Math.sqrt(vx) / Math.sqrt(vy));
  }
  return out;
}

/** RiskMetrics 指数加权波动率：σ²ₜ = λσ²ₜ₋₁ + (1−λ)r²ₜ，以首个 r² 起步。每期口径，未年化。 */
export function ewmaVol(rets, lambda = 0.94) {
  const r = list(rets), out = nanArray(r.length);
  let v = NaN;
  for (let i = 0; i < r.length; i++) {
    if (isNum(r[i])) v = isNum(v) ? lambda * v + (1 - lambda) * r[i] * r[i] : r[i] * r[i];
    out[i] = Math.sqrt(v);
  }
  return out;
}

// ───────────────────────── 正态分布 ─────────────────────────

const poly = (c, x) => { let s = c[0]; for (let i = 1; i < c.length; i++) s = s * x + c[i]; return s; };

// W. J. Cody (1969) 有理逼近，双精度下相对误差约 1e-16，尾部同样准确。系数从最高次排起。
const ERF_P = [1.85777706184603153e-1, 3.16112374387056560, 1.13864154151050156e2, 3.77485237685302021e2, 3.20937758913846947e3];
const ERF_Q = [1, 2.36012909523441209e1, 2.44024637934444173e2, 1.28261652607737228e3, 2.84423683343917062e3];
const ERFC_P = [2.15311535474403846e-8, 5.64188496988670089e-1, 8.88314979438837594, 6.61191906371416295e1, 2.98635138197400131e2,
  8.81952221241769090e2, 1.71204761263407058e3, 2.05107837782607147e3, 1.23033935479799725e3];
const ERFC_Q = [1, 1.57449261107098347e1, 1.17693950891312499e2, 5.37181101862009858e2, 1.62138957456669019e3,
  3.29079923573345963e3, 4.36261909014324716e3, 3.43936767414372164e3, 1.23033935480374942e3];
const TAIL_P = [1.63153871373020978e-2, 3.05326634961232344e-1, 3.60344899949804439e-1, 1.25781726111229246e-1, 1.60837851487422766e-2, 6.58749161529837803e-4];
const TAIL_Q = [1, 2.56852019228982242, 1.87295284992346725, 5.27905102951428412e-1, 6.05183413124413191e-2, 2.33520497626869185e-3];

export function erfc(x) {
  if (Number.isNaN(x)) return NaN;
  const y = Math.abs(x);
  if (y <= 0.46875) { const z = y * y; return 1 - x * poly(ERF_P, z) / poly(ERF_Q, z); }
  let r;
  if (y > 27) r = 0;
  else {
    // exp(−y²) 拆成两段相乘，避免 y² 舍入在尾部被放大
    const q = Math.trunc(y * 16) / 16, e = Math.exp(-q * q) * Math.exp(-(y - q) * (y + q));
    if (y <= 4) r = e * poly(ERFC_P, y) / poly(ERFC_Q, y);
    else { const z = 1 / (y * y); r = e / y * (0.56418958354775628695 - z * poly(TAIL_P, z) / poly(TAIL_Q, z)); }
  }
  return x < 0 ? 2 - r : r;
}

export const normCdf = x => 0.5 * erfc(-x / Math.SQRT2);
export const normPdf = x => Math.exp(-0.5 * x * x) / 2.5066282746310005024;

// Wichura (1988) AS241 PPND16，相对误差约 1e-16。系数从最高次排起。
const INV_A = [2.5090809287301226727e3, 3.3430575583588128105e4, 6.7265770927008700853e4, 4.5921953931549871457e4, 1.3731693765509461125e4, 1.9715909503065514427e3, 1.3314166789178437745e2, 3.3871328727963666080];
const INV_B = [5.2264952788528545610e3, 2.8729085735721942674e4, 3.9307895800092710610e4, 2.1213794301586595867e4, 5.3941960214247511077e3, 6.8718700749205790830e2, 4.2313330701600911252e1, 1];
const INV_C = [7.74545014278341407640e-4, 2.27238449892691845833e-2, 2.41780725177450611770e-1, 1.27045825245236838258, 3.64784832476320460504, 5.76949722146069140550, 4.63033784615654529590, 1.42343711074968357734];
const INV_D = [1.05075007164441684324e-9, 5.47593808499534494600e-4, 1.51986665636164571966e-2, 1.48103976427480074590e-1, 6.89767334985100004550e-1, 1.67638483018380384940, 2.05319162663775882187, 1];
const INV_E = [2.01033439929228813265e-7, 2.71155556874348757815e-5, 1.24266094738807843860e-3, 2.65321895265761230930e-2, 2.96560571828504891230e-1, 1.78482653991729133580, 5.46378491116411436990, 6.65790464350110377720];
const INV_F = [2.04426310338993978564e-15, 1.42151175831644588870e-7, 1.84631831751005468180e-5, 7.86869131145613259100e-4, 1.48753612908506148525e-2, 1.36929880922735805310e-1, 5.99832206555887937690e-1, 1];

/** 标准正态分位数；p=0、1 时为 ∓Infinity，超出 [0,1] 为 NaN。 */
export function normInv(p) {
  if (!(p >= 0 && p <= 1)) return NaN;
  if (p === 0 || p === 1) return p ? Infinity : -Infinity;
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) { const r = 0.180625 - q * q; return q * poly(INV_A, r) / poly(INV_B, r); }
  const r = Math.sqrt(-Math.log(q < 0 ? p : 1 - p));
  const z = r <= 5 ? poly(INV_C, r - 1.6) / poly(INV_D, r - 1.6) : poly(INV_E, r - 5) / poly(INV_F, r - 5);
  return q < 0 ? -z : z;
}

// ───────────────────────── 时间序列检验 ─────────────────────────

/** 自相关函数 lag=1…maxLag，分母用全样本方差（教科书口径）。 */
export function acf(x, maxLag = 20) {
  const a = finite(x), n = a.length, out = [];
  if (!n) return out;
  const { mean: m, s2 } = moments(a);
  for (let k = 1; k <= maxLag; k++) {
    let s = 0;
    for (let i = k; i < n; i++) s += (a[i] - m) * (a[i - k] - m);
    out.push(s2 > 0 && k < n ? s / s2 : NaN);
  }
  return out;
}

export function autocorr(x, lag = 1) {
  if (lag === 0) return 1;
  const r = acf(x, lag);
  return r.length ? r[r.length - 1] : NaN;
}

/** Jarque–Bera 正态性检验；p 小于 0.05 时拒绝正态。这里的偏度峰度按定义用总体矩。 */
export function jarqueBera(x) {
  const n = finite(x).length, s = skew(x, true), k = kurt(x, true);
  const stat = n / 6 * (s * s + k * k / 4);
  return { stat, p: Math.exp(-stat / 2), skew: s, kurt: k, n };
}

/** 逐列正交化（改进 Gram–Schmidt）。返回加入前 k 列后的残差平方和 ssr[k−1]，以及最后一列的投影与长度。 */
function sequentialOls(cols, y) {
  const n = y.length, q = [], res = Float64Array.from(y), ssr = [];
  let z = NaN, norm = NaN;
  for (const col of cols) {
    const v = Float64Array.from(col);
    for (const u of q) {
      let d = 0;
      for (let i = 0; i < n; i++) d += u[i] * v[i];
      for (let i = 0; i < n; i++) v[i] -= d * u[i];
    }
    norm = Math.sqrt(v.reduce((s, e) => s + e * e, 0));
    if (norm > 0) for (let i = 0; i < n; i++) v[i] /= norm;
    q.push(v);
    z = 0;
    for (let i = 0; i < n; i++) z += v[i] * res[i];
    for (let i = 0; i < n; i++) res[i] -= z * v[i];
    ssr.push(res.reduce((s, e) => s + e * e, 0));
  }
  return { ssr, z, norm };
}

// MacKinnon (2010) 有限样本临界值（含常数项、单变量）：b0 + b1/T + b2/T² + b3/T³
const ADF_CRIT = { '1%': [-3.43035, -6.5393, -16.786, -79.433], '5%': [-2.86154, -2.8903, -4.234, -40.040], '10%': [-2.56677, -1.5384, -2.809, 0] };

/**
 * ADF 单位根检验（含常数项）：Δxₜ = c + b·xₜ₋₁ + Σγᵢ·Δxₜ₋ᵢ + ε。
 * lags 不填时按 AIC 在 0…⌈12(n/100)^¼⌉ 里选（与 statsmodels 默认一致）。
 * stationary 按 5% 临界值判断；p 用 MacKinnon (1994) 近似。
 */
export function adf(x, lags) {
  const a = finite(x), n = a.length;
  const none = { t: NaN, p: NaN, crit: { '1%': NaN, '5%': NaN, '10%': NaN }, stationary: false, lags: NaN, n: 0 };
  const cap = Math.min(Math.floor(n / 2) - 2, Math.ceil(12 * Math.pow(n / 100, 0.25)));
  if (cap < 0 || !(variance(a) > 0)) return none;
  const d = new Float64Array(n - 1);
  for (let i = 1; i < n; i++) d[i - 1] = a[i] - a[i - 1];
  // 以 from 为首个被解释样本（d 的下标），取常数、滞后差分和滞后水平
  const lagged = (from, k) => d.subarray(from - k, d.length - k);
  const level = from => { const c = a[from]; return Float64Array.from({ length: d.length - from }, (_, i) => a[from + i] - c); };
  const ones = from => new Float64Array(d.length - from).fill(1);

  let p = Math.floor(lags);
  if (!(p >= 0)) {
    // 各阶模型用同一段样本比较 AIC
    const m = d.length - cap, cols = [ones(cap), level(cap)];
    for (let k = 1; k <= cap; k++) cols.push(lagged(cap, k));
    const { ssr } = sequentialOls(cols, d.subarray(cap));
    let best = Infinity;
    for (let k = 0; k <= cap; k++) {
      const aic = m * Math.log(ssr[k + 1] / m) + 2 * (k + 2);
      if (aic < best) { best = aic; p = k; }
    }
    if (!(p >= 0)) p = 0;
  }
  const m = d.length - p, dof = m - p - 2;
  if (dof <= 0) return none;
  const cols = [ones(p)];
  for (let k = 1; k <= p; k++) cols.push(lagged(p, k));
  cols.push(level(p));
  const { ssr, z, norm } = sequentialOls(cols, d.subarray(p));
  const t = z / Math.sqrt(ssr[ssr.length - 1] / dof);
  const crit = {};
  for (const [key, b] of Object.entries(ADF_CRIT)) crit[key] = b[0] + b[1] / m + b[2] / (m * m) + b[3] / (m * m * m);
  return { t, p: adfP(t), crit, stationary: t < crit['5%'], lags: p, n: m, b: z / norm };
}

function adfP(t) {
  if (!isNum(t)) return NaN;
  if (t > 2.74) return 1;
  if (t < -18.83) return 0;
  return normCdf(t <= -1.61 ? 2.1659 + t * (1.4412 + t * 0.038269) : 1.7339 + t * (0.93202 + t * (-0.12745 - t * 0.010368)));
}

/** 均值回归半衰期（根数）。按 AR(1)：xₜ − μ = φ(xₜ₋₁ − μ)，h = ln½ / ln|φ|；不回归时为 Infinity。 */
export function halfLife(x) {
  const a = finite(x);
  if (a.length < 3) return NaN;
  const { b } = linreg(a.slice(0, -1), a.slice(1));
  const phi = Math.abs(b);
  if (Number.isNaN(phi)) return NaN;
  return phi < 1 ? Math.log(0.5) / Math.log(phi) || 0 : Infinity;
}

/**
 * 赫斯特指数，输入价格（最好取对数）或价差本身，不是收益率。
 * 由 std(xₜ₊ₖ − xₜ) ∝ k^H 回归得到：约 0.5 为随机游走，低于 0.5 偏均值回归，高于 0.5 偏趋势。
 */
export function hurst(x, maxLag = 20) {
  const a = finite(x), n = a.length, lx = [], ly = [];
  const top = Math.min(maxLag, Math.floor(n / 4));
  for (let k = 2; k <= top; k++) {
    const d = [];
    for (let i = k; i < n; i++) d.push(a[i] - a[i - k]);
    const s = std(d, 0);
    if (s > 0) { lx.push(Math.log(k)); ly.push(Math.log(s)); }
  }
  return lx.length >= 3 ? linreg(lx, ly).b : NaN;
}

// ───────────────────────── 随机数 ─────────────────────────

/** 可复现的均匀随机数 [0,1)。种子可以是数字或字符串；散列后交给 sfc32。 */
export function rng(seed = 1) {
  let h = 0x811c9dc5;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193);
  const mix = () => {
    h = (h + 0x9e3779b9) | 0;
    let z = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) | 0;
  };
  let a = mix(), b = mix(), c = mix(), d = 1;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

/** 标准正态随机数，用反函数法：每个数只消耗一个均匀数，便于做对偶变量和复现。 */
export function randn(r = Math.random) {
  return normInv(r() || 1.1641532182693481e-10);
}

// ───────────────────────── 矩阵（二维数组，按行） ─────────────────────────

const nanMatrix = (r, c = r) => Array.from({ length: r }, () => new Array(c).fill(NaN));
const isMatrix = m => Array.isArray(m) && m.length > 0 && typeof m[0] === 'object' && m[0] !== null;
const isSquare = m => isMatrix(m) && m.every(r => r.length === m.length);

export function transpose(m) {
  return isMatrix(m) ? Array.from({ length: m[0].length }, (_, j) => m.map(r => r[j])) : [];
}

/** 矩阵乘法。a 或 b 也可以是一维向量（分别当作行向量、列向量），此时结果也是一维。 */
export function matMul(a, b) {
  if (!isMatrix(a) && isMatrix(b)) return matMul([Array.from(list(a))], b)[0] ?? [];
  if (isMatrix(a) && !isMatrix(b)) return matMul(a, Array.from(list(b), v => [v])).map(r => r[0]);
  if (!isMatrix(a) || a[0].length !== b.length) return [];
  const cols = b[0].length;
  return a.map(row => {
    const out = new Array(cols).fill(0);
    for (let k = 0; k < b.length; k++) {
      const v = row[k], bk = b[k];
      for (let j = 0; j < cols; j++) out[j] += v * bk[j];
    }
    return out;
  });
}

/** 解 A·x = b，b 可以是向量或矩阵（列主元高斯消元）。A 奇异时返回同形的 NaN。 */
export function solve(A, b) {
  if (!isSquare(A) || list(b).length !== A.length) return [];
  if (!isMatrix(b)) return solve(A, Array.from(b, v => [v])).map(r => r[0]);
  const n = A.length, w = b[0].length;
  const m = A.map((r, i) => Float64Array.from([...r, ...b[i]]));
  const scale = Math.max(...A.map(r => Math.max(...Array.from(r, Math.abs))));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    if (!(Math.abs(m[p][c]) > scale * n * 1e-16)) return nanMatrix(n, w);
    [m[c], m[p]] = [m[p], m[c]];
    for (let i = c + 1; i < n; i++) {
      const f = m[i][c] / m[c][c];
      if (f) for (let j = c; j < n + w; j++) m[i][j] -= f * m[c][j];
    }
  }
  const x = nanMatrix(n, w);
  for (let k = 0; k < w; k++) for (let i = n - 1; i >= 0; i--) {
    let s = m[i][n + k];
    for (let j = i + 1; j < n; j++) s -= m[i][j] * x[j][k];
    x[i][k] = s / m[i][i];
  }
  return x;
}

export function matInv(A) {
  return isSquare(A) ? solve(A, A.map((_, i) => A.map((__, j) => (i === j ? 1 : 0)))) : [];
}

/**
 * Cholesky 分解 A = L·Lᵀ，返回下三角 L。
 * 半正定（如资产数多于样本数的协方差）时，数值为零的主元对应列置 0，L·Lᵀ 仍等于 A；不定矩阵返回同形的 NaN。
 */
export function cholesky(A) {
  if (!isSquare(A)) return [];
  const n = A.length, L = Array.from({ length: n }, () => new Array(n).fill(0));
  const tol = Math.max(...A.map((r, i) => Math.abs(r[i]))) * n * 1e-14;
  for (let j = 0; j < n; j++) {
    let d = A[j][j];
    for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
    if (!(d >= -tol)) return nanMatrix(n);
    const zero = d <= tol;
    L[j][j] = zero ? 0 : Math.sqrt(d);
    for (let i = j + 1; i < n; i++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (zero && Math.abs(s) > Math.sqrt(tol * Math.max(A[i][i], tol))) return nanMatrix(n);
      L[i][j] = zero ? 0 : s / L[j][j];
    }
  }
  return L;
}

// ───────────────────────── 年化频率 ─────────────────────────

const DAY = 86400000;
const YEAR = 365.2425 * DAY;

/**
 * 每年有多少根 K 线，由时间戳推断。输入 K 线数组或时间数组（毫秒或 'YYYY-MM-DD'）。
 * 日线：样本里有周末 → 365，没有 → 252；周、月、季、年 → 52、12、4、1。
 * 日内：连续交易 → 每天根数×365；有收盘时段 → 每个交易日根数的中位数×252（或 365）。
 */
export function barsPerYear(input) {
  const src = list(input), t = [];
  for (let i = 0; i < src.length; i++) {
    const v = src[i], ms = toMs(v && typeof v === 'object' && !(v instanceof Date) ? v.t : v);
    if (isNum(ms) && ms !== t[t.length - 1]) t.push(ms);
  }
  if (t.length < 2) return NaN;
  const step = median(t.slice(1).map((v, i) => Math.abs(v - t[i])));
  const weekends = t.filter(v => { const d = new Date(v).getUTCDay(); return d === 0 || d === 6; }).length;
  const daysPerYear = weekends > t.length * 0.1 ? 365 : 252;

  if (step < 0.75 * DAY) {
    const full = Math.max(1, Math.round(DAY / step)), span = Math.abs(t[t.length - 1] - t[0]);
    if ((t.length - 1) * step > 0.9 * span) return full * 365;
    const perDay = new Map();
    for (const v of t) { const d = Math.floor(v / DAY); perDay.set(d, (perDay.get(d) || 0) + 1); }
    let counts = [...perDay.values()];
    if (counts.length > 2) counts = counts.slice(1, -1);
    return Math.max(1, Math.round(median(counts))) * daysPerYear;
  }
  if (step < 1.5 * DAY) return daysPerYear;
  const raw = YEAR / step;
  for (const k of [52, 26, 12, 6, 4, 2, 1]) if (Math.abs(raw / k - 1) < 0.08) return k;
  return raw;
}
