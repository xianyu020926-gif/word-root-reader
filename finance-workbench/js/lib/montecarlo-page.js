// 蒙特卡洛页面的模拟：厚尾与跳跃路径、带现金流的组合、提取率、仓位与破产、收敛演示。
// 每个模拟都写成生成器，算一段 yield 一次进度；页面用 runTask 分片执行，测试用 runNow 一口气跑完。同一 seed 结果相同。
import { cholesky, mean, normCdf, quantileSorted, randn, rng } from './stats.js';

const isNum = Number.isFinite;
const sum = a => a.reduce((x, y) => x + y, 0);
const QS = [0.05, 0.25, 0.5, 0.75, 0.95];

/* ---------- 执行 ---------- */

export function runNow(task) {
  for (;;) { const s = task.next(); if (s.done) return s.value; }
}
/** 每片约 12ms，不卡界面；signal 取消时返回 null */
export async function runTask(task, { onProgress, signal, budget = 12 } = {}) {
  for (;;) {
    const until = Date.now() + budget;
    let s;
    do {
      if (signal?.aborted) return null;
      s = task.next();
      if (s.done) return s.value;
    } while (Date.now() < until);
    onProgress?.(s.value);
    await new Promise(ok => setTimeout(ok, 0));
  }
}

/** 各时点的分位带，结构同 montecarlo.js 的 quantiles。cols[k] 是第 k 个时点上全部路径的取值，会被就地排序 */
function* bandsOf(cols, from = 0.8) {
  const lines = QS.map(() => []), avg = [];
  for (const [k, col] of cols.entries()) {
    avg.push(mean(col));
    col.sort();
    QS.forEach((q, i) => lines[i].push(quantileSorted(col, q)));
    if (k % 8 === 7) yield from + (1 - from) * k / cols.length;
  }
  return { qs: QS, lines, mean: avg, mid: lines[2], bands: [{ name: '5%–95%', lo: lines[0], hi: lines[4] }, { name: '25%–75%', lo: lines[1], hi: lines[3] }] };
}
const columnsOf = paths => Array.from(paths[0], (_, t) => Float64Array.from(paths, p => p[t]));

/* ---------- 单个资产 ---------- */

/** 标准化 t 随机数：方差为 1，df > 2 */
function randT(r, df) {
  // χ²(df) = Gamma(df/2, 2)，Marsaglia–Tsang 拒绝法
  const d = df / 2 - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = randn(r), v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(r() || 1e-300) < 0.5 * x * x + d - d * v + d * Math.log(v)) return randn(r) * Math.sqrt((df - 2) / (2 * d * v));
  }
}
function randPoisson(r, lambda) {
  const stop = Math.exp(-lambda);
  let k = 0;
  for (let p = r(); p > stop; p *= r()) k++;
  return k;
}

/** 厚尾路径：每步简单收益 = e^{μΔt}−1 + σ√Δt·T，期望仍是 s0·e^{μT}。返回结构同 gbm */
export function* tTask({ s0 = 1, mu = 0, sigma = 0.2, df = 5, steps = 250, dt = 1 / 250, n = 1000, seed = 1 }) {
  const r = rng(seed), drift = Math.expm1(mu * dt), vol = sigma * Math.sqrt(dt);
  return yield* walk(s0, steps, n, p => p * Math.max(0.05, 1 + drift + vol * randT(r, df)));
}
/** Merton 跳跃扩散：每年平均跳 lambda 次，每次对数幅度 N(jumpMean, jumpVol²)；漂移已补偿，期望仍是 s0·e^{μT} */
export function* jumpTask({ s0 = 1, mu = 0, sigma = 0.2, lambda = 1, jumpMean = -0.1, jumpVol = 0.1, steps = 250, dt = 1 / 250, n = 1000, seed = 1 }) {
  const r = rng(seed), k = Math.exp(jumpMean + jumpVol * jumpVol / 2) - 1, drift = (mu - sigma * sigma / 2 - lambda * k) * dt, vol = sigma * Math.sqrt(dt);
  return yield* walk(s0, steps, n, p => {
    let x = drift + vol * randn(r);
    const hits = randPoisson(r, lambda * dt);
    for (let i = 0; i < hits; i++) x += jumpMean + jumpVol * randn(r);
    return p * Math.exp(x);
  });
}
/** 跳跃扩散的年化总波动率 */
export const jumpVolTotal = ({ sigma, lambda, jumpMean, jumpVol }) => Math.sqrt(sigma ** 2 + lambda * (jumpMean ** 2 + jumpVol ** 2));

function* walk(s0, steps, n, next) {
  const paths = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = new Float64Array(steps + 1);
    p[0] = s0;
    for (let t = 1; t <= steps; t++) p[t] = next(p[t - 1]);
    paths[i] = p;
    if (i % 32 === 31) yield 0.8 * i / n;
  }
  return { paths, quantiles: yield* bandsOf(columnsOf(paths)), final: paths.map(p => p[steps]) };
}

/** 连续 k 期的复合收益（重叠取样），把日线收益换成更长的步长 */
export function compound(rets, k) {
  if (k <= 1) return rets;
  const out = [];
  for (let i = k; i <= rets.length; i++) { let v = 1; for (let j = i - k; j < i; j++) v *= 1 + rets[j]; out.push(v - 1); }
  return out;
}

/** 路径统计：期末分布、途中碰到上下目标的概率、最大回撤 */
export function pathStats(paths, { up, down } = {}) {
  const n = paths.length, final = new Float64Array(n), dd = new Float64Array(n);
  let hitUp = 0, hitDown = 0, endUp = 0, endDown = 0, loss = 0;
  paths.forEach((p, i) => {
    let top = p[0], worst = 0, lo = p[0], hi = p[0];
    for (const v of p) {
      if (v > top) top = v;
      if (v / top - 1 < worst) worst = v / top - 1;
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }
    const end = p[p.length - 1];
    final[i] = end;
    dd[i] = worst;
    if (hi >= up) hitUp++;
    if (lo <= down) hitDown++;
    if (end >= up) endUp++;
    if (end <= down) endDown++;
    if (end < p[0]) loss++;
  });
  const avg = mean(final);
  final.sort();
  dd.sort();
  const at = q => quantileSorted(final, q);
  return {
    n, final, mean: avg, p5: at(0.05), median: at(0.5), p95: at(0.95), loss: loss / n, maxDD: mean(dd), maxDD95: quantileSorted(dd, 0.05),
    hitUp: isNum(up) ? hitUp / n : NaN, hitDown: isNum(down) ? hitDown / n : NaN, endUp: isNum(up) ? endUp / n : NaN, endDown: isNum(down) ? endDown / n : NaN,
  };
}

/* ---------- 组合：相关资产 + 现金流 + 再平衡 ---------- */

const EVERY = { never: 0, month: 1, quarter: 3, year: 12 };
/**
 * 按月推进。w 合计不足 1 的部分是现金，按 rf 生息；monthly > 0 每月月末按目标比例投入，< 0 按现有比例取出，取不出即归零。
 * mu、cov 年化（mu 是连续漂移，E = e^{μT}）。
 */
export function* portfolioTask({ mu, cov, w, v0 = 0, monthly = 0, years = 10, rebalance = 'year', rf = 0, goal, n = 2000, seed = 1 }) {
  const k = w.length, M = Math.round(years * 12), L = cholesky(cov.map(r => r.map(v => v / 12))), r = rng(seed), gap = EVERY[rebalance] ?? 0;
  if (!k || !L.every(row => row.every(isNum))) return null;
  const drift = mu.map((m, i) => (m - cov[i][i] / 2) / 12), idle = 1 - sum(w), grow = Math.exp(rf / 12), mark = M <= 60 ? 1 : M <= 180 ? 3 : 6, marks = [];
  for (let m = 0; m < M; m += mark) marks.push(m);
  marks.push(M);
  const cols = marks.map(() => new Float64Array(n)), final = new Float64Array(n), dd = new Float64Array(n), z = new Float64Array(k);
  let ruined = 0;
  for (let i = 0; i < n; i++) {
    let v = w.map(x => x * v0), cash = idle * v0, total = v0, index = 1, top = 1, worst = 0, at = 1, dead = false;
    cols[0][i] = v0;
    for (let m = 1; m <= M; m++) {
      for (let a = 0; a < k; a++) z[a] = randn(r);
      for (let a = 0; a < k; a++) { let e = drift[a]; for (let b = 0; b <= a; b++) e += L[a][b] * z[b]; v[a] *= Math.exp(e); }
      cash *= grow;
      let now = cash + sum(v);
      if (total > 0) { index *= now / total; top = Math.max(top, index); worst = Math.min(worst, index / top - 1); }
      if (monthly > 0) { v = v.map((x, a) => x + monthly * w[a]); cash += monthly * idle; now += monthly; }
      else if (monthly < 0 && !dead) {
        const keep = now > -monthly ? 1 + monthly / now : 0;
        if (!keep) { dead = true; ruined++; }
        v = v.map(x => x * keep);
        cash *= keep;
        now *= keep;
      }
      if (gap && m % gap === 0) { v = w.map(x => x * now); cash = idle * now; }
      total = now;
      if (marks[at] === m) cols[at++][i] = now;
    }
    final[i] = total;
    dd[i] = worst;
    if (i % 16 === 15) yield 0.85 * i / n;
  }
  const paid = v0 + Math.max(0, monthly) * M, taken = Math.max(0, -monthly) * M, fan = yield* bandsOf(cols, 0.85);
  final.sort();
  const share = test => final.filter(test).length / n;
  return {
    x: marks.map(m => m / 12), fan, final, paid, taken, base: marks.map(m => v0 + monthly * m), median: quantileSorted(final, 0.5), p5: quantileSorted(final, 0.05), p95: quantileSorted(final, 0.95), mean: mean(final),
    loss: share(x => x < v0 + monthly * M), goalRate: isNum(goal) ? share(x => x >= goal) : NaN, ruin: ruined / n, maxDD: mean(dd),
  };
}

/* ---------- 退休提取 ---------- */

/**
 * 每条路径最多能承受的月提取额（今天的购买力），口径与 planSim 相同：先存 save 年，之后每月月初取，随通胀上涨。
 * 提取额 W 能撑满 Y 年，当且仅当 W ≤ V₀ / Σ(物价ₘ/累计增长ₘ)，所以一批路径就能得到任意提取额和年限的成功率。
 * @returns {{years, limit: Float64Array[]}} limit[k] 是年限 years[k] 下各路径的上限，升序
 */
export function* withdrawTask({ start = 0, monthly = 0, raise = 0, save = 0, mu = 0.05, sigma = 0.1, inflation = 0, years = [30], n = 2000, seed = 1 }) {
  const r = rng(seed), first = Math.round(save * 12), ends = years.map(y => first + Math.round(y * 12)), M = Math.max(...ends);
  const drift = (Math.log1p(mu) - sigma * sigma / 2) / 12, vol = sigma / Math.sqrt(12), limit = years.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    let v = start, g = 1, need = 0;
    for (let m = 1; m <= M; m++) {
      if (m > first) need += (1 + inflation) ** ((m - 1) / 12) / g;
      ends.forEach((e, k) => { if (e === m) limit[k][i] = v / need; });
      const step = Math.exp(drift + vol * randn(r));
      if (m <= first) v = v * step + monthly * (1 + raise) ** Math.floor((m - 1) / 12);
      else g *= step;
    }
    if (i % 32 === 31) yield i / n;
  }
  limit.forEach(x => x.sort());
  return { years, limit };
}
/** 提取额 w 的成功率：上限不低于 w 的路径占比 */
export function successAt(limit, w) {
  let lo = 0, hi = limit.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (limit[mid] < w) lo = mid + 1; else hi = mid; }
  return 1 - lo / limit.length;
}
/** 成功率至少 p 时的最大提取额 */
export const safeWithdraw = (limit, p) => limit[Math.min(limit.length - 1, Math.floor((1 - p) * limit.length + 1e-9))];

/** 收益顺序的影响：同一组年收益换 tries 种顺序，取最差 10%、居中、最好 10% 的三种走法，每年年初取 withdraw */
export function sequence({ start, withdraw, years = 30, mu = 0.05, sigma = 0.12, inflation = 0, seed = 1, tries = 500 }) {
  const N = Math.round(years), r = rng(seed), u = Math.log1p(mu) - sigma * sigma / 2;
  const rets = Array.from({ length: N }, (_, i) => Math.exp(u + sigma * zAt((i + 0.5) / N)) - 1);
  const play = order => {
    const path = [start];
    let v = start, dead = Infinity;
    order.forEach((x, y) => {
      const need = withdraw * (1 + inflation) ** y;
      if (v < need && dead === Infinity) dead = y;
      v = Math.max(0, v - need) * (1 + x);
      path.push(v);
    });
    return { order, path, dead, final: v };
  };
  const all = Array.from({ length: tries }, () => {
    const a = [...rets];
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return play(a);
  }).sort((a, b) => a.final - b.final || a.dead - b.dead);
  const at = q => all[Math.floor(q * (tries - 1))];
  return { avg: mean(rets), bad: at(0.1), mid: at(0.5), good: at(0.9), ruined: all.filter(x => x.dead < Infinity).length / tries };
}
function zAt(p) {
  let lo = -8, hi = 8;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (normCdf(m) < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/* ---------- 仓位与破产 ---------- */

/** 每笔押上当前资金的 f，赢了赚 b 倍、输了全亏，对数资金的平均增速 */
export const betGrowth = (f, p, b) => (f < 1 ? p * Math.log1p(b * f) + (1 - p) * Math.log1p(-f) : -Infinity);
export const kellyShare = (p, b) => p - (1 - p) / b;

/** 连续下注 trades 笔。资金跌到 ruin（占初始的比例）记为破产，之后不再交易 */
export function* betTask({ p = 0.5, b = 1.5, f = 0.02, trades = 200, ruin = 0.5, n = 2000, seed = 1 }) {
  const r = rng(seed), mark = Math.max(1, Math.ceil(trades / 60)), marks = [];
  for (let t = 0; t < trades; t += mark) marks.push(t);
  marks.push(trades);
  const cols = marks.map(() => new Float64Array(n)), final = new Float64Array(n), dd = new Float64Array(n), streak = new Float64Array(n);
  let broke = 0;
  for (let i = 0; i < n; i++) {
    let v = 1, top = 1, worst = 0, at = 1, run = 0, longest = 0, dead = false;
    cols[0][i] = 1;
    for (let t = 1; t <= trades; t++) {
      const win = r() < p;
      run = win ? 0 : run + 1;
      if (run > longest) longest = run;
      if (!dead) {
        v *= win ? 1 + f * b : 1 - f;
        if (v > top) top = v;
        if (v / top - 1 < worst) worst = v / top - 1;
        if (v <= ruin) { dead = true; broke++; }
      }
      if (marks[at] === t) cols[at++][i] = v;
    }
    final[i] = v;
    dd[i] = worst;
    streak[i] = longest;
    if (i % 64 === 63) yield 0.85 * i / n;
  }
  const fan = yield* bandsOf(cols, 0.85);
  final.sort();
  return {
    x: marks, fan, final, ruin: broke / n, median: quantileSorted(final, 0.5), p5: quantileSorted(final, 0.05), p95: quantileSorted(final, 0.95), mean: mean(final),
    loss: final.filter(v => v < 1).length / n, maxDD: mean(dd), streak: mean(streak),
  };
}

/* ---------- 收敛与中心极限 ---------- */

/** 估计 P(期末高于 k 倍起始价)：几组独立试验随样本数增加的结果，与精确值和 95% 误差带 */
export function converge({ mu = 0.05, sigma = 0.2, years = 1, k = 1, runs = 3, seed = 1, max = 50000 }) {
  const vol = sigma * Math.sqrt(years), exact = normCdf((-Math.log(k) + (mu - sigma * sigma / 2) * years) / vol), sizes = [];
  for (let d = 10; d <= max; d *= 10) for (const m of [1, 2, 5]) if (d * m <= max) sizes.push(d * m);
  const est = Array.from({ length: runs }, (_, j) => {
    const r = rng(seed + j * 7919), out = [];
    let hit = 0, i = 0;
    for (const size of sizes) {
      for (; i < size; i++) if ((mu - sigma * sigma / 2) * years + vol * randn(r) > Math.log(k)) hit++;
      out.push(hit / size);
    }
    return out;
  });
  const half = sizes.map(s => 1.96 * Math.sqrt(exact * (1 - exact) / s));
  return { sizes, est, exact, lo: half.map(h => exact - h), hi: half.map(h => exact + h) };
}

const DRAWS = { coin: r => (r() < 0.5 ? 0 : 1), uniform: r => r(), exp: r => -Math.log(1 - r()) };
const SHAPE = { coin: [0.5, 0.5], uniform: [0.5, Math.sqrt(1 / 12)], exp: [1, 1] };
/** 从某个分布抽 k 个求平均，标准化后重复 n 次 */
export function meansOf({ kind = 'exp', k = 1, n = 4000, seed = 1 }) {
  const r = rng(seed), draw = DRAWS[kind], [m, sd] = SHAPE[kind];
  return Array.from({ length: n }, () => { let s = 0; for (let i = 0; i < k; i++) s += draw(r); return (s / k - m) / sd * Math.sqrt(k); });
}
