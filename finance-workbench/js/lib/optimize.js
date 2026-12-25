// 组合优化。纯函数：ctx = {mu, cov, rf, lo, hi}，返回权重数组。
//
// 口径
// · 权重合计为 1，默认 lo=0、hi=1（只做多）；lo / hi 可以是一个数或逐资产数组，lo 为负即允许做空。
// · mu、cov、rf 必须同一期限（例如都年化）。
// · 约束互相矛盾或数据无效时返回全 NaN 的权重，原因写在数组的 reason 属性上；用了退路时写在 note 上。
// · 协方差奇异（资产重复、样本少于资产）时加极小的对角项，取其中一个最优解。
import { covMatrix, rng, solve } from './stats.js';

const isNum = Number.isFinite;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const sum = a => a.reduce((x, y) => x + y, 0);
const mulVec = (m, v) => m.map(r => dot(r, v));
const variance = (w, cov) => Math.max(0, dot(w, mulVec(cov, w)));
const fail = (n, reason) => Object.assign(new Array(n).fill(NaN), { reason });

const bound = (v, n, def) => Array.from({ length: n }, (_, i) => { const x = Array.isArray(v) ? v[i] : v; return x === null || x === undefined || Number.isNaN(x) ? def : x; });

function prepare(ctx, needMu = false) {
  const cov = ctx?.cov, n = Array.isArray(cov) ? cov.length : Array.isArray(ctx?.mu) ? ctx.mu.length : 0;
  const bad = reason => ({ n, error: fail(n, reason) });
  if (!n) return bad('没有可优化的资产');
  if (!Array.isArray(cov) || cov.some((r, i) => !Array.isArray(r) || r.length !== n || !r.every(isNum) || r[i] < 0)) return bad('协方差矩阵无效，检查历史数据是否足够');
  if (needMu && !(Array.isArray(ctx.mu) && ctx.mu.length === n && ctx.mu.every(isNum))) return bad('缺少预期收益');
  const lo = bound(ctx.lo, n, 0), hi = bound(ctx.hi, n, 1);
  if (lo.some((x, i) => x > hi[i])) return bad('有资产的下限高于上限');
  if (sum(lo) > 1 + 1e-9) return bad('各资产下限合计超过 100%');
  if (sum(hi) < 1 - 1e-9) return bad('各资产上限合计不足 100%');
  // G 是除以平均方差后的协方差，再加极小的对角项：数值尺度与收益率期限无关，奇异时最优解也唯一
  const scale = sum(cov.map((r, i) => r[i])) / n || 1;
  const G = cov.map((r, i) => r.map((v, j) => (v + cov[j][i]) / 2 / scale + (i === j ? 1e-10 : 0)));
  return { n, cov, G, scale, mu: ctx.mu, rf: isNum(ctx.rf) ? ctx.rf : 0, lo, hi };
}

/* ───────────── 可行域上的投影 ───────────── */

/** 离 w 最近、满足上下限且合计为 1 的点：clip(w − τ)，τ 用二分求。 */
function project(w, lo, hi) {
  const at = t => w.map((x, i) => Math.min(hi[i], Math.max(lo[i], x - t)));
  let a = Math.min(...w.map((x, i) => x - hi[i])) - 1, b = Math.max(...w.map((x, i) => x - lo[i])) + 1;
  if (![a, b].every(isNum)) { a = -1e3; b = 1e3; }
  for (let i = 0; i < 200 && b - a > 1e-16 * Math.max(1, Math.abs(a)); i++) {
    const m = (a + b) / 2;
    if (sum(at(m)) > 1) a = m; else b = m;
  }
  return exact(at((a + b) / 2), lo, hi);
}

/** 把舍入误差摊给离边界最远的权重，使合计严格为 1。 */
function exact(w, lo, hi) {
  const out = w.map((x, i) => Math.min(hi[i], Math.max(lo[i], Math.abs(x) < 1e-12 && lo[i] <= 0 ? 0 : x)));
  for (let k = 0; k < 4; k++) {
    const gap = 1 - sum(out);
    if (!gap) break;
    let best = -1, room = 0;
    for (let i = 0; i < out.length; i++) { const r = gap > 0 ? hi[i] - out[i] : out[i] - lo[i]; if (r > room) { room = r; best = i; } }
    if (best < 0) break;
    out[best] += Math.sign(gap) * Math.min(Math.abs(gap), room);
  }
  return out;
}

/** 保持相对比例缩放到合计为 1，越界的停在边界：wᵢ = clip(k·rawᵢ)。 */
function scaleTo(raw, lo, hi) {
  const at = k => raw.map((x, i) => Math.min(hi[i], Math.max(lo[i], k * x)));
  let a = 0, b = 1 / Math.max(sum(raw), 1e-300);
  for (let i = 0; i < 200 && sum(at(b)) < 1; i++) b *= 2;
  if (sum(at(a)) > 1 || !(sum(at(b)) >= 1)) return project(raw, lo, hi);
  for (let i = 0; i < 200 && b - a > 1e-16 * b; i++) { const m = (a + b) / 2; if (sum(at(m)) < 1) a = m; else b = m; }
  return exact(at(b), lo, hi);
}

/* ───────────── 二次规划（原始有效集法） ───────────── */

/**
 * min ½wᵀGw − a·w，合计为 1、不越上下限；给 row 时再保持 row·w 不变。start 须已满足这些条件。
 * 每步只在没碰到边界的资产上解一个线性方程组，沿所得方向走到最近的边界；走不动了再放开最该离开边界的资产。
 * 全程可行，也不对协方差求逆，所以样本少于资产、资产重复时同样准确。
 */
function boxQp({ n, G, lo, hi }, a, start, row) {
  const E = row ? [new Array(n).fill(1), row] : [new Array(n).fill(1)];
  const x = [...start], side = new Array(n).fill(0); // −1 停在下限，1 停在上限，0 可动
  const slope = () => G.map((r, i) => dot(r, x) - a[i]);
  // 去掉某资产后等式约束不再独立，说明它的步长必为 0，算出来的只是舍入误差，不能当成碰到边界
  const pinned = (free, i) => { const rest = free.filter(j => j !== i); return !rest.some(j => !row || Math.abs(row[j] - row[rest[0]]) > 1e-9); };
  for (let it = 0, stuck = 0; it < 100 * (n + 1); it++) {
    const free = side.flatMap((s, i) => (s ? [] : [i])), g = slope();
    const z = solve(
      [...free.map(i => [...free.map(j => G[i][j]), ...E.map(e => e[i])]), ...E.map(e => [...free.map(i => e[i]), ...E.map(() => 0)])],
      [...free.map(i => -g[i]), ...E.map(() => 0)],
    );
    if (!z.every(isNum)) return null;

    const noise = 1e-12 * Math.max(...free.map((_, k) => Math.abs(z[k])));
    let t = 1, hit = -1;
    free.forEach((i, k) => {
      if (Math.abs(z[k]) <= noise || pinned(free, i)) return;
      const reach = Math.max(0, ((z[k] < 0 ? lo[i] : hi[i]) - x[i]) / z[k]);
      if (reach < t) { t = reach; hit = k; }
    });
    free.forEach((i, k) => { x[i] += t * z[k]; });
    if (hit >= 0) {
      const i = free[hit];
      side[i] = z[hit] < 0 ? -1 : 1;
      x[i] = side[i] < 0 ? lo[i] : hi[i];
      stuck = t > 0 ? 0 : stuck + 1;
      continue;
    }

    // 当前边界组合下已最优。连续原地换边界时改按编号最小的放开，避免循环
    const now = slope(), eta = z.slice(free.length);
    let best = 1e-10 * Math.max(1, ...now.map(Math.abs)), pick = -1;
    for (let i = 0; i < n; i++) {
      const gain = side[i] * (now[i] + E.reduce((s, e, k) => s + eta[k] * e[i], 0));
      if (gain > best) { best = gain; pick = i; if (stuck > n) break; }
    }
    if (pick < 0) return x;
    side[pick] = 0;
  }
  return x;
}

const unit = (n, i) => Array.from({ length: n }, (_, k) => (k === i ? 1 : 0));
const zeros = n => new Array(n).fill(0);
/** 离等权最近的可行点，作为求解起点。 */
const centre = p => project(new Array(p.n).fill(1 / p.n), p.lo, p.hi);
const done = (p, w) => (w ? exact(w, p.lo, p.hi) : fail(p.n, '求解失败'));

/* ───────────── 目标函数 ───────────── */

/** 权重对应的 {ret, vol, sharpe}。 */
export function evaluate(w, { mu, cov, rf = 0 } = {}) {
  const ret = Array.isArray(mu) ? dot(w, mu) : NaN, vol = Math.sqrt(variance(w, cov));
  return { ret, vol, sharpe: vol > 0 ? (ret - rf) / vol : NaN };
}

/** 最小方差 */
export function minVar(ctx) {
  const p = prepare(ctx);
  if (p.error) return p.error;
  return done(p, boxQp(p, zeros(p.n), centre(p)));
}

/** 目标收益下的最小方差（预期收益恰为 ret）；ret 超出可行范围时返回 NaN 权重。 */
export function target(ctx, ret) {
  const p = prepare(ctx, true);
  if (p.error) return p.error;
  const top = extremeRet(p, 1), bottom = extremeRet(p, -1), hiRet = dot(top, p.mu), loRet = dot(bottom, p.mu);
  const tol = 1e-9 * Math.max(1e-3, Math.abs(hiRet), Math.abs(loRet));
  if (!(ret >= loRet - tol && ret <= hiRet + tol)) return fail(p.n, `目标收益超出可行范围 ${(loRet * 100).toFixed(2)}% ~ ${(hiRet * 100).toFixed(2)}%`);
  if (hiRet - loRet <= tol) return minVar(ctx);
  if (ret >= hiRet - tol) return top;
  if (ret <= loRet + tol) return bottom;
  // 起点取"居中组合"与极端组合的混合，使收益恰为 ret
  const mid = centre(p), now = dot(mid, p.mu), end = ret >= now ? top : bottom, far = dot(end, p.mu), t = far === now ? 0 : (ret - now) / (far - now);
  // 减去均值再缩放，让收益约束与"合计为 1"尽量正交
  const avg = sum(p.mu) / p.n, size = Math.max(...p.mu.map(m => Math.abs(m - avg)));
  return done(p, boxQp(p, zeros(p.n), mid.map((x, i) => x + t * (end[i] - x)), p.mu.map(m => (m - avg) / size)));
}

/** 只看预期收益的极端组合：从下限出发，按收益高低依次加满。收益相同的资产取其中方差最小的配法。 */
function extremeRet(p, dir) {
  const w = [...p.lo], order = p.mu.map((m, i) => i).sort((a, b) => dir * (p.mu[b] - p.mu[a]));
  let left = 1 - sum(w);
  for (const i of order) { const add = Math.min(left, p.hi[i] - p.lo[i]); w[i] += add; left -= add; }
  const edge = order.filter(i => w[i] > p.lo[i] + 1e-12).map(i => p.mu[i]), last = edge[edge.length - 1];
  const tied = p.mu.map(m => m === last);
  if (tied.filter(Boolean).length < 2) return exact(w, p.lo, p.hi);
  const lo = p.lo.map((x, i) => (tied[i] ? x : w[i])), hi = p.hi.map((x, i) => (tied[i] ? x : w[i]));
  return exact(boxQp({ ...p, lo, hi }, zeros(p.n), w) ?? w, p.lo, p.hi);
}

/**
 * max s·w / √(wᵀGw)。最优解一定是 min ½wᵀGw − k·s·w 在某个 k 下的解，且满足 wᵀGw = k·s·w。
 * 两边之差随 k 分段线性，只由正变负一次，夹住之后用割线法（Illinois）求根。没有正的分子时返回 null。
 */
function maxRatio(p, s) {
  const size = Math.max(...s.map(Math.abs)), u = s.map(v => v / size);
  if (!(size > 0) || dot(extremeRet({ ...p, mu: s }, 1), u) <= 1e-12) return null;
  let w = centre(p), risk = 0;
  const gap = k => {
    w = boxQp(p, u.map(v => v * k), w) ?? zeros(p.n).fill(NaN);
    risk = variance(w, p.G);
    return risk - k * dot(u, w);
  };
  let a = 0, fa = gap(0), b = 1, fb = gap(1);
  for (let i = 0; i < 60 && fb > 0; i++) { a = b; fa = fb; b *= 8; fb = gap(b); }
  for (let i = 0, kept = 0, f = fb; i < 100 && Math.abs(f) > 1e-14 * risk && b - a > 1e-14 * b; i++) {
    const cut = a + (b - a) * fa / (fa - fb), k = cut > a && cut < b ? cut : (a + b) / 2;
    f = gap(k);
    if (f > 0) { a = k; fa = f; if (kept === 1) fb /= 2; kept = 1; } else { b = k; fb = f; if (kept === -1) fa /= 2; kept = -1; }
  }
  return done(p, w.every(isNum) ? w : null);
}

/** 最大夏普。没有任何组合能跑赢 rf 时无解，退回最小方差并在 note 里说明。 */
export function maxSharpe(ctx) {
  const p = prepare(ctx, true);
  if (p.error) return p.error;
  const w = maxRatio(p, p.mu.map(m => m - p.rf));
  return w ?? Object.assign(minVar(ctx), { note: '满足上下限的组合都跑不赢无风险利率，最大夏普无解，已改用最小方差' });
}

/** 最大分散化：加权平均波动率 ÷ 组合波动率 最大。 */
export function maxDiv(ctx) {
  const p = prepare(ctx);
  if (p.error) return p.error;
  return maxRatio(p, p.cov.map((r, i) => Math.sqrt(Math.max(0, r[i])))) ?? minVar(ctx);
}

/** 最大对数增长（凯利）：max μᵀw − ½wᵀΣw。mu、cov 用年化连续口径。满仓约束下的结果，不含加杠杆。 */
export function maxKelly(ctx) {
  const p = prepare(ctx, true);
  if (p.error) return p.error;
  return done(p, boxQp(p, p.mu.map(m => m / p.scale), centre(p)));
}

/* ───────────── 不依赖预期收益的配置 ───────────── */

const vols = cov => {
  const v = cov.map((r, i) => Math.max(0, r[i])), floor = 1e-12 * (sum(v) / v.length || 1);
  return v.map(x => Math.sqrt(Math.max(x, floor)));
};

/** 等权；有上下限时把多出来的部分均摊给其余资产。 */
export function equal(ctx) {
  const p = prepare({ ...ctx, cov: ctx?.cov ?? (Array.isArray(ctx?.mu) ? ctx.mu.map((_, i, a) => unit(a.length, i)) : undefined) });
  return p.error ?? scaleTo(new Array(p.n).fill(1), p.lo, p.hi);
}

/** 波动率倒数加权 */
export function invVol(ctx) {
  const p = prepare(ctx);
  return p.error ?? scaleTo(vols(p.cov).map(v => 1 / v), p.lo, p.hi);
}

/**
 * 风险平价：各资产的风险贡献相等（或按 ctx.budget 的比例）。
 * 解 min ½wᵀΣw − λ·Σ bᵢ·ln wᵢ，坐标下降有闭式更新。上下限起作用时，碰到边界的资产停在边界，其余仍保持贡献相等。
 * 资产波动为零或能互相完全对冲时（多见于样本太少）相等的解不存在，结果带 note 说明。
 */
export function riskParity(ctx) {
  const p = prepare(ctx);
  if (p.error) return p.error;
  const { n, cov } = p, sd = vols(cov), raw = bound(ctx.budget, n, 1).map(b => (b > 0 ? b : 0)), b = raw.map(x => x / (sum(raw) || 1));
  // 先按波动率归一化成相关矩阵，收敛与量纲无关
  const C = cov.map((r, i) => r.map((v, j) => (i === j ? 1 : v / sd[i] / sd[j])));
  const run = (lambda, start, clip) => {
    const x = [...start];
    for (let it = 0; it < 5000; it++) {
      let move = 0;
      for (let i = 0; i < n; i++) {
        const beta = dot(C[i], x) - x[i];
        let v = (-beta + Math.sqrt(beta * beta + 4 * lambda * b[i])) / 2;
        if (clip) v = Math.min(p.hi[i] * sd[i], Math.max(p.lo[i] * sd[i], v));
        move = Math.max(move, Math.abs(v - x[i]));
        x[i] = v;
      }
      if (move < 1e-14 * Math.max(...x)) break;
    }
    return x;
  };
  const toW = x => x.map((v, i) => v / sd[i]);
  const free = toW(run(1, new Array(n).fill(1 / Math.sqrt(n)), false)), total = sum(free), w = free.map(v => v / total);
  if (!w.every(isNum)) return fail(n, '求解失败');
  // 没碰到边界的资产，贡献与预算之比应当相同；做不到就说明，不能悄悄返回
  const checked = out => {
    const share = out.map((v, i) => v * dot(cov[i], out) / b[i]).filter((v, i) => isNum(v) && out[i] > p.lo[i] + 1e-9 && out[i] < p.hi[i] - 1e-9);
    const equalised = share.length < 2 || Math.max(...share) - Math.min(...share) <= 1e-4 * Math.max(...share.map(Math.abs));
    return equalised ? out : Object.assign(out, { note: '有资产波动为零或能互相完全对冲，做不到风险贡献相等，结果只保证满足上下限' });
  };
  if (w.every((v, i) => v >= p.lo[i] - 1e-12 && v <= p.hi[i] + 1e-12)) return checked(exact(w, p.lo, p.hi));

  let x = w.map((v, i) => v * sd[i]), a = 1e-14, z = 1;
  for (let i = 0; i < 80 && sum(toW(run(z, x, true))) < 1; i++) z *= 8;
  for (let i = 0; i < 90 && z / a > 1 + 1e-13; i++) {
    const m = Math.sqrt(a * z);
    x = run(m, x, true);
    if (sum(toW(x)) < 1) a = m; else z = m;
  }
  const out = toW(run(z, x, true));
  // 能完全对冲时 λ 取多小都可能凑不出 100%，改为按比例缩放
  return checked(Math.abs(sum(out) - 1) < 1e-6 ? exact(out, p.lo, p.hi) : scaleTo(w, p.lo, p.hi));
}

/** 单链接层次聚类，返回叶子顺序（与 scipy.linkage 的先后约定一致：编号小的在左）。 */
function leafOrder(dist) {
  const n = dist.length;
  let clusters = dist.map((_, i) => ({ id: i, leaves: [i] }));
  const d = (a, b) => { let m = Infinity; for (const i of a.leaves) for (const j of b.leaves) if (dist[i][j] < m) m = dist[i][j]; return m; };
  for (let next = n; clusters.length > 1; next++) {
    let best = Infinity, pair = [0, 1];
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) { const v = d(clusters[i], clusters[j]); if (v < best) { best = v; pair = [i, j]; } }
    const [a, b] = pair.map(i => clusters[i]).sort((x, y) => x.id - y.id);
    clusters = [...clusters.filter(c => c !== a && c !== b), { id: next, leaves: [...a.leaves, ...b.leaves] }];
  }
  return clusters[0].leaves;
}

/** 层次风险平价（López de Prado 2016）：相关距离聚类排序，再逐层按簇方差的倒数分配。上下限在最后按比例套用。 */
export function hrp(ctx) {
  const p = prepare(ctx);
  if (p.error) return p.error;
  const { n, cov } = p;
  if (n === 1) return [1];
  const sd = vols(cov);
  const D = cov.map((r, i) => r.map((v, j) => (i === j ? 0 : Math.sqrt(Math.max(0, 0.5 * (1 - Math.max(-1, Math.min(1, v / sd[i] / sd[j]))))))));
  const far = D.map(a => D.map(b => Math.sqrt(a.reduce((s, x, k) => s + (x - b[k]) ** 2, 0))));
  const w = new Array(n).fill(1);
  const clusterVar = ids => {
    const iv = ids.map(i => 1 / (sd[i] * sd[i])), t = sum(iv), q = iv.map(x => x / t);
    let s = 0;
    ids.forEach((i, a) => ids.forEach((j, b) => { s += q[a] * q[b] * cov[i][j]; }));
    return s;
  };
  const split = ids => {
    if (ids.length < 2) return;
    const left = ids.slice(0, ids.length >> 1), right = ids.slice(ids.length >> 1), vl = clusterVar(left), vr = clusterVar(right);
    const share = vl + vr > 0 ? 1 - vl / (vl + vr) : 0.5;
    for (const i of left) w[i] *= share;
    for (const i of right) w[i] *= 1 - share;
    split(left);
    split(right);
  };
  split(leafOrder(far));
  return scaleTo(w, p.lo, p.hi);
}

/* ───────────── 有效前沿与随机组合 ───────────── */

/** 有效前沿上半支：从最小方差到收益最高，按收益等距。所有资产收益相同时只有一个点。 */
export function frontier(ctx, points = 40) {
  const p = prepare(ctx, true);
  if (p.error) return [];
  const start = minVar(ctx), top = extremeRet(p, 1), a = dot(start, p.mu), b = dot(top, p.mu);
  const at = w => ({ ...evaluate(w, p), w });
  if (!isNum(a)) return [];
  if (b - a < 1e-10 * Math.max(1e-3, Math.abs(b))) return [at(start)];
  const n = Math.max(2, Math.floor(points)), out = [];
  for (let i = 0; i < n; i++) {
    const w = i === 0 ? start : i === n - 1 ? top : target(ctx, a + (b - a) * i / (n - 1));
    if (w.every(isNum)) out.push(at(w));
  }
  return out;
}

/** 随机组合散点，满足上下限。混合几种集中度，使散点既覆盖中部也靠近边缘。 */
export function randomPorts(ctx, n = 1000, seed = 1) {
  const p = prepare(ctx, true);
  if (p.error) return [];
  const r = rng(seed), room = 1 - sum(p.lo);
  return Array.from({ length: Math.max(0, Math.floor(n)) }, (_, k) => {
    const raw = p.lo.map(() => (-Math.log(r() || 1e-12)) ** [1, 2, 4][k % 3]), t = sum(raw);
    const w = project(raw.map((x, i) => p.lo[i] + room * x / t), p.lo, p.hi);
    return { ...evaluate(w, p), w };
  });
}

/* ───────────── 输入估计 ───────────── */

/**
 * Ledoit–Wolf 收缩协方差。target：'corr' 向等相关矩阵收缩（各资产方差不变，适合波动率相差很大的多资产），'identity' 向平均方差的单位阵收缩。
 * list 是各资产的收益序列；结果为 n−1 口径，与 covMatrix 可直接比较。
 * @returns {{cov: number[][], intensity: number}} intensity 是收缩强度 0–1
 */
export function ledoitWolf(list, { target: kind = 'corr' } = {}) {
  const sample = covMatrix(list), n = sample.length;
  if (!n || sample.some(r => !r.every(isNum))) return { cov: sample, intensity: NaN };
  const rows = [];
  const len = Math.min(...list.map(x => x.length));
  for (let t = 0; t < len; t++) { const row = list.map(x => x[t]); if (row.every(isNum)) rows.push(row); }
  const T = rows.length, avg = list.map((_, i) => rows.reduce((s, r) => s + r[i], 0) / T), X = rows.map(r => r.map((v, i) => v - avg[i]));
  const S = sample.map(r => r.map(v => v * (T - 1) / T)), sd = S.map((r, i) => Math.sqrt(r[i]));

  let F, rBar = 0;
  if (kind === 'identity') {
    const m = sum(S.map((r, i) => r[i])) / n;
    F = S.map((r, i) => r.map((_, j) => (i === j ? m : 0)));
  } else {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (sd[i] > 0 && sd[j] > 0) { s += S[i][j] / sd[i] / sd[j]; k++; }
    rBar = k ? s / k : 0;
    F = S.map((r, i) => r.map((v, j) => (i === j ? v : rBar * sd[i] * sd[j])));
  }

  let pi = 0, rho = 0, gamma = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let pij = 0, tii = 0;
    for (const x of X) { const e = x[i] * x[j] - S[i][j]; pij += e * e; tii += (x[i] * x[i] - S[i][i]) * e; }
    pi += pij / T;
    if (kind !== 'identity') rho += i === j ? pij / T : sd[i] > 0 ? rBar * sd[j] / sd[i] * tii / T : 0;
    gamma += (F[i][j] - S[i][j]) ** 2;
  }
  const intensity = gamma > 1e-14 * sum(S.map((r, i) => r[i])) ** 2 ? Math.max(0, Math.min(1, (pi - rho) / gamma / T)) : 0;
  return { cov: S.map((r, i) => r.map((v, j) => (intensity * F[i][j] + (1 - intensity) * v) * T / (T - 1))), intensity };
}

/** Ledoit–Wolf 收缩后的协方差矩阵（等相关目标）。 */
export const shrink = list => ledoitWolf(list).cov;

/**
 * Black–Litterman（He–Litterman 形式）。
 * 均衡收益 π = δΣw；第 k 条观点 P[k]·μ = Q[k]，不确定性 ωₖ = (1/confₖ − 1)·(PτΣPᵀ)ₖₖ：
 * conf=0.5 即 He–Litterman 默认，1 为完全相信，0 等于没有这条观点；conf 可以是一个数或逐条数组，默认 0.5。
 * @returns {{mu: number[], cov: number[][], pi: number[]}} mu、pi 含 rf（默认 0，即超额收益）；cov = Σ + 估计误差
 */
export function blackLitterman({ cov, wMkt, delta = 2.5, tau = 0.05, P = [], Q = [], conf = 0.5, rf = 0 } = {}) {
  if (!Array.isArray(cov) || !Array.isArray(wMkt) || cov.length !== wMkt.length || !cov.length) return { mu: [], cov: [], pi: [] };
  const pi = mulVec(cov, wMkt).map(v => delta * v), n = cov.length;
  const level = P.map((_, k) => { const c = Array.isArray(conf) ? conf[k] : conf; return isNum(c) ? Math.min(1, Math.max(0, c)) : 0.5; });
  const used = P.map((row, k) => ({ row, q: Q[k], c: level[k] })).filter(v => v.c > 0 && isNum(v.q) && v.row?.length === n && v.row.some(Boolean));
  const plus = m => m.map(v => v + rf);
  const base = { mu: plus(pi), cov: cov.map(r => r.map(v => v * (1 + tau))), pi: plus(pi) };
  if (!used.length) return base;
  const tS = cov.map(r => r.map(v => v * tau)), tSP = used.map(v => mulVec(tS, v.row)); // tSP[k] = τΣPₖᵀ
  const M = used.map((a, i) => used.map((b, j) => dot(a.row, tSP[j]) * (i === j ? 1 / a.c : 1)));
  const lift = solve(M, used.map(v => v.q - dot(v.row, pi)));
  const gain = solve(M, tSP); // M⁻¹PτΣ
  if (!lift.every(isNum) || !gain.every(r => r.every(isNum))) return { mu: fail(n, '观点互相矛盾，且都设为完全相信'), cov, pi: plus(pi) };
  return {
    mu: plus(pi.map((v, i) => v + sum(used.map((_, k) => tSP[k][i] * lift[k])))),
    cov: cov.map((r, i) => r.map((v, j) => v + tS[i][j] - sum(used.map((_, k) => tSP[k][i] * gain[k][j])))), pi: plus(pi),
  };
}

/* ───────────── 调仓 ───────────── */

const lookup = (v, key) => (typeof v === 'function' ? v(key) : v && typeof v === 'object' ? v[key] : v);

/**
 * 调仓单：先卖后买，按手数取整，买入总额（含费）不超过可用现金，成交后现金不会为负。
 * @param positions 持仓快照的 positions（用 symbol、qty、marketValue；本位币单价 = marketValue/qty）。
 *   没有持仓的标的可放一条 qty:0 并给 price（本位币），也可以在 targets 里给 price，或用 prices:{代码: 本位币单价}。
 * @param targets {代码: 权重} 或 [{symbol, weight, price?, lot?}]，权重占 total；没列出的持仓按 0 处理，即清仓。
 * @param lot 每手数量：数字、{代码: 手数} 或函数；0 表示可以买零碎份额。持仓或目标项自带的 lot 优先。
 * @param minTrade 单笔金额低于它就不动（清仓也一样）。
 * @returns {{symbol, side, qty, amount, fee, price, from, to, target, fromQty, toQty}[]}
 *   from / to 是调整前后的实际权重，target 是目标权重；amount 不含费；先列卖出再列买入。算不出价格的标的会跳过。
 */
export function rebalance({ positions = [], targets = {}, cash = 0, total, minTrade = 0, lot = 1, feeRate = 0, prices } = {}) {
  const goal = new Map((Array.isArray(targets) ? targets.map(t => [t.symbol, t]) : Object.entries(targets ?? {}).map(([s, w]) => [s, { weight: w }])));
  const held = new Map((Array.isArray(positions) ? positions : []).map(p => [p.symbol, p]));
  const value = sum([...held.values()].map(p => (isNum(p.marketValue) ? p.marketValue : 0)));
  const equity = isNum(total) ? total : value + cash, rate = Math.max(0, feeRate || 0);
  if (!(equity > 0)) return [];

  const plan = [];
  for (const symbol of new Set([...held.keys(), ...goal.keys()])) {
    const p = held.get(symbol), g = goal.get(symbol), qty = p?.qty || 0;
    const price = [qty ? p.marketValue / qty : NaN, g?.price, lookup(prices, symbol), p?.price].find(x => x > 0 && isNum(x));
    const weight = isNum(g?.weight) ? g.weight : 0;
    if (!price) continue;
    const step = Math.max(0, [g?.lot, p?.lot, lookup(lot, symbol)].find(isNum) ?? 1);
    const round = (x, fn) => (step ? fn(x / step + (fn === Math.round ? 0 : 1e-9)) * step : x);
    let diff = weight * equity / price - qty;
    // 清仓（含买回空头）允许零股，其余按手取整；不会因为取整卖成空头
    if (weight === 0) diff = -qty;
    else if (diff < 0) diff = -round(-diff, Math.round);
    else diff = round(diff, Math.round);
    if (diff < 0 && qty > 0 && weight >= 0 && -diff > qty) diff = -round(qty, Math.floor);
    if (!diff || Math.abs(diff) * price < minTrade) continue;
    plan.push({ symbol, price, qty, diff, step, weight });
  }

  const sells = plan.filter(x => x.diff < 0), buys = plan.filter(x => x.diff > 0);
  const budget = cash + sum(sells.map(x => -x.diff * x.price * (1 - rate)));
  const costOf = x => x.diff * x.price * (1 + rate);
  if (sum(buys.map(costOf)) > budget) {
    const k = Math.max(0, budget) / sum(buys.map(costOf));
    for (const b of buys) { b.want = b.diff; b.diff = b.step ? Math.floor(b.diff * k / b.step + 1e-9) * b.step : b.diff * k; }
    // 取整后剩下的钱，优先补给离目标最远的
    for (let left = budget - sum(buys.map(costOf)), guard = 0; guard < 10000; guard++) {
      const next = buys.filter(b => b.step && b.diff + b.step <= b.want + 1e-9 && b.step * b.price * (1 + rate) <= left)
        .sort((a, b) => (b.want - b.diff) * b.price - (a.want - a.diff) * a.price)[0];
      if (!next) break;
      next.diff += next.step;
      left -= next.step * next.price * (1 + rate);
    }
  }
  const tidy = x => +x.toFixed(8);
  // 零碎份额的买入只舍不入，保证不超支
  const size = x => (x.diff > 0 && !x.step ? Math.floor(x.diff * 1e8) / 1e8 : tidy(Math.abs(x.diff)));
  return [...sells, ...buys].filter(x => x.diff && Math.abs(x.diff) * x.price >= minTrade).map(x => {
    const qty = size(x), after = tidy(x.qty + Math.sign(x.diff) * qty), amount = qty * x.price;
    return {
      symbol: x.symbol, side: x.diff > 0 ? 'buy' : 'sell', qty, amount, fee: amount * rate, price: x.price,
      from: x.qty * x.price / equity, to: after * x.price / equity, target: x.weight, fromQty: x.qty, toQty: after,
    };
  });
}
