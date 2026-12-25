// 期权定价、希腊值与策略分析（纯函数）。
// r、q 为连续复利的小数，v 为年化波动率，T 为年（自然日 ÷ 365）。
// 希腊值口径：theta、charm 按每个自然日；vega、rho、phi 按波动率、利率、股息率上升 1 个百分点；
// vanna 是波动率上升 1 个百分点时 delta 的变化，volga 是此时 vega（已按 1 个百分点计）的变化。

import { brent } from './tvm.js';

const DAYS = 365;
const PCT = 0.01;
const ok = (...xs) => xs.every(Number.isFinite);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const signOf = type => (type === 'call' ? 1 : type === 'put' ? -1 : 0);

// ---------- 正态分布 ----------

const SQRT_2PI = 2.5066282746310005;
const normPdf = x => Math.exp(-0.5 * x * x) / SQRT_2PI;

const A = [2.2352520354606839287, 161.02823106855587881, 1067.6894854603709582, 18154.981253343561249, 0.065682337918207449113];
const B = [47.20258190468824187, 976.09855173777669322, 10260.932208618978205, 45507.789335026729956];
const C = [0.39894151208813466764, 8.8831497943883759412, 93.506656132177855979, 597.27027639480026226, 2494.5375852903726711,
  6848.1904505362823326, 11602.651437647350124, 9842.7148383839780218, 1.0765576773720192317e-8];
const D = [22.266688044328115691, 235.38790178262499861, 1519.377599407554805, 6485.558298266760755, 18615.571640885098091,
  34900.952721145977266, 38912.003286093271411, 19685.429676859990727];
const P = [0.21589853405795699, 0.1274011611602473639, 0.022235277870649807, 0.001421619193227893466, 2.9112874951168792e-5, 0.02307344176494017303];
const Q = [1.28426009614491121, 0.468238212480865118, 0.0659881378689285515, 0.00378239633202758244, 7.29751555083966205e-5];

// Cody (1969) 有理逼近，两侧尾部的相对精度都在 1e-15 量级；深度虚值期权的价格和反推波动率依赖尾部精度
function normCdf(x) {
  const y = Math.abs(x);
  if (Number.isNaN(y)) return NaN;
  if (y <= 0.67448975) {
    const z = y > 1e-16 ? x * x : 0;
    let num = A[4] * z, den = z;
    for (let i = 0; i < 3; i++) {
      num = (num + A[i]) * z;
      den = (den + B[i]) * z;
    }
    return 0.5 + x * (num + A[3]) / (den + B[3]);
  }
  if (y > 38.6) return x > 0 ? 1 : 0;
  let tail;
  if (y <= 5.656854249492381) {
    let num = C[8] * y, den = y;
    for (let i = 0; i < 7; i++) {
      num = (num + C[i]) * y;
      den = (den + D[i]) * y;
    }
    tail = (num + C[7]) / (den + D[7]);
  } else {
    const z = 1 / (x * x);
    let num = P[5] * z, den = z;
    for (let i = 0; i < 4; i++) {
      num = (num + P[i]) * z;
      den = (den + Q[i]) * z;
    }
    tail = (1 / SQRT_2PI - z * (num + P[4]) / (den + Q[4])) / y;
  }
  // 把 y² 拆成两段再取指数，避免大数平方的舍入误差
  const s = Math.trunc(y * 16) / 16;
  tail *= Math.exp(-s * s * 0.5) * Math.exp(-(y - s) * (y + s) * 0.5);
  return x > 0 ? 1 - tail : tail;
}

// ln N(x)，x 很小时用渐近展开，供障碍期权在极低波动率下避免 0×∞
function logNormCdf(x) {
  if (x > -30) return Math.log(normCdf(x));
  const z = 1 / (x * x);
  return -0.5 * x * x - Math.log(-x * SQRT_2PI) + Math.log1p(-z * (1 - z * (3 - 15 * z)));
}

// ---------- 欧式期权 ----------

const GREEKS = ['price', 'delta', 'gamma', 'theta', 'vega', 'rho', 'phi', 'vanna', 'volga', 'charm', 'itm', 'd1', 'd2', 'intrinsic', 'timeValue', 'lambda'];
const nanOf = keys => Object.fromEntries(keys.map(k => [k, NaN]));

/**
 * 含连续股息率的欧式 Black–Scholes 价格与希腊值。
 * itm 是风险中性下到期实值的概率 N(±d2)；lambda 是实际杠杆 delta·S/price。
 * T≤0 或 v=0 时返回极限值：价格等于（折现后的）内在价值，gamma、vega 等为 0。
 */
export function bs(input) {
  const { type, S, K, T, r, q = 0, v } = input ?? {};
  const w = signOf(type);
  if (!w || !ok(S, K, T, r, q, v) || S < 0 || K < 0 || v < 0) return nanOf(GREEKS);
  const t = Math.max(T, 0), root = Math.sqrt(t), sd = v * root;
  const dq = Math.exp(-q * t), dr = Math.exp(-r * t);
  const intrinsic = Math.max(w * (S - K), 0);
  let g;
  if (sd < 1e-10 || S === 0 || K === 0) {
    const m = w * (S * dq - K * dr);
    const on = m > 0 ? 1 : m < 0 ? 0 : 0.5;
    g = {
      price: Math.max(m, 0),
      delta: w * on * dq,
      gamma: 0,
      theta: t > 0 ? w * on * (q * S * dq - r * K * dr) / DAYS : 0,
      vega: 0,
      rho: w * on * K * t * dr * PCT,
      phi: -w * on * S * t * dq * PCT,
      vanna: 0,
      volga: 0,
      charm: t > 0 ? w * on * q * dq / DAYS : 0,
      itm: on,
      d1: m === 0 ? 0 : w * Math.sign(m) * Infinity,
      d2: m === 0 ? 0 : w * Math.sign(m) * Infinity,
    };
  } else {
    const d1 = (Math.log(S / K) + (r - q) * t) / sd + 0.5 * sd, d2 = d1 - sd;
    const n1 = normCdf(w * d1), n2 = normCdf(w * d2), pdf = normPdf(d1) * dq;
    const vega = S * pdf * root;
    g = {
      price: Math.max(0, w * (S * dq * n1 - K * dr * n2)),
      delta: w * dq * n1,
      gamma: pdf / (S * sd),
      theta: (-S * pdf * v / (2 * root) + w * (q * S * dq * n1 - r * K * dr * n2)) / DAYS,
      vega: vega * PCT,
      rho: w * K * t * dr * n2 * PCT,
      phi: -w * S * t * dq * n1 * PCT,
      vanna: -pdf * d2 / v * PCT,
      volga: vega * d1 * d2 / v * PCT * PCT,
      charm: (w * q * dq * n1 - pdf * (2 * (r - q) * t - d2 * sd) / (2 * t * sd)) / DAYS,
      itm: n2, d1, d2,
    };
  }
  g.intrinsic = intrinsic;
  g.timeValue = g.price - intrinsic;
  g.lambda = g.price > 0 ? g.delta * S / g.price : NaN;
  return g;
}

// 只要价格时走这条，策略图要算成千上万次
function bsPrice(w, S, K, t, r, q, v) {
  const sd = t > 0 ? v * Math.sqrt(t) : 0;
  if (sd < 1e-10 || S <= 0 || K <= 0) return Math.max(0, t > 0 ? w * (S * Math.exp(-q * t) - K * Math.exp(-r * t)) : w * (S - K));
  const d1 = (Math.log(S / K) + (r - q) * t) / sd + 0.5 * sd;
  return Math.max(0, w * (S * Math.exp(-q * t) * normCdf(w * d1) - K * Math.exp(-r * t) * normCdf(w * (d1 - sd))));
}

/** Black-76 期货期权。delta、gamma 等对期货价格 F 求导；rho 只含折现的影响 */
export function black76(input) {
  const { type, F, K, T, r, v } = input ?? {};
  const g = bs({ type, S: F, K, T, r, q: r, v });
  g.rho = -Math.max(T, 0) * g.price * PCT;
  delete g.phi;
  return g;
}

/** 到期实值概率（风险中性，漂移 r − q） */
export function probITM(opt) {
  return bs(opt).itm;
}

/**
 * 到期前的一倍标准差波动范围。move = S·v·√T，lo/hi 是对数正态的 ±1σ 分位；
 * absMove 是预期绝对波动 ≈ 0.8·S·v·√T，与平值跨式的价格相当。
 */
export function expectedMove(input) {
  const { S, v, T, r = 0, q = 0, sd = 1 } = input ?? {};
  if (!ok(S, v, T, r, q, sd) || S <= 0 || v < 0 || T < 0) return { move: NaN, pct: NaN, lo: NaN, hi: NaN, absMove: NaN };
  const s = v * Math.sqrt(T) * sd, drift = (r - q - v * v / 2) * T;
  return { move: S * s, pct: s, lo: S * Math.exp(drift - s), hi: S * Math.exp(drift + s), absMove: S * v * Math.sqrt(2 * T / Math.PI) };
}

// ---------- 二叉树（CRR） ----------

function tree(w, S, K, T, r, q, v, n, american) {
  const dt = T / n, sv = v * Math.sqrt(dt), up = Math.exp(sv), down = 1 / up;
  let p = (Math.exp((r - q) * dt) - down) / (up - down), drift = 0;
  // 波动率相对漂移过小时 CRR 概率会跑出 (0,1)，改用以远期价为中心的树
  if (!(p > 0 && p < 1)) {
    drift = (r - q) * dt;
    p = 1 / (1 + up);
  }
  const disc = Math.exp(-r * dt), pu = disc * p, pd = disc * (1 - p);
  const pow = new Float64Array(2 * n + 1);
  for (let k = -n; k <= n; k++) pow[k + n] = Math.exp(sv * k);
  const spot = (i, j) => S * Math.exp(drift * i) * pow[2 * j - i + n];

  const val = new Float64Array(n + 1);
  for (let j = 0; j <= n; j++) val[j] = Math.max(0, w * (spot(n, j) - K));
  const kept = {};
  if (n <= 2) kept[n] = val.slice(0, n + 1);
  for (let i = n - 1; i >= 0; i--) {
    const base = S * Math.exp(drift * i);
    for (let j = 0; j <= i; j++) {
      let x = pd * val[j] + pu * val[j + 1];
      if (american) {
        const e = w * (base * pow[2 * j - i + n] - K);
        if (e > x) x = e;
      }
      val[j] = x;
    }
    if (i === 1 || i === 2) kept[i] = val.slice(0, i + 1);
  }

  const price = val[0];
  const delta = (kept[1][1] - kept[1][0]) / (spot(1, 1) - spot(1, 0));
  let gamma = NaN, theta = NaN;
  if (kept[2]) {
    const [a, b, c] = kept[2], sa = spot(2, 0), sb = spot(2, 1), sc = spot(2, 2);
    gamma = ((c - b) / (sc - sb) - (b - a) / (sb - sa)) / ((sc - sa) / 2);
    theta = (b - price - delta * (sb - S) - 0.5 * gamma * (sb - S) ** 2) / (2 * dt) / DAYS;
  }
  return { price, delta, gamma, theta };
}

/**
 * CRR 二叉树，支持美式提前行权和连续股息率。
 * european 是同一棵树上的欧式价，early = 美式 − 欧式（提前行权溢价）。
 */
export function binomial(input) {
  const { type, S, K, T, r, q = 0, v, steps = 500, american = true } = input ?? {};
  const w = signOf(type), n = Math.round(steps);
  if (!w || !ok(S, K, T, r, q, v, steps) || S <= 0 || K <= 0 || v < 0 || n < 1 || n > 5000) {
    return nanOf(['price', 'delta', 'gamma', 'theta', 'vega', 'rho', 'european', 'early']);
  }
  if (T <= 0 || v * Math.sqrt(T) < 1e-8) {
    const g = bs({ type, S, K, T, r, q, v: 0 });
    const price = american ? Math.max(g.price, bestExercise(w, S, K, Math.max(T, 0), r, q)) : g.price;
    const now = american && price > 0 && price === w * (S - K);
    return {
      price, delta: now ? w : g.delta, gamma: 0, theta: now ? 0 : g.theta, vega: 0, rho: now ? 0 : g.rho,
      european: g.price, early: price - g.price,
    };
  }
  const main = tree(w, S, K, T, r, q, v, n, american);
  const european = american ? tree(w, S, K, T, r, q, v, n, false).price : main.price;
  const h = 0.005, dv = Math.min(h, v / 2);
  const at = (rate, vol) => tree(w, S, K, T, rate, q, vol, n, american).price;
  return {
    ...main,
    vega: (at(r, v + dv) - at(r, v - dv)) / (2 * dv) * PCT,
    rho: (at(r + h, v) - at(r - h, v)) / (2 * h) * PCT,
    european,
    early: Math.max(0, main.price - european),
  };
}

// 零波动时标的沿远期确定变动，美式价值 = 各行权时点折现收益的最大值
function bestExercise(w, S, K, T, r, q) {
  const f = t => w * (S * Math.exp(-q * t) - K * Math.exp(-r * t));
  const turn = Math.log(r * K / (q * S)) / (r - q);
  return Math.max(0, f(0), f(T), turn > 0 && turn < T ? f(turn) : 0);
}

// ---------- 障碍期权 ----------

/**
 * 单障碍欧式期权（Reiner–Rubinstein 闭式解，连续观察，无敲出补偿）。
 * kind：'down-in' | 'down-out' | 'up-in' | 'up-out'，H 是障碍价。
 * 现价已触及障碍时，敲入等同普通期权，敲出价值为 0，knocked 为 true。
 */
export function barrier(input) {
  const { type, S, K, H, T, r, q = 0, v, kind } = input ?? {};
  const w = signOf(type);
  const m = /^(down|up)-(in|out)$/.exec(kind ?? '');
  if (!w || !m || !ok(S, K, H, T, r, q, v) || S <= 0 || K <= 0 || H <= 0 || v < 0) {
    return { ...nanOf(['price', 'delta', 'gamma', 'theta', 'vega', 'rho', 'vanilla']), knocked: false };
  }
  const dir = m[1] === 'down' ? 1 : -1, out = m[2] === 'out';
  const value = (s, t, rate, vol) => barrierPrice(w, dir, out, s, K, H, t, rate, q, vol);
  const knocked = dir * (S - H) <= 0;
  const price = value(S, T, r, v);
  const hs = S * 1e-4, ht = Math.min(1 / DAYS, T), hv = Math.min(1e-4, v / 2), hr = 1e-4;
  const up = value(S + hs, T, r, v), down = value(S - hs, T, r, v);
  return {
    price, knocked,
    delta: (up - down) / (2 * hs),
    gamma: (up - 2 * price + down) / (hs * hs),
    theta: ht > 0 ? (value(S, T - ht, r, v) - price) / (ht * DAYS) : 0,
    vega: hv > 0 ? (value(S, T, r, v + hv) - value(S, T, r, v - hv)) / (2 * hv) * PCT : 0,
    rho: (value(S, T, r + hr, v) - value(S, T, r - hr, v)) / (2 * hr) * PCT,
    vanilla: bsPrice(w, S, K, T, r, q, v),
  };
}

function barrierPrice(w, dir, out, S, K, H, T, r, q, v) {
  const vanilla = bsPrice(w, S, K, T, r, q, v);
  if (dir * (S - H) <= 0) return out ? 0 : vanilla;
  const sd = T > 0 ? v * Math.sqrt(T) : 0;
  if (sd < 1e-7) {
    // 没有波动时路径单调，只需看远期是否越过障碍
    const hit = dir * (S * Math.exp((r - q) * Math.max(T, 0)) - H) <= 0;
    return hit === out ? 0 : vanilla;
  }
  const mu = (r - q) / (v * v) - 0.5, shift = (1 + mu) * sd;
  const fs = S * Math.exp(-q * T), pk = K * Math.exp(-r * T), lh = Math.log(H / S);
  // plain：普通项；mirror：经障碍反射的项
  const plain = x => w * (fs * normCdf(w * x) - pk * normCdf(w * (x - sd)));
  const mirror = y => w * (
    fs * Math.exp(2 * (mu + 1) * lh + logNormCdf(dir * y))
    - pk * Math.exp(2 * mu * lh + logNormCdf(dir * (y - sd))));
  const a = () => plain(Math.log(S / K) / sd + shift);
  const b = () => plain(-lh / sd + shift);
  const c = () => mirror(Math.log(H * H / (S * K)) / sd + shift);
  const d = () => mirror(lh / sd + shift);
  const above = K > H;
  let into;
  if (w > 0) into = dir > 0 ? (above ? c() : a() - b() + d()) : (above ? a() : b() - c() + d());
  else into = dir > 0 ? (above ? b() - c() + d() : a()) : (above ? a() - b() + d() : c());
  into = clamp(into, 0, vanilla);
  return out ? vanilla - into : into;
}

// ---------- 数字期权 ----------

/** 数字期权。kind：'cash' 到期实值付 payout 现金，'asset' 到期实值付一单位标的 */
export function digital(input) {
  const { type, S, K, T, r, q = 0, v, kind = 'cash', payout = 1 } = input ?? {};
  const w = signOf(type), keys = ['price', 'delta', 'gamma', 'theta', 'vega', 'rho', 'prob'];
  if (!w || !ok(S, K, T, r, q, v, payout) || S <= 0 || K <= 0 || v < 0 || !['cash', 'asset'].includes(kind)) return nanOf(keys);
  const t = Math.max(T, 0), root = Math.sqrt(t), sd = v * root;
  const dq = Math.exp(-q * t), dr = Math.exp(-r * t);
  if (sd < 1e-10) {
    const m = w * (S * dq - K * dr), on = m > 0 ? 1 : m < 0 ? 0 : 0.5;
    return kind === 'cash'
      ? { price: on * payout * dr, delta: 0, gamma: 0, theta: t > 0 ? on * payout * r * dr / DAYS : 0, vega: 0, rho: -on * payout * t * dr * PCT, prob: on }
      : { price: on * S * dq, delta: on * dq, gamma: 0, theta: t > 0 ? on * q * S * dq / DAYS : 0, vega: 0, rho: 0, prob: on };
  }
  const d1 = (Math.log(S / K) + (r - q) * t) / sd + 0.5 * sd, d2 = d1 - sd;
  if (kind === 'cash') {
    const n2 = normCdf(w * d2), pdf = w * normPdf(d2), k = payout * dr;
    return {
      price: k * n2,
      delta: k * pdf / (S * sd),
      gamma: -k * pdf * d1 / (S * S * sd * sd),
      theta: k * (r * n2 - pdf * ((r - q - v * v / 2) / sd - d2 / (2 * t))) / DAYS,
      vega: -k * pdf * d1 / v * PCT,
      rho: k * (pdf * root / v - t * n2) * PCT,
      prob: n2,
    };
  }
  const n1 = normCdf(w * d1), pdf = w * normPdf(d1);
  return {
    price: S * dq * n1,
    delta: dq * (n1 + pdf / sd),
    gamma: -dq * pdf * d2 / (S * sd * sd),
    theta: S * dq * (q * n1 - pdf * ((r - q + v * v / 2) / sd - d1 / (2 * t))) / DAYS,
    vega: -S * dq * pdf * d2 / v * PCT,
    rho: S * dq * pdf * root / v * PCT,
    prob: normCdf(w * d2),
  };
}

// ---------- 亚式期权 ----------

/** 几何平均亚式期权闭式解；平均价取 steps 个等间隔观察日（不含今天，含到期日） */
export function asianGeo(input) {
  const { type, S, K, T, r, q = 0, v, steps = 50 } = input ?? {};
  const w = signOf(type), n = Math.round(steps);
  if (!w || !ok(S, K, T, r, q, v, steps) || S <= 0 || K <= 0 || T <= 0 || v <= 0 || n < 1) return NaN;
  const mean = (r - q - v * v / 2) * T * (n + 1) / (2 * n);
  const sd = v * Math.sqrt(T * (n + 1) * (2 * n + 1) / (6 * n * n));
  const fwd = S * Math.exp(mean + sd * sd / 2), d1 = Math.log(fwd / K) / sd + sd / 2;
  return Math.exp(-r * T) * w * (fwd * normCdf(w * d1) - K * normCdf(w * (d1 - sd)));
}

/**
 * 算术平均亚式期权：蒙特卡洛 + 几何平均控制变量。
 * n 条路径、steps 个观察日，同一 seed 结果可复现。se 是标准误，ci 是 95% 置信区间；
 * plain/plainSe 是不用控制变量的估计，供对比。
 */
export function asianMC(input) {
  const { type, S, K, T, r, q = 0, v, n = 20000, steps = 50, seed = 1 } = input ?? {};
  const w = signOf(type), geo = asianGeo({ type, S, K, T, r, q, v, steps });
  const paths = Math.round(n), m = Math.round(steps);
  // 总步数上限约合数秒计算，避免页面卡死
  if (!Number.isFinite(geo) || !(paths >= 2) || paths * m > 1e8) return { price: NaN, se: NaN, ci: [NaN, NaN], geometric: NaN, plain: NaN, plainSe: NaN, n: 0 };
  const normal = gaussian(seed);
  const dt = T / m, drift = (r - q - v * v / 2) * dt, vol = v * Math.sqrt(dt), disc = Math.exp(-r * T), x0 = Math.log(S);
  let mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 1; i <= paths; i++) {
    let x = x0, sum = 0, logSum = 0;
    for (let k = 0; k < m; k++) {
      x += drift + vol * normal();
      sum += Math.exp(x);
      logSum += x;
    }
    const a = disc * Math.max(0, w * (sum / m - K)), g = disc * Math.max(0, w * (Math.exp(logSum / m) - K));
    const da = a - mx, dg = g - my;
    mx += da / i;
    my += dg / i;
    sxx += da * (a - mx);
    syy += dg * (g - my);
    sxy += da * (g - my);
  }
  const beta = syy > 0 ? sxy / syy : 0;
  const price = mx - beta * (my - geo);
  const se = Math.sqrt(Math.max(0, sxx - beta * sxy) / (paths - 1) / paths);
  return { price, se, ci: [price - 1.96 * se, price + 1.96 * se], geometric: geo, plain: mx, plainSe: Math.sqrt(sxx / (paths - 1) / paths), n: paths };
}

// mulberry32 + Marsaglia 极坐标法
function gaussian(seed) {
  let s = (Number.isFinite(seed) ? Math.trunc(seed) : 1) >>> 0, spare = NaN;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    if (!Number.isNaN(spare)) {
      const z = spare;
      spare = NaN;
      return z;
    }
    let a, b, q;
    do {
      a = 2 * uniform() - 1;
      b = 2 * uniform() - 1;
      q = a * a + b * b;
    } while (q >= 1 || q === 0);
    const k = Math.sqrt(-2 * Math.log(q) / q);
    spare = b * k;
    return a * k;
  };
}

// ---------- 隐含波动率 ----------

/**
 * 由欧式期权价格反推波动率。价格低于内在价值或高于上界（无套利范围外）返回 NaN，恰为内在价值返回 0。
 * 先用平价关系换算成虚值一侧的时间价值，再对价格取对数求根，深度实值、虚值都稳定。
 */
export function impliedVol(price, opt) {
  const { type, S, K, T, r = 0, q = 0 } = opt ?? {};
  const w = signOf(type);
  if (!w || !ok(price, S, K, T, r, q) || S <= 0 || K <= 0 || T <= 0 || price < 0) return NaN;
  const fs = S * Math.exp(-q * T), pk = K * Math.exp(-r * T);
  const floor = Math.max(0, w * (fs - pk)), cap = Math.min(fs, pk);
  const time = price - floor;
  // 实值期权的时间价值是两个大数之差，容许浮点噪声级别的越界；虚值期权没有这个问题，再小的价格也有解
  const noise = floor > 0 ? 1e-15 * Math.max(fs, pk) : 0;
  if (time < -1000 * noise || time >= cap) return NaN;
  if (time <= noise) return 0;
  const x = Math.abs(Math.log(fs / pk));
  // 虚值一侧（折现后）的价格，s = v√T；两侧经平价换算后形式相同
  const otm = s => cap * normCdf(-x / s + s / 2) - Math.max(fs, pk) * normCdf(-x / s - s / 2);
  // 接近上界时改看“离上界还有多远”，否则对数几乎不变，求根不准
  const f = time < cap / 2
    ? s => Math.log(Math.max(otm(s), Number.MIN_VALUE)) - Math.log(time)
    : s => Math.log(cap - time) - Math.log(Math.max(cap - otm(s), Number.MIN_VALUE));
  let lo = 1e-9, hi = 1;
  while (f(hi) < 0 && hi < 80) hi *= 2;
  if (f(lo) > 0) return lo / Math.sqrt(T);
  const s = brent(f, lo, hi, 1e-16);
  return s / Math.sqrt(T);
}

// ---------- 多腿策略 ----------

const RATE = 0.02;

/** 离标的价格约 2.5% 的整齐行权价间距：1、2、2.5、5 × 10^k 中不超过它的最大者 */
export function strikeStep(S) {
  if (!(S > 0) || !Number.isFinite(S)) return NaN;
  const raw = S * 0.025 * (1 + 1e-9), base = 10 ** Math.floor(Math.log10(raw));
  return tidy(Math.max(...[1, 2, 2.5, 5].filter(k => k * base <= raw)) * base);
}

const tidy = x => Number(x.toPrecision(12));

// 围绕平值取行权价，间隔约为到期前一倍标准差
function ladder(S, v, T) {
  const step = strikeStep(S);
  const mid = Math.max(1, Math.round(S / step));
  const wide = clamp(Math.round(S * v * Math.sqrt(T) / step), 1, Math.max(1, Math.floor(mid * 0.4)));
  const at = k => tidy((mid + k * wide) * step);
  return { atm: at(0), up: at(1), up2: at(2), dn: at(-1), dn2: at(-2) };
}

const call = (side, K, T, qty = 1) => ({ type: 'call', side, qty, K, T });
const put = (side, K, T, qty = 1) => ({ type: 'put', side, qty, K, T });
const stock = (side, qty = 1) => ({ type: 'stock', side, qty, K: NaN, T: NaN });

const strategy = (key, name, view, desc, make) => ({
  key, name, view, desc,
  /** 第四个参数可给 {r, q}，默认 r=2%、q=0；要与 payoff 等函数用同一组利率，否则 t=0 时损益不为 0 */
  build(S, v, T, { r = RATE, q = 0 } = {}) {
    if (!ok(S, v, T, r, q) || S <= 0 || v < 0 || T <= 0) return [];
    return make(ladder(S, v, T), T).map(leg => (leg.type === 'stock'
      ? { ...leg, premium: S, v: NaN }
      : { ...leg, premium: bsPrice(signOf(leg.type), S, leg.K, leg.T, r, q, v), v }));
  },
});

export const STRATS = [
  strategy('longCall', '买入认购', '看涨', '付权利金博上涨，最多亏掉权利金，上方收益不封顶。', (k, T) => [call(1, k.atm, T)]),
  strategy('longPut', '买入认沽', '看跌', '付权利金博下跌，最多亏掉权利金，标的跌得越多赚得越多。', (k, T) => [put(1, k.atm, T)]),
  strategy('coveredCall', '卖出认购（备兑）', '收益增强', '持有标的同时卖出虚值认购，用上方空间换权利金，下跌风险仍在。', (k, T) => [stock(1), call(-1, k.up, T)]),
  strategy('cashPut', '卖出认沽（现金担保）', '收益增强', '收权利金并备足现金，跌破行权价时按行权价接货。', (k, T) => [put(-1, k.dn, T)]),
  strategy('protectivePut', '保护性认沽', '保护', '给持仓买一份保险，跌破行权价后亏损封顶，代价是权利金。', (k, T) => [stock(1), put(1, k.dn, T)]),
  strategy('collar', '领口', '保护', '买认沽保护下方，卖认购抵掉保费，收益和亏损都被限定。', (k, T) => [stock(1), put(1, k.dn, T), call(-1, k.up, T)]),
  strategy('bullCall', '牛市价差（认购）', '看涨', '买低行权价、卖高行权价认购，成本更低，收益封顶。', (k, T) => [call(1, k.atm, T), call(-1, k.up, T)]),
  strategy('bullPut', '牛市价差（认沽）', '看涨', '卖高行权价、买低行权价认沽，先收权利金，不跌就赚。', (k, T) => [put(-1, k.atm, T), put(1, k.dn, T)]),
  strategy('bearCall', '熊市价差（认购）', '看跌', '卖低行权价、买高行权价认购，先收权利金，不涨就赚。', (k, T) => [call(-1, k.atm, T), call(1, k.up, T)]),
  strategy('bearPut', '熊市价差（认沽）', '看跌', '买高行权价、卖低行权价认沽，成本更低，收益封顶。', (k, T) => [put(1, k.atm, T), put(-1, k.dn, T)]),
  strategy('longStraddle', '买入跨式', '波动放大', '同时买入平值认购和认沽，大涨大跌都能赚，横盘则损耗时间价值。', (k, T) => [call(1, k.atm, T), put(1, k.atm, T)]),
  strategy('shortStraddle', '卖出跨式', '震荡', '同时卖出平值认购和认沽，横盘收益最大，单边行情亏损不封顶。', (k, T) => [call(-1, k.atm, T), put(-1, k.atm, T)]),
  strategy('longStrangle', '买入宽跨式', '波动放大', '买入虚值认购和认沽，比跨式便宜，需要更大的波动才能盈利。', (k, T) => [put(1, k.dn, T), call(1, k.up, T)]),
  strategy('shortStrangle', '卖出宽跨式', '震荡', '卖出虚值认购和认沽，盈利区间较宽，单边行情亏损不封顶。', (k, T) => [put(-1, k.dn, T), call(-1, k.up, T)]),
  strategy('strip', '条式组合', '波动放大', '买 1 份认购、2 份认沽，看大波动且更偏向下跌。', (k, T) => [call(1, k.atm, T), put(1, k.atm, T, 2)]),
  strategy('strap', '带式组合', '波动放大', '买 2 份认购、1 份认沽，看大波动且更偏向上涨。', (k, T) => [call(1, k.atm, T, 2), put(1, k.atm, T)]),
  strategy('callButterfly', '蝶式（认购）', '震荡', '买两翼、卖两份中间行权价，小成本押注到期落在中间附近。', (k, T) => [call(1, k.dn, T), call(-1, k.atm, T, 2), call(1, k.up, T)]),
  strategy('putButterfly', '蝶式（认沽）', '震荡', '用认沽搭出的蝶式，到期损益与认购蝶式相同。', (k, T) => [put(1, k.dn, T), put(-1, k.atm, T, 2), put(1, k.up, T)]),
  strategy('ironButterfly', '铁蝶', '震荡', '卖平值跨式、买两翼保护，先收权利金，亏损有上限。', (k, T) => [put(1, k.dn, T), put(-1, k.atm, T), call(-1, k.atm, T), call(1, k.up, T)]),
  strategy('ironCondor', '铁鹰', '震荡', '卖虚值宽跨式、买更远的两翼，盈利区间宽，亏损有上限。', (k, T) => [put(1, k.dn2, T), put(-1, k.dn, T), call(-1, k.up, T), call(1, k.up2, T)]),
  strategy('callCalendar', '日历价差（认购）', '震荡', '卖近月、买同行权价的远月，赚近月更快的时间损耗，也受益于波动率上升。', (k, T) => [call(-1, k.atm, T), call(1, k.atm, 2 * T)]),
  strategy('putCalendar', '日历价差（认沽）', '震荡', '用认沽搭出的日历价差，近月到期时标的越接近行权价越好。', (k, T) => [put(-1, k.atm, T), put(1, k.atm, 2 * T)]),
  strategy('diagonal', '对角价差', '看涨', '买远月实值认购代替持股，滚动卖出近月虚值认购收权利金。', (k, T) => [call(1, k.dn, 2 * T), call(-1, k.up, T)]),
  strategy('callRatio', '比例价差（认购 1×2）', '震荡', '买 1 份平值、卖 2 份虚值认购，小涨最好，大涨亏损不封顶。', (k, T) => [call(1, k.atm, T), call(-1, k.up, T, 2)]),
  strategy('putRatio', '比例价差（认沽 1×2）', '震荡', '买 1 份平值、卖 2 份虚值认沽，小跌最好，大跌亏损较大。', (k, T) => [put(1, k.atm, T), put(-1, k.dn, T, 2)]),
  strategy('callBackspread', '反比例价差（认购）', '波动放大', '卖 1 份平值、买 2 份虚值认购，大涨收益不封顶，停在高行权价附近亏损最多。', (k, T) => [call(-1, k.atm, T), call(1, k.up, T, 2)]),
  strategy('putBackspread', '反比例价差（认沽）', '波动放大', '卖 1 份平值、买 2 份虚值认沽，大跌收益放大，停在低行权价附近亏损最多。', (k, T) => [put(-1, k.atm, T), put(1, k.dn, T, 2)]),
  strategy('seagull', '海鸥', '看涨', '牛市认购价差加卖出虚值认沽，权利金互相抵销，代价是承担大跌风险。', (k, T) => [call(1, k.atm, T), call(-1, k.up, T), put(-1, k.dn, T)]),
  strategy('syntheticLong', '合成多头', '看涨', '买认购、卖同行权价认沽，损益与持有标的几乎相同，占用资金少。', (k, T) => [call(1, k.atm, T), put(-1, k.atm, T)]),
  strategy('syntheticShort', '合成空头', '看跌', '买认沽、卖同行权价认购，损益与做空标的几乎相同，上涨亏损不封顶。', (k, T) => [put(1, k.atm, T), call(-1, k.atm, T)]),
  strategy('box', '盒式', '收益增强', '牛市认购价差加熊市认沽价差，到期收入固定为行权价之差，相当于按隐含利率借出资金。', (k, T) => [call(1, k.dn, T), call(-1, k.up, T), put(1, k.up, T), put(-1, k.dn, T)]),
];

/** 期权腿中最近的到期时间（年）；全是标的时为 0 */
export function nearExpiry(legs) {
  const ts = (Array.isArray(legs) ? legs : []).filter(l => signOf(l?.type)).map(l => l.T).filter(Number.isFinite);
  return ts.length ? Math.max(0, Math.min(...ts)) : 0;
}

/** 建仓净支出（正 = 付出，负 = 收入）；不含标的腿 */
export function netPremium(legs, mult = 1) {
  if (!Array.isArray(legs)) return NaN;
  return legs.filter(l => signOf(l?.type)).reduce((s, l) => s + l.side * l.qty * l.premium, 0) * mult;
}

// 预先整理各腿，返回损益函数和远端信息；任何一腿不完整返回 null
function prepare(legs, opts) {
  const { t, r = RATE, q = 0, mult = 1, dv = 0 } = opts ?? {};
  if (!Array.isArray(legs) || !legs.length || !ok(r, q, mult, dv)) return null;
  const now = t ?? nearExpiry(legs);
  if (!ok(now) || now < 0) return null;
  const items = [];
  for (const l of legs) {
    const w = signOf(l?.type), n = l?.side * l?.qty * mult;
    if (!ok(n, l?.premium) || (!w && l.type !== 'stock')) return null;
    if (!w) {
      items.push({ w, n, premium: l.premium });
      continue;
    }
    if (!ok(l.K, l.T) || l.K < 0) return null;
    const left = Math.max(0, l.T - now), v = left > 0 ? Math.max(0, l.v + dv) : 0;
    if (!ok(v)) return null;
    items.push({ w, n, premium: l.premium, K: l.K, left, v });
  }
  const pnl = S => {
    let sum = 0;
    for (const x of items) sum += x.n * ((x.w ? bsPrice(x.w, S, x.K, x.left, r, q, x.v) : S) - x.premium);
    return sum;
  };
  // S→∞ 时认购 → S·e^(−qτ) − K·e^(−rτ)，认沽 → 0
  let slope = 0, limit = 0, units = 0;
  for (const x of items) {
    if (x.w >= 0) {
      units += x.n;
      slope += x.w ? x.n * Math.exp(-q * x.left) : x.n;
    }
    if (x.w > 0) limit -= x.n * x.K * Math.exp(-r * x.left);
    limit -= x.n * x.premium;
  }
  const size = items.reduce((s, x) => s + Math.abs(x.n), 0);
  const strikes = [...new Set(items.filter(x => x.w).map(x => x.K))].sort((a, b) => a - b);
  const smooth = items.filter(x => x.left > 0);
  const scale = Math.max(...strikes, ...items.filter(x => !x.w).map(x => Math.abs(x.premium)), 1e-9);
  let top = 4 * scale;
  // 认购和标的数量已完全对冲的跨期组合，在 q>0 时远端仍会因股息折现留下极小斜率，
  // 要涨到几十倍才显现，不算“无限亏损”：只看到期前 6 倍标准差以内的价格
  if (Math.abs(units) < 1e-9 * size) {
    if (Math.abs(slope) > 1e-12 * size) {
      limit = NaN;
      top = Math.min(top, scale * Math.exp(6 * Math.max(...smooth.map(x => x.v * Math.sqrt(now + x.left)))));
    }
    slope = 0;
  }
  return { pnl, items, slope, limit, strikes, smooth, scale, size, top, now };
}

/** 单腿在 t 年后的理论单价 */
export function legValue(leg, S, opt) {
  const { t = 0, r = RATE, q = 0, dv = 0 } = opt ?? {};
  const w = signOf(leg?.type);
  if (!w) return leg?.type === 'stock' && ok(S) ? S : NaN;
  if (!ok(S, leg.K, leg.T, t, r, q) || S < 0) return NaN;
  const left = Math.max(0, leg.T - t);
  return left > 0 && !ok(leg.v) ? NaN : bsPrice(w, S, leg.K, left, r, q, Math.max(0, (leg.v ?? 0) + dv));
}

/**
 * t 年后标的价为 S 时的组合损益（已扣除建仓成本，不计资金利息）。
 * t 缺省为最近一腿的到期日；各腿按自己的剩余时间估值，已到期的腿按 S 的内在价值计。
 * mult 是合约乘数，标的腿也乘（1 手期权配 mult 份标的）；dv 是波动率整体变动。S 可以是数组。
 */
export function payoff(legs, S, opts) {
  const p = prepare(legs, opts);
  const one = s => (p && ok(s) && s >= 0 ? p.pnl(s) : NaN);
  return Array.isArray(S) ? S.map(one) : one(S);
}

/** 组合希腊值与理论价值（单位同 bs，已乘数量、方向和 mult）；t 缺省为 0，即现在 */
export function greeks(legs, S, opt) {
  const { t = 0, r = RATE, q = 0, mult = 1, dv = 0 } = opt ?? {};
  const keys = ['delta', 'gamma', 'theta', 'vega', 'rho', 'phi', 'vanna', 'volga', 'charm'];
  const p = prepare(legs, { t, r, q, mult, dv });
  if (!p || !ok(S) || S < 0) return { value: NaN, pnl: NaN, ...nanOf(keys) };
  const sum = { value: 0, pnl: p.pnl(S), ...Object.fromEntries(keys.map(k => [k, 0])) };
  for (const x of p.items) {
    if (!x.w) {
      sum.value += x.n * S;
      sum.delta += x.n;
      continue;
    }
    const g = bs({ type: x.w > 0 ? 'call' : 'put', S, K: x.K, T: x.left, r, q, v: x.v });
    sum.value += x.n * g.price;
    for (const k of keys) sum[k] += x.n * g[k];
  }
  return sum;
}

// 扫描用的标的价格点：行权价（折点）、均匀网格，以及未到期腿在行权价附近的加密点
function scanNodes(p) {
  const nodes = new Set([0, p.top, ...p.strikes, ...p.items.filter(x => !x.w && x.premium > 0).map(x => x.premium)]);
  if (p.smooth.length) {
    for (let i = 1; i < 400; i++) nodes.add(p.top * i / 400);
    for (const x of p.smooth) {
      const sd = Math.max(x.v * Math.sqrt(x.left), 1e-4);
      for (let z = -6; z <= 6; z += 0.25) nodes.add(x.K * Math.exp(z * sd));
    }
  }
  return [...nodes].filter(s => s <= p.top).sort((a, b) => a - b);
}

/** 盈亏平衡点（升序）。到期时逐段求根，未到期时先扫描再精修 */
export function breakevens(legs, opts) {
  const p = prepare(legs, opts);
  if (!p) return [];
  const nodes = scanNodes(p);
  // 远端还在朝零轴走，就继续向外找
  let far = nodes[nodes.length - 1];
  for (let i = 0; i < 12 && p.slope && Math.sign(p.pnl(far)) === -Math.sign(p.slope); i++) nodes.push(far *= 2);
  const eps = 1e-10 * p.scale * p.size;
  const vals = nodes.map(s => {
    const y = p.pnl(s);
    return Math.abs(y) <= eps ? 0 : y;
  });
  const roots = [];
  for (let i = 0; i < nodes.length; i++) {
    if (vals[i] === 0) {
      // 整段为零时只取这一段的端点
      if ((i > 0 && vals[i - 1] !== 0) || (i < nodes.length - 1 && vals[i + 1] !== 0)) roots.push(nodes[i]);
    } else if (i && vals[i - 1] !== 0 && vals[i] > 0 !== vals[i - 1] > 0) {
      roots.push(brent(p.pnl, nodes[i - 1], nodes[i], 1e-13 * p.scale));
    }
  }
  return roots.filter((x, i) => Number.isFinite(x) && (!i || x - roots[i - 1] > 1e-9 * p.scale));
}

/**
 * 组合的最大盈利与最大亏损（maxLoss 是损益的最小值，亏损为负数）。
 * 远端斜率不为零即无上限 / 无下限，返回 Infinity / -Infinity。profitAt、lossAt 是对应的标的价格。
 */
export function extremes(legs, opts) {
  const p = prepare(legs, opts);
  if (!p) return { maxProfit: NaN, maxLoss: NaN, profitAt: NaN, lossAt: NaN };
  const nodes = scanNodes(p), vals = nodes.map(p.pnl), eps = 1e-10 * p.scale * p.size;
  const strike = new Set(p.strikes);
  const best = dir => {
    if (dir * p.slope > 0) return [dir * Infinity, Infinity];
    // 一段价格上损益相同时，报离行权价最近的那一点
    let k = 0;
    for (let i = 1; i < nodes.length; i++) {
      const gain = dir * (vals[i] - vals[k]);
      if (gain > eps || (gain > -eps && strike.has(nodes[i]) && !strike.has(nodes[k]))) k = i;
    }
    let x = nodes[k], y = vals[k];
    if (p.smooth.length && k > 0 && k < nodes.length - 1) {
      const s = refine(z => -dir * p.pnl(z), nodes[k - 1], nodes[k + 1]);
      if (dir * (p.pnl(s) - y) > 0) { x = s; y = p.pnl(s); }
    }
    if (p.slope === 0 && dir * (p.limit - y) > eps) { x = Infinity; y = p.limit; }
    return [y, x];
  };
  const [maxProfit, profitAt] = best(1), [maxLoss, lossAt] = best(-1);
  return { maxProfit, maxLoss, profitAt, lossAt };
}

function refine(f, a, b) {
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < 60; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}

/**
 * 盈利概率：假设 t 年后标的服从对数正态分布，损益大于 0 的概率。
 * v 缺省取各期权腿按数量加权的平均波动率；漂移默认 r − q，也可传 mu 指定年化预期收益率。
 */
export function probProfit(legs, S, opt) {
  const { t, r = RATE, q = 0, v, mu, mult = 1, dv = 0 } = opt ?? {};
  const p = prepare(legs, { t, r, q, mult, dv });
  if (!p || !(S > 0)) return NaN;
  const opts = legs.filter(l => signOf(l.type) && Number.isFinite(l.v));
  const weight = opts.reduce((s, l) => s + Math.abs(l.qty), 0);
  const vol = v ?? opts.reduce((s, l) => s + Math.abs(l.qty) * l.v, 0) / weight;
  const sd = vol * Math.sqrt(p.now), drift = ((mu ?? r - q) - vol * vol / 2) * p.now;
  if (!ok(sd, drift)) return NaN;
  if (sd < 1e-10) return p.pnl(S * Math.exp(drift)) > 0 ? 1 : 0;
  const cdf = x => (x <= 0 ? 0 : x === Infinity ? 1 : normCdf((Math.log(x / S) - drift) / sd));
  const cuts = [0, ...breakevens(legs, { t, r, q, mult, dv }), Infinity];
  let prob = 0;
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1], b = cuts[i];
    const mid = b === Infinity ? Math.max(2 * a, p.scale * 2) : (a + b) / 2;
    if (b > a && p.pnl(mid) > 1e-10 * p.scale * p.size) prob += cdf(b) - cdf(a);
  }
  return clamp(prob, 0, 1);
}

// ---------- 波动率微笑与期权链 ----------

/**
 * 参数化微笑：IV = atm + skew·m + curv·m²，m = ln(K/S)/√T 且截断在 ±1。
 * 除以 √T 让近月的微笑更陡；skew 为负表示低行权价更贵。结果不低于 atm 的 20%。
 */
export function smileVol(K, S, T, opt) {
  const { atm = 0.2, skew = -0.1, curv = 0.1 } = opt ?? {};
  if (!ok(K, S, T, atm, skew, curv) || K <= 0 || S <= 0 || T < 0 || atm <= 0) return NaN;
  const m = clamp(Math.log(K / S) / Math.sqrt(Math.max(T, 1 / DAYS)), -1, 1);
  return Math.max(0.2 * atm, atm + skew * m + curv * m * m);
}

/**
 * 期权链。strikes 可给行权价数组，或给档数（默认 15，平值居中）；step 覆盖默认行权价间距。
 * 每行 {K, iv, atm, call, put}，call/put 含 price、iv 和 bs() 的全部希腊值。
 */
export function chain(input) {
  const { S, T, r, q = 0, atm = 0.2, skew = -0.1, curv = 0.1, strikes = 15, step } = input ?? {};
  if (!ok(S, T, r, q) || S <= 0 || T < 0) return [];
  let list = strikes;
  if (!Array.isArray(strikes)) {
    const count = clamp(Math.round(strikes) || 0, 0, 400);
    const gap = step > 0 ? step : strikeStep(S);
    const first = Math.round(S / gap) - Math.floor(count / 2);
    list = Array.from({ length: count }, (_, i) => tidy((first + i) * gap));
  }
  list = list.filter(k => k > 0 && Number.isFinite(k));
  const near = list.reduce((p, k) => (Math.abs(k - S) < Math.abs(p - S) ? k : p), Infinity);
  return list.map(K => {
    const iv = smileVol(K, S, T, { atm, skew, curv });
    const side = type => ({ ...bs({ type, S, K, T, r, q, v: iv }), iv });
    return { K, iv, atm: K === near, call: side('call'), put: side('put') };
  });
}
