// 蒙特卡洛模拟：几何布朗运动、历史重抽样、多资产、储蓄与退休计划。纯函数，同一 seed 结果完全一致。
// 每个模拟都有同步版和分片异步版（…Async）。异步版每片约 12ms，不卡界面；第二个参数传 {onProgress(0–1), signal}，中途取消时返回 null。
import { cholesky, quantileSorted, randn, rng } from './stats.js';

const isNum = Number.isFinite;
const num = (v, def) => (isNum(v) ? v : def);
const size = (v, max) => Math.max(0, Math.min(max, Math.floor(v) || 0));
const QS = [0.05, 0.25, 0.5, 0.75, 0.95];

/* ───────────── 执行器 ───────────── */
// 计算写成生成器：每跑完一批路径 yield 一次进度。同步版一口气跑完，异步版按时间片让出主线程。

function runSync(task) {
  for (;;) { const s = task.next(); if (s.done) return s.value; }
}

async function runAsync(task, { onProgress, signal, budget = 12 } = {}) {
  for (;;) {
    const until = Date.now() + budget;
    let s;
    do {
      if (signal?.aborted) return null;
      s = task.next();
      if (s.done) { onProgress?.(1); return s.value; }
    } while (Date.now() < until);
    onProgress?.(s.value);
    await new Promise(done => setTimeout(done, 0));
  }
}

/* ───────────── 分位数扇形 ───────────── */

function* fanTask(paths, qs, from = 0) {
  const n = paths.length, len = n ? paths[0].length : 0, lines = qs.map(() => new Array(len)), mean = new Array(len), col = new Float64Array(n);
  for (let t = 0; t < len; t++) {
    let s = 0;
    for (let i = 0; i < n; i++) { col[i] = paths[i][t]; s += col[i]; }
    col.sort();
    qs.forEach((q, k) => { lines[k][t] = quantileSorted(col, q); });
    mean[t] = s / n;
    if (t % 8 === 7) yield from + (1 - from) * t / len;
  }
  const line = q => { const k = qs.indexOf(q); return k >= 0 ? lines[k] : []; };
  const pairs = qs.filter(q => q < 0.5 && qs.some(x => Math.abs(x - (1 - q)) < 1e-9));
  return {
    qs: [...qs], lines, mean, mid: line(0.5),
    bands: pairs.map(q => ({ name: `${+(q * 100).toFixed(1)}%–${+(100 - q * 100).toFixed(1)}%`, lo: line(q), hi: lines[qs.findIndex(x => Math.abs(x - (1 - q)) < 1e-9)] })),
  };
}

/**
 * 逐步取分位数。paths[i][t] 是第 i 条路径在第 t 步的值。
 * @returns {{qs, lines: number[][], mean: number[], mid: number[], bands: {name, lo, hi}[]}} lines[k] 对应 qs[k]；mid、bands 可直接交给 FanChart
 */
export function fan(paths, qs = QS) {
  return Array.isArray(paths) && paths.length && Array.isArray(qs) ? runSync(fanTask(paths, qs)) : { qs: [...(qs ?? [])], lines: [], mean: [], mid: [], bands: [] };
}

const nothing = () => ({ paths: [], quantiles: fan([]), final: [] });

function* finish(paths) {
  const quantiles = yield* fanTask(paths, QS, 0.8);
  return { paths, quantiles, final: paths.map(p => p[p.length - 1]) };
}

/* ───────────── 单资产 ───────────── */

function* gbmTask({ s0 = 1, mu = 0, sigma = 0.2, steps = 252, dt = 1 / 252, n = 1000, seed = 1 } = {}) {
  const N = size(n, 1e6), T = size(steps, 1e5);
  if (!N || !T || ![s0, mu, sigma, dt].every(isNum) || sigma < 0 || !(dt > 0)) return nothing();
  const r = rng(seed), drift = (mu - sigma * sigma / 2) * dt, vol = sigma * Math.sqrt(dt), paths = new Array(N);
  for (let i = 0; i < N; i++) {
    const p = new Float64Array(T + 1);
    p[0] = s0;
    for (let t = 1; t <= T; t++) p[t] = p[t - 1] * Math.exp(drift + vol * randn(r));
    paths[i] = p;
    if (i % 32 === 31) yield 0.8 * i / N;
  }
  return yield* finish(paths);
}

/**
 * 几何布朗运动，按对数正态精确步进（步长大小不带来误差）。mu 为连续复利漂移，E[S_T] = s0·e^{μT}；mu、sigma 年化，dt 以年计。
 * @returns {{paths: Float64Array[], quantiles, final: number[]}} 每条路径长 steps+1，首项是 s0；quantiles 见 fan
 */
export const gbm = opt => runSync(gbmTask(opt));
export const gbmAsync = (opt, ctl) => runAsync(gbmTask(opt), ctl);

function* bootstrapTask({ rets, s0 = 1, steps = 252, n = 1000, block = 5, seed = 1 } = {}) {
  const src = Array.from(rets ?? []).filter(isNum), N = size(n, 1e6), T = size(steps, 1e5), M = src.length;
  if (!M || !N || !T || !isNum(s0)) return nothing();
  const r = rng(seed), len = Math.max(1, Math.min(M, Math.floor(block) || 1)), paths = new Array(N);
  for (let i = 0; i < N; i++) {
    const p = new Float64Array(T + 1);
    p[0] = s0;
    let at = 0;
    for (let t = 1; t <= T; t++) {
      if ((t - 1) % len === 0) at = Math.floor(r() * M);
      p[t] = p[t - 1] * (1 + src[at]);
      at = (at + 1) % M;
    }
    paths[i] = p;
    if (i % 32 === 31) yield 0.8 * i / N;
  }
  return yield* finish(paths);
}

/**
 * 历史收益的分块重抽样（环形块）：每次随机取连续 block 期，保留短期的相关和波动聚集；block=1 即普通重抽样。
 * rets 是简单收益率。返回结构同 gbm。
 */
export const bootstrap = opt => runSync(bootstrapTask(opt));
export const bootstrapAsync = (opt, ctl) => runAsync(bootstrapTask(opt), ctl);

/* ───────────── 多资产 ───────────── */

function* multiTask({ s0, mu, cov, w, steps = 252, dt = 1 / 252, n = 1000, seed = 1, v0 = 1, rebalance = false } = {}) {
  const k = Array.isArray(cov) ? cov.length : 0, N = size(n, 1e5), T = size(steps, 1e4), L = cholesky(cov);
  if (!k || !N || !T || !(dt > 0) || !L.every(row => row.every(isNum))) return { assets: [], ...nothing() };
  const r = rng(seed), start = Array.from({ length: k }, (_, a) => num(Array.isArray(s0) ? s0[a] : s0, 1));
  const weights = Array.from({ length: k }, (_, a) => num(w?.[a], 1 / k)), root = Math.sqrt(dt);
  const drift = cov.map((row, a) => (num(Array.isArray(mu) ? mu[a] : mu, 0) - row[a] / 2) * dt);
  const assets = Array.from({ length: k }, () => new Array(N)), paths = new Array(N), z = new Float64Array(k);
  for (let i = 0; i < N; i++) {
    const own = start.map(x => { const p = new Float64Array(T + 1); p[0] = x; return p; }), port = new Float64Array(T + 1);
    port[0] = v0;
    for (let t = 1; t <= T; t++) {
      for (let a = 0; a < k; a++) z[a] = randn(r);
      let gain = 0;
      for (let a = 0; a < k; a++) {
        let e = 0;
        for (let b = 0; b <= a; b++) e += L[a][b] * z[b];
        const g = Math.exp(drift[a] + root * e);
        own[a][t] = own[a][t - 1] * g;
        gain += weights[a] * (rebalance ? g : own[a][t] / start[a]);
      }
      // 权重不足 1 的部分是现金，收益为 0
      const idle = 1 - weights.reduce((x, y) => x + y, 0);
      port[t] = (rebalance ? port[t - 1] : v0) * (gain + idle);
    }
    own.forEach((p, a) => { assets[a][i] = p; });
    paths[i] = port;
    if (i % 8 === 7) yield 0.8 * i / N;
  }
  return { assets, ...(yield* finish(paths)) };
}

/**
 * 相关的多资产路径（几何布朗运动 + Cholesky）。mu、cov 年化；w 是初始权重（默认等权），rebalance:true 时每步调回目标权重，否则买入持有。
 * @returns {{assets: Float64Array[][], paths, quantiles, final}} assets[a][i][t] 是第 a 个资产第 i 条路径；paths 是组合价值，从 v0 起步
 */
export const multiPaths = opt => runSync(multiTask(opt));
export const multiPathsAsync = (opt, ctl) => runAsync(multiTask(opt), ctl);

/* ───────────── 储蓄与退休计划 ───────────── */

function* planTask({
  start = 0, monthly = 0, years = 30, mu = 0.05, sigma = 0.1, inflation = 0, withdrawAfter = Infinity, withdraw = 0, n = 2000, seed = 1,
  raise = 0, age, goal,
} = {}) {
  const N = size(n, 1e6), M = size(Math.round(years * 12), 1800), none = { x: [], fan: fan([]), real: fan([]), final: {}, successRate: NaN, goalRate: NaN, ruinAge: NaN, ruinRate: [], years: 0, contributed: NaN, withdrawn: NaN };
  if (!N || !M || ![start, monthly, mu, sigma, inflation, withdraw, raise].every(isNum) || sigma < 0 || mu <= -1 || inflation <= -1) return none;
  const r = rng(seed);
  // mu 是年化有效收益率：E[一年增长] = 1+mu，sigma=0 时与普通复利计算器一致
  const drift = (Math.log1p(mu) - sigma * sigma / 2) / 12, vol = sigma / Math.sqrt(12);
  const first = withdrawAfter === null || !isNum(Number(withdrawAfter)) ? Infinity : Math.round(withdrawAfter * 12);
  const every = M <= 60 ? 1 : 12, marks = [];
  for (let m = 0; m < M; m += every) marks.push(m);
  marks.push(M);
  const price = Float64Array.from({ length: M + 1 }, (_, m) => (1 + inflation) ** (m / 12));
  const put = Float64Array.from({ length: M + 1 }, (_, m) => (m >= 1 && m <= first ? monthly * (1 + raise) ** Math.floor((m - 1) / 12) : 0));

  const paths = new Array(N), ruined = [];
  for (let i = 0; i < N; i++) {
    const p = new Float64Array(marks.length);
    let v = start, out = 0, mark = 1;
    p[0] = v;
    for (let m = 1; m <= M; m++) {
      if (m > first && withdraw > 0) {
        const need = withdraw * price[m - 1];
        if (v < need) { if (!out) out = m; v = 0; } else v -= need;
      }
      if (v > 0) v *= Math.exp(drift + vol * randn(r)); else randn(r);
      v += put[m];
      if (marks[mark] === m) p[mark++] = v;
    }
    if (out) ruined.push(out);
    paths[i] = p;
    if (i % 16 === 15) yield 0.7 * i / N;
  }

  const nominal = yield* fanTask(paths, QS, 0.7);
  const deflate = line => line.map((v, k) => v / price[marks[k]]);
  const last = Float64Array.from(paths, p => p[p.length - 1]).sort(), at = q => quantileSorted(last, q);
  ruined.sort((a, b) => a - b);
  const until = m => { let lo = 0, hi = ruined.length; while (lo < hi) { const c = (lo + hi) >> 1; if (ruined[c] <= m) lo = c + 1; else hi = c; } return lo / N; };
  const base = isNum(age) ? age : 0;
  const goalNominal = isNum(goal) ? goal * price[M] : NaN;
  return {
    x: marks.map(m => base + m / 12), years: M / 12, fan: nominal,
    real: { ...nominal, lines: nominal.lines.map(deflate), mean: deflate(nominal.mean), mid: deflate(nominal.mid), bands: nominal.bands.map(b => ({ ...b, lo: deflate(b.lo), hi: deflate(b.hi) })) },
    final: { p5: at(0.05), p25: at(0.25), median: at(0.5), p75: at(0.75), p95: at(0.95), mean: nominal.mean[marks.length - 1], realMedian: at(0.5) / price[M] },
    successRate: 1 - ruined.length / N,
    goalRate: isNum(goal) ? paths.filter(p => p[p.length - 1] >= goalNominal).length / N : NaN,
    ruinAge: ruined.length ? base + quantileSorted(ruined, 0.5) / 12 : NaN,
    ruinRate: marks.map(until),
    contributed: start + put.reduce((a, b) => a + b, 0),
    withdrawn: withdraw > 0 ? withdraw * price.reduce((a, c, m) => a + (m >= first && m < M ? c : 0), 0) : 0,
  };
}

/**
 * 储蓄 / 退休计划模拟，按月推进。金额都是名义值，monthly 和 withdraw 是每月金额。
 * · mu 为年化有效收益率（E[一年增长] = 1+mu），与 gbm 的连续漂移不同。
 * · 前 withdrawAfter 年每月月末投入 monthly（raise 为每年涨幅），之后停止投入、每月月初取出 withdraw。
 *   withdraw 按今天的购买力填写，会随 inflation 上涨；withdrawAfter 省略表示只攒不取，0 表示马上开始取。
 * · 取不出当月所需即视为耗尽，余额归零；successRate 是没有耗尽的路径占比。
 * @returns {{x, years, fan, real, final, successRate, goalRate, ruinAge, ruinRate, contributed, withdrawn}}
 *   x 是横轴（年；传 age 时为年龄），不超过 5 年时逐月、否则逐年；fan 是名义金额的分位扇形，real 是折回今天购买力的同一扇形。
 *   final：{p5,p25,median,p75,p95,mean,realMedian}；goalRate 是期末达到 goal（今天购买力）的概率；ruinRate[k] 是到 x[k] 为止已耗尽的概率。
 *   ruinAge：已耗尽路径里耗尽时间的中位数（年或年龄），没有耗尽时为 NaN。contributed / withdrawn：计划累计投入与取出。
 */
export const planSim = opt => runSync(planTask(opt));
export const planSimAsync = (opt, ctl) => runAsync(planTask(opt), ctl);
