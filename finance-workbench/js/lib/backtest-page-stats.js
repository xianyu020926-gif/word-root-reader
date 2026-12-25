// 回测的统计检验：夏普显著性、过拟合概率、交易重排、随机入场对照、逐组回测。
import { corr, normCdf, normInv, quantileSorted, returns, rng } from './stats.js';
import { run } from './backtest.js';
import { segment } from './backtest-page.js';

const isNum = Number.isFinite;

/** 时间片：连续算满 12 毫秒让出一次事件循环，并检查是否已取消。 */
export function pacer(signal) {
  let last = performance.now();
  return async () => {
    signal?.throwIfAborted();
    if (performance.now() - last < 12) return;
    await new Promise(r => setTimeout(r, 0));
    signal?.throwIfAborted();
    last = performance.now();
  };
}

/** 逐个计算，分片让出主线程，可取消 */
export async function each(list, fn, { signal, onProgress } = {}) {
  const pause = pacer(signal), out = [];
  for (const x of list) { out.push(fn(x)); onProgress?.(out.length, list.length); await pause(); }
  return out;
}

// ───────────────────────── 夏普显著性 ─────────────────────────

const EULER = 0.5772156649015329;

/** 真实夏普大于 ref 的概率（Bailey、López de Prado）。sr 与 ref 是单期口径，kurt 是超额峰度。 */
export const probSharpe = ({ sr, n, skew = 0, kurt = 0, ref = 0 }) => normCdf((sr - ref) * Math.sqrt((n - 1) / (1 - skew * sr + (kurt + 2) / 4 * sr * sr)));

/** 试了 trials 组、各组夏普的标准差是 srStd 时，全凭运气能得到的最高夏普的期望。 */
export const luckySharpe = (trials, srStd) => (trials > 1 ? srStd * ((1 - EULER) * normInv(1 - 1 / trials) + EULER * normInv(1 - 1 / (trials * Math.E))) : 0);

/** 扣除多次尝试后的夏普显著性。srStd 不填时用夏普估计值自身的标准误近似。 */
export function deflatedSharpe({ sr, n, skew = 0, kurt = 0, trials = 1, srStd = 1 / Math.sqrt(n - 1) }) {
  const lucky = luckySharpe(trials, srStd);
  return { lucky, psr: probSharpe({ sr, n, skew, kurt }), dsr: probSharpe({ sr, n, skew, kurt, ref: lucky }) };
}

// ───────────────────────── 过拟合概率 ─────────────────────────

/** 把收益切成 blocks 段，每段只留 [个数, 和, 平方和]，足够拼出任意几段的夏普。 */
export function blockSums(rets, blocks = 10) {
  const out = Array.from({ length: blocks }, () => [0, 0, 0]);
  rets.forEach((r, i) => {
    if (!isNum(r)) return;
    const b = out[Math.floor(i * blocks / rets.length)];
    b[0]++; b[1] += r; b[2] += r * r;
  });
  return out;
}

const sharpeOf = ([n, s, q]) => { const m = s / n, v = q / n - m * m; return v > 1e-18 ? m / Math.sqrt(v) : 0; };

/** 从 m 段里取 k 段的全部取法。 */
function choose(m, k, from = 0) {
  if (!k) return [[]];
  const out = [];
  for (let i = from; i <= m - k; i++) for (const rest of choose(m, k - 1, i + 1)) out.push([i, ...rest]);
  return out;
}

/**
 * 组合对称交叉验证。stats[组合] 是 blockSums 的结果；一半段落选最好的组合，在另一半里看它的名次。
 * pbo 是"选出来的组合在另一半里排到后一半"的比例，越接近 0 越好，0.5 等于瞎猜。
 */
export function overfitProbability(stats) {
  const blocks = stats[0]?.length ?? 0, n = stats.length;
  if (n < 2 || blocks < 2) return { pbo: NaN, splits: 0 };
  const total = stats.map(s => s.reduce((a, b) => a.map((x, i) => x + b[i]), [0, 0, 0]));
  let bad = 0;
  const splits = choose(blocks, blocks / 2);
  for (const pick of splits) {
    let best = 0, top = -Infinity;
    const rest = stats.map((s, k) => {
      const inn = [0, 0, 0];
      for (const b of pick) for (let i = 0; i < 3; i++) inn[i] += s[b][i];
      const v = sharpeOf(inn);
      if (v > top) { top = v; best = k; }
      return sharpeOf(inn.map((x, i) => total[k][i] - x));
    });
    const rank = rest.reduce((s, v) => s + (v < rest[best] ? 1 : v === rest[best] ? 0.5 : 0), 0.5);
    if (rank / (n + 1) <= 0.5) bad++;
  }
  return { pbo: bad / splits.length, splits: splits.length };
}

const ranks = x => {
  const order = x.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), out = new Array(x.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
};
/** 秩相关，并列取平均名次。 */
export function spearman(x, y) {
  const ok = x.map((_, i) => i).filter(i => isNum(x[i]) && isNum(y[i]));
  return corr(ranks(ok.map(i => x[i])), ranks(ok.map(i => y[i])));
}

/** v 在 list 里高过多少比例，并列算一半。 */
export const percentile = (list, v) => list.reduce((s, x) => s + (x < v ? 1 : x === v ? 0.5 : 0), 0) / list.length;

// ───────────────────────── 逐组回测 ─────────────────────────

/** 每组参数回测一次，再把同一条净值切成样本内、样本外两段算指标。targetOf(params) 返回目标仓位。 */
export async function sweep({ bars, combos, targetOf, options, split, signal, onProgress }) {
  const out = [], pause = pacer(signal), n = bars.length;
  for (const params of combos) {
    const r = run({ ...options, bars, target: targetOf(params) });
    out.push({
      params, inn: segment(r, 0, split - 1, options), out: split < n ? segment(r, split, n - 1, options) : null,
      blocks: blockSums(returns(r.equity.slice(0, split))),
    });
    onProgress?.(out.length, combos.length);
    await pause();
  }
  return out;
}

// ───────────────────────── 临界价 ─────────────────────────

const REACH = [0, 0.005, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.18, 0.25];

/**
 * 下一根收在什么价位会改变信号。signalAt(bars) 返回末根的方向（1、0、-1）。
 * 向上、向下各找最近的一处（25% 以内），返回 {now, up:{price,to}|null, down:{price,to}|null}。
 */
export async function flipPrices(bars, signalAt, { signal } = {}) {
  const pause = pacer(signal), last = bars.at(-1), gap = last.t - (bars.at(-2)?.t ?? last.t - 86400000), now = signalAt(bars);
  const next = async c => { await pause(); return signalAt([...bars, { t: last.t + gap, o: last.c, h: Math.max(last.c, c), l: Math.min(last.c, c), c, v: last.v }]); };
  const seek = async side => {
    let same = null;
    for (const d of REACH) {
      const p = last.c * (1 + side * d);
      let to = await next(p), hit = p;
      if (to === now) { same = p; continue; }
      for (let k = 0; same !== null && k < 14; k++) {
        const mid = (same + hit) / 2, v = await next(mid);
        if (v === now) same = mid; else { hit = mid; to = v; }
      }
      return { price: hit, to };
    }
    return null;
  };
  return { now, up: await seek(1), down: await seek(-1) };
}

// ───────────────────────── 重排与随机入场 ─────────────────────────

const shuffle = (list, r) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

/**
 * 重排收益序列，得到期末收益和最大回撤的分布。
 * mode：shuffle 只打乱顺序；draw 有放回重抽；block 每次抽连续 block 个，保留短期相关。
 * 返回 {finals, dds, x, lines}，lines 是 x 各时点净值的 5%、25%、50%、75%、95% 分位数。
 */
export async function reshuffle({ rets, mode = 'draw', block = 20, n = 1000, seed = 7, points = 60, signal, onProgress }) {
  const m = rets.length, r = rng(seed), pause = pacer(signal), finals = [], dds = [];
  const x = [...new Set(Array.from({ length: points + 1 }, (_, k) => Math.round(k * m / points)))], cols = x.map(() => new Float64Array(n).fill(1));
  const order = Array.from({ length: m }, (_, i) => i);
  for (let p = 0; p < n; p++) {
    if (mode === 'shuffle') shuffle(order, r);
    else for (let i = 0, at = 0; i < m; i++) { if (mode === 'draw' || i % block === 0) at = Math.floor(r() * m); order[i] = mode === 'draw' ? at : (at + i % block) % m; }
    let v = 1, top = 1, dd = 0, k = 1;
    for (let i = 0; i < m; i++) {
      v *= 1 + rets[order[i]];
      if (v > top) top = v; else dd = Math.min(dd, v / top - 1);
      if (x[k] === i + 1) cols[k++][p] = v;
    }
    finals.push(v - 1); dds.push(dd);
    if (p % 10 === 9) { onProgress?.(p + 1, n); await pause(); }
  }
  cols.forEach(c => c.sort());
  return { finals, dds, x, lines: [0.05, 0.25, 0.5, 0.75, 0.95].map(q => cols.map(c => quantileSorted(c, q))) };
}

/** 实际持仓拆成一段段，每段是逐根的目标仓位。lag=1 表示次日开盘成交，信号比持仓早一根。 */
export function heldRuns(qty, goal, lag) {
  const runs = [];
  qty.forEach((q, i) => {
    const s = Math.sign(q);
    if (!s) return;
    if (!i || Math.sign(qty[i - 1]) !== s) runs.push([]);
    runs.at(-1).push(goal[i - lag] || s);
  });
  return runs;
}

/** 把持仓段打乱后随机放回：段数、每段长度、方向和仓位不变，只有时间是随机的。返回目标仓位。 */
export function scatterRuns(runs, n, lag, r) {
  const list = shuffle([...runs], r), out = new Array(n).fill(0);
  let free = n - lag - list.reduce((s, x) => s + x.length, 0);
  // 同向的两段之间至少空一根，否则会并成一笔
  const apart = list.map((x, k) => (k && free > 0 && x[0] * list[k - 1][0] > 0 ? (free--, 1) : 0));
  const cuts = list.map(() => Math.floor(r() * (free + 1))).sort((a, b) => a - b);
  let at = 0;
  list.forEach((x, k) => { at += apart[k] + cuts[k] - (cuts[k - 1] ?? 0); for (const w of x) out[at++] = w; });
  return out;
}

/** 随机入场对照：n 个持仓次数、时长、方向都与策略相同的随机策略，用同一套成交规则和成本（不带止损）。 */
export async function randomEntries({ bars, result, options, n = 500, seed = 11, signal, onProgress }) {
  const lag = options.exec === 'close' ? 0 : 1, runs = heldRuns(result.qty, result.target, lag), r = rng(seed), pause = pacer(signal);
  const cagr = [], sharpe = [];
  for (let k = 0; k < n; k++) {
    const { metrics } = run({ ...options, stop: 0, takeProfit: 0, trail: 0, bars, target: scatterRuns(runs, bars.length, lag, r) });
    cagr.push(metrics.cagr); sharpe.push(metrics.sharpe);
    onProgress?.(k + 1, n);
    await pause();
  }
  return { runs: runs.length, cagr, sharpe };
}
