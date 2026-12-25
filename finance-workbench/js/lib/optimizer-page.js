// 组合优化页面的纯计算：带分组上限的二次规划、各方法统一入口、样本外滚动检验、漂移带。
import { covMatrix, matInv, mean, solve } from './stats.js';
import { equal, evaluate, frontier, hrp, invVol, maxDiv, maxSharpe, minVar, riskParity, shrink, target } from './optimize.js';
import { perf } from './perf.js';

const isNum = Number.isFinite;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const sum = a => a.reduce((x, y) => x + y, 0);
const ones = n => new Array(n).fill(1);
const zeros = n => new Array(n).fill(0);
const fail = (n, reason) => Object.assign(new Array(n).fill(NaN), { reason });

/* ---------- 二次规划 ---------- */

/**
 * min ½xᵀGx − a·x，满足 rows[k]·x ≥ b[k]，前 meq 条取等号。Goldfarb–Idnani 对偶有效集法，G 须正定。
 * 无可行解返回 null。
 */
export function solveQp(G, a, rows, b, meq = 0) {
  const inv = matInv(G), mul = v => inv.map(r => dot(r, v)), size = rows.map(r => Math.hypot(...r) || 1);
  let x = mul(a), u = [];
  const on = []; // 生效的约束：{k, n 法向, g = G⁻¹n, eq}
  for (let it = 0; it < 60 * (a.length + rows.length); it++) {
    let p = -1, worst = -1e-10, sign = 1;
    rows.forEach((r, k) => {
      if (on.some(c => c.k === k)) return;
      const gap = (dot(r, x) - b[k]) / size[k], v = k < meq ? -Math.abs(gap) : gap;
      if (v < worst) { worst = v; p = k; sign = k < meq && gap > 0 ? -1 : 1; }
    });
    if (p < 0) return x;
    const n = rows[p].map(v => v * sign), g = mul(n), lead = dot(g, n);
    for (let up = 0; ;) {
      const r = on.length ? solve(on.map(c => on.map(d => dot(c.n, d.g))), on.map(c => dot(c.n, g))) : [];
      if (!r.every(isNum)) return null;
      const z = g.map((v, i) => v - on.reduce((s, c, j) => s + c.g[i] * r[j], 0)), zn = dot(z, n);
      let part = Infinity, drop = -1;
      r.forEach((v, j) => { if (!on[j].eq && v > 1e-12 && u[j] / v < part) { part = u[j] / v; drop = j; } });
      const full = zn > 1e-10 * lead ? (b[p] * sign - dot(n, x)) / zn : Infinity, t = Math.min(part, full);
      if (!isNum(t)) return null;
      u = u.map((v, j) => v - t * r[j]);
      up += t;
      if (isNum(full)) x = x.map((v, i) => v + t * z[i]);
      if (t === full) { on.push({ k: p, n, g, eq: p < meq }); u.push(up); break; }
      on.splice(drop, 1);
      u.splice(drop, 1);
    }
  }
  return null;
}

/* ---------- 分组上限 ---------- */

const spread = (v, n, def) => Array.from({ length: n }, (_, i) => { const x = Array.isArray(v) ? v[i] : v; return isNum(x) ? x : def; });
const capsOf = ctx => (ctx.groups ?? []).filter(g => g.ids.length && g.cap < 1);

function box(ctx) {
  const n = ctx.cov.length, scale = sum(ctx.cov.map((r, i) => r[i])) / n || 1;
  return { n, lo: spread(ctx.lo, n, 0), hi: spread(ctx.hi, n, 1), caps: capsOf(ctx), G: ctx.cov.map((r, i) => r.map((v, j) => v / scale + (i === j ? 1e-9 : 0))) };
}
const pick = (n, ids, v) => { const r = zeros(n); for (const i of ids) r[i] = v; return r; };

/** 权重空间里的约束：合计为 1、上下限、分组上限；给 row 时再要求 row·w = value */
function bounded({ n, lo, hi, caps, G }, a, row, value) {
  const eq = row ? [ones(n), row] : [ones(n)];
  const rows = [...eq, ...lo.map((_, i) => pick(n, [i], 1)), ...hi.map((_, i) => pick(n, [i], -1)), ...caps.map(c => pick(n, c.ids, -1))];
  return solveQp(G, a, rows, [1, ...(row ? [value] : []), ...lo, ...hi.map(x => -x), ...caps.map(c => -c.cap)], eq.length);
}

/** max s·w/√(wᵀGw)：令 y = w/(s·w)，约束化成齐次式后是一次二次规划 */
function bestRatio(p, s) {
  const { n, lo, hi, caps, G } = p, top = Math.max(...s.map(Math.abs)) || 1;
  const rows = [s.map(v => v / top), ones(n),
    ...lo.map((x, i) => ones(n).map((_, j) => (i === j ? 1 : 0) - x)), ...hi.map((x, i) => ones(n).map((_, j) => x - (i === j ? 1 : 0))),
    ...caps.map(c => pick(n, c.ids, 1).map(v => c.cap - v))];
  const y = solveQp(G, zeros(n), rows, [1, ...zeros(rows.length - 1)], 1), t = y ? sum(y) : 0;
  return t > 1e-12 ? y.map(v => v / t) : null;
}

const CAP_FAIL = '分组上限和单个资产的上下限凑不出 100%，请放宽';
const tidy = w => w.map(x => (Math.abs(x) < 1e-9 ? 0 : x));
const DIRECT = { equal, minVar, maxSharpe, riskParity, invVol, maxDiv, hrp };

/**
 * 按方法 id 求权重。ctx 同 optimize.js，另有 groups:[{ids, cap}] 和目标收益 ret。
 * 有分组上限时，方差类方法精确求解；其余方法先照常算，再取满足上限的最近一组权重。
 */
export function runMethod(id, ctx) {
  const n = ctx.cov.length;
  if (!capsOf(ctx).length) return id === 'target' ? target(ctx, ctx.ret) : DIRECT[id](ctx);
  const p = box(ctx), least = () => bounded(p, zeros(n)), out = (w, note) => (w ? Object.assign(tidy(w), note ? { note } : {}) : fail(n, CAP_FAIL));
  if (id === 'minVar') return out(least());
  if (id === 'maxDiv') return out(bestRatio(p, ctx.cov.map((r, i) => Math.sqrt(Math.max(0, r[i])))) ?? least());
  if (id === 'maxSharpe') {
    const w = bestRatio(p, ctx.mu.map(m => m - (ctx.rf || 0)));
    return w ? out(w) : out(least(), '满足限制的组合都跑不赢无风险利率，已改用最小方差');
  }
  if (id === 'target') {
    const avg = mean(ctx.mu), size = Math.max(...ctx.mu.map(m => Math.abs(m - avg))) || 1, w = bounded(p, zeros(n), ctx.mu.map(m => (m - avg) / size), (ctx.ret - avg) / size);
    return w ? tidy(w) : fail(n, '在现有限制下做不到这个目标收益');
  }
  const raw = DIRECT[id](ctx);
  if (raw.reason) return raw;
  return out(bounded({ ...p, G: p.G.map((r, i) => r.map((_, j) => (i === j ? 1 : 0))) }, raw), raw.note);
}

/** 有效前沿：[{ret, vol, sharpe, w}]，从最小方差到收益最高 */
export function efficient(ctx, points = 40) {
  if (!capsOf(ctx).length) return frontier(ctx, points);
  const p = box(ctx), low = bounded(p, zeros(p.n)), size = Math.max(...ctx.mu.map(Math.abs)) || 1;
  const high = bounded({ ...p, G: p.G.map((r, i) => r.map((_, j) => (i === j ? 1e-4 : 0))) }, ctx.mu.map(m => m / size));
  if (!low || !high) return [];
  const a = dot(low, ctx.mu), b = dot(high, ctx.mu), out = [];
  for (let i = 0; i < points; i++) {
    const w = i === 0 ? low : i === points - 1 ? high : runMethod('target', { ...ctx, ret: a + (b - a) * i / (points - 1) });
    if (w.every(isNum)) out.push({ ...evaluate(w, ctx), w: tidy(w) });
  }
  return out;
}

/** 随机组合是否满足分组上限 */
export const withinCaps = (w, groups) => (groups ?? []).every(g => sum(g.ids.map(i => w[i])) <= g.cap + 1e-9);

/* ---------- 样本外检验 ---------- */

/**
 * 滚动检验（生成器，配 runTask 用）：每隔 step 期，用之前 look 期的数据重新估计并换仓，之后权重随行情漂移，换仓按 cost 收费。
 * rets[i][k] 是 times[k] 到 times[k+1] 的收益。inSharpe 是每次估计时"算出来的夏普"的平均，和样本外夏普一比就是估计误差。
 * @returns {{times, runs: {id, nav, inSharpe, turnover, fails, stats}[], count}|null}
 */
export function* walkTask({ rets, times, methods, look, step, cost = 0, ppy = 365, rf = 0, lo, hi, groups, shrunk = true }) {
  const n = rets.length, T = rets[0]?.length ?? 0, rounds = Math.ceil((T - look) / step);
  if (!(rounds > 1)) return null;
  const runs = methods.map(id => ({ id, v: 1, w: zeros(n), nav: [1], turn: 0, guess: [], fails: 0 }));
  for (let j = 0; j < rounds; j++) {
    const at = look + j * step, past = rets.map(r => r.slice(at - look, at));
    const cov = (shrunk ? shrink(past) : covMatrix(past)).map(r => r.map(v => v * ppy)), ctx = { mu: past.map(r => mean(r) * ppy), cov, rf, lo, hi, groups };
    for (const [k, m] of runs.entries()) {
      let w = runMethod(m.id, ctx);
      if (!w.every(isNum)) { w = ones(n).map(x => x / n); m.fails++; }
      const moved = sum(w.map((x, i) => Math.abs(x - m.w[i])));
      if (j) m.turn += moved / 2;
      m.v *= 1 - cost * moved;
      m.guess.push(evaluate(w, ctx).sharpe);
      m.w = [...w];
      for (let s = at; s < Math.min(T, at + step); s++) {
        let gain = 0;
        for (let i = 0; i < n; i++) gain += m.w[i] * rets[i][s];
        for (let i = 0; i < n; i++) m.w[i] *= (1 + rets[i][s]) / (1 + gain);
        m.nav.push(m.v *= 1 + gain);
      }
      yield (j + (k + 1) / runs.length) / rounds;
    }
  }
  const axis = times.slice(look), years = (T - look) / ppy;
  return { times: axis, count: rounds, runs: runs.map(m => ({ id: m.id, nav: m.nav, fails: m.fails, inSharpe: mean(m.guess), turnover: m.turn / years, stats: perf(m.nav, axis, { rf, ppy }) })) };
}

/* ---------- 漂移带 ---------- */

/** 偏离目标不超过 band 的资产按现状不动，剩下的仓位由其余资产按目标比例分。current、goal：{代码: 权重} */
export function bandTargets(current, goal, band = 0) {
  const keys = [...new Set([...Object.keys(current), ...Object.keys(goal)])], at = k => current[k] ?? 0, to = k => goal[k] ?? 0;
  const still = new Set(band > 0 ? keys.filter(k => Math.abs(at(k) - to(k)) <= band + 1e-12) : []), move = keys.filter(k => !still.has(k));
  const left = sum(keys.map(to)) - sum([...still].map(at)), base = sum(move.map(to));
  return Object.fromEntries(keys.map(k => [k, still.has(k) ? at(k) : base > 0 ? to(k) * Math.max(0, left) / base : 0]));
}
