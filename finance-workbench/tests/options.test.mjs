import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as o from '../js/lib/options.js';

const gold = JSON.parse(readFileSync(new URL('./fixtures/opt-golden.json', import.meta.url), 'utf8'));
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} 得到 ${a}，应为 ${b}`);
const rel = (a, b, tol, msg) => near(a, b, tol * Math.max(1e-300, Math.abs(b)), msg);
const allNaN = (x, msg) => Object.entries(x).forEach(([k, v]) => typeof v === 'number' && assert.ok(Number.isNaN(v), `${msg} ${k}=${v}`));

test('正态分布函数：两侧尾部相对误差小于 2e-13（经 r=q=0 的数字期权取出）', () => {
  for (const { x, p } of gold.cdf) {
    rel(o.digital({ type: 'call', S: Math.exp(x + 0.5), K: 1, T: 1, r: 0, q: 0, v: 1 }).prob, p, 2e-13, `N(${x})`);
    rel(o.digital({ type: 'put', S: Math.exp(-x + 0.5), K: 1, T: 1, r: 0, q: 0, v: 1 }).prob, p, 2e-13, `N(${x})`);
  }
});

test('BS 价格与全部希腊值对照 QuantLib', () => {
  // 希腊值按标的价格换成可比的量级；volga、charm 的参照来自数值微分，容差放宽
  const unit = { price: 1, theta: 1, vega: 1, rho: 1, phi: 1, volga: 1, gamma: -1 };
  for (const c of gold.bs) {
    const g = o.bs(c);
    for (const [k, v] of Object.entries(c.out)) {
      near(g[k], v, (k === 'volga' || k === 'charm' ? 1e-9 : 1e-12) * c.S ** (unit[k] ?? 0) + 1e-9 * Math.abs(v), `${k} ${JSON.stringify({ ...c, out: 0 })}`);
    }
  }
});

test('Hull 教材数值', () => {
  const h = { S: 42, K: 40, r: 0.1, v: 0.2, T: 0.5 };
  assert.equal(o.bs({ type: 'call', ...h }).price.toFixed(2), '4.76');
  assert.equal(o.bs({ type: 'put', ...h }).price.toFixed(2), '0.81');
  near(o.bs({ type: 'call', S: 930, K: 900, r: 0.08, q: 0.03, v: 0.2, T: 2 / 12 }).price, 51.83, 0.005, '指数期权');
  const g = o.bs({ type: 'call', S: 49, K: 50, r: 0.05, v: 0.2, T: 20 / 52 });
  near(g.delta, 0.522, 5e-4);
  near(g.gamma, 0.066, 5e-4);
  near(g.theta, -4.31 / 365, 5e-5);
  near(g.vega, 0.121, 5e-4);
  near(g.rho, 0.0891, 5e-5);
  near(o.black76({ type: 'put', F: 20, K: 20, r: 0.09, v: 0.25, T: 4 / 12 }).price, 1.12, 0.005, '期货期权');
  near(o.impliedVol(0.043, { type: 'call', S: 1.6, K: 1.6, r: 0.08, q: 0.11, T: 4 / 12 }), 0.141, 5e-4, '外汇期权隐含波动率');
});

test('Black-76 对照 QuantLib', () => {
  for (const c of gold.black76) for (const [k, v] of Object.entries(c.out)) rel(o.black76(c)[k], v, 1e-10, `${k} ${c.type} ${c.F}`);
});

test('平价关系与极限情形', () => {
  const x = { S: 100, K: 95, T: 0.7, r: 0.03, q: 0.02, v: 0.3 };
  const c = o.bs({ type: 'call', ...x }), p = o.bs({ type: 'put', ...x });
  near(c.price - p.price, 100 * Math.exp(-0.014) - 95 * Math.exp(-0.021), 1e-12);
  near(c.price, o.digital({ type: 'call', ...x, kind: 'asset' }).price - 95 * o.digital({ type: 'call', ...x }).price, 1e-12);
  near(o.probITM({ type: 'call', ...x }) + o.probITM({ type: 'put', ...x }), 1, 1e-15);

  const expired = o.bs({ type: 'call', S: 110, K: 100, T: 0, r: 0.05, v: 0.2 });
  assert.deepEqual([expired.price, expired.delta, expired.gamma, expired.theta, expired.vega, expired.itm], [10, 1, 0, 0, 0, 1]);
  assert.equal(o.bs({ type: 'put', S: 110, K: 100, T: 0, r: 0.05, v: 0.2 }).price, 0);
  near(o.bs({ type: 'put', S: 90, K: 100, T: 1, r: 0.05, v: 0 }).price, 100 * Math.exp(-0.05) - 90, 1e-12, '零波动取折现内在价值');
  // 趋近极限时连续
  near(o.bs({ type: 'call', S: 110, K: 100, T: 1e-9, r: 0.05, v: 0.2 }).price, 10, 1e-6);
  const tiny = o.bs({ type: 'call', S: 110, K: 100, T: 1, r: 0.05, v: 1e-6 }), zero = o.bs({ type: 'call', S: 110, K: 100, T: 1, r: 0.05, v: 0 });
  for (const k of ['price', 'delta', 'theta', 'rho', 'charm']) near(tiny[k], zero[k], 1e-9, k);
  assert.equal(o.bs({ type: 'call', S: 0, K: 100, T: 1, r: 0.05, v: 0.2 }).price, 0);
  near(o.bs({ type: 'put', S: 0, K: 100, T: 1, r: 0.05, v: 0.2 }).price, 100 * Math.exp(-0.05), 1e-12);
});

test('CRR 二叉树：逐位对照独立实现、Hull 收敛序列、QuantLib 美式高精度引擎', () => {
  const hull = { type: 'put', S: 50, K: 50, r: 0.1, v: 0.4, T: 5 / 12 };
  for (const [steps, price] of [[5, '4.49'], [30, '4.263'], [50, '4.272'], [100, '4.278'], [500, '4.283']]) {
    assert.equal(o.binomial({ ...hull, steps }).price.toFixed(price.length - 2), price);
  }
  for (const c of gold.american) {
    near(o.binomial({ ...c, steps: 101 }).price, c.crr101, 1e-10);
    near(o.binomial({ ...c, steps: 100, american: false }).price, c.crr100e, 1e-10);
    near(o.binomial({ ...c, steps: 1000 }).price, c.american, 0.006, JSON.stringify(c));
  }
  const e = { type: 'call', S: 100, K: 105, r: 0.04, q: 0, v: 0.25, T: 0.5 };
  near(o.binomial(e).early, 0, 1e-12, '无股息认购不会提前行权');
  const t = o.binomial({ ...e, american: false, steps: 1000 }), b = o.bs(e);
  for (const [k, tol] of [['price', 0.004], ['delta', 5e-4], ['gamma', 5e-5], ['theta', 1e-4], ['vega', 1e-3], ['rho', 1e-3]]) near(t[k], b[k], tol, k);
  // 波动率极低时 CRR 概率越界，换树后仍应接近确定性价值
  near(o.binomial({ type: 'call', S: 100, K: 100, r: 0.1, v: 0.002, T: 1, steps: 50 }).price, 100 - 100 * Math.exp(-0.1), 1e-6);
  assert.equal(o.binomial({ type: 'put', S: 50, K: 60, r: 0.1, v: 0, T: 1 }).price, 10);
});

test('单障碍期权 8 种类型对照 QuantLib', () => {
  for (const c of gold.barrier) near(o.barrier(c).price, c.price, 1e-11, JSON.stringify(c));
  const x = { type: 'call', S: 100, K: 100, H: 90, T: 0.5, r: 0.05, q: 0.02, v: 0.3 };
  const into = o.barrier({ ...x, kind: 'down-in' }), out = o.barrier({ ...x, kind: 'down-out' }), plain = o.bs(x);
  for (const k of ['price', 'delta', 'gamma', 'theta', 'vega', 'rho']) near(into[k] + out[k], plain[k], 1e-4 * Math.max(1, Math.abs(plain[k])), `敲入 + 敲出 = 普通 ${k}`);
  assert.deepEqual([o.barrier({ ...x, S: 89, kind: 'down-out' }).price, o.barrier({ ...x, S: 89, kind: 'down-out' }).knocked], [0, true]);
  near(o.barrier({ ...x, S: 89, kind: 'down-in' }).price, o.bs({ ...x, S: 89 }).price, 1e-12);
  assert.ok(Number.isFinite(o.barrier({ ...x, v: 0.004, kind: 'down-in' }).price), '极低波动率不溢出');
});

test('数字期权对照 QuantLib', () => {
  for (const c of gold.digital) for (const [k, v] of Object.entries(c.out)) near(o.digital(c)[k], v, 1e-11, `${k} ${c.kind} ${c.type}`);
  near(o.digital({ type: 'put', S: 100, K: 80, T: 0.75, r: 0.06, q: 0.06, v: 0.35, payout: 10 }).price, 2.671, 5e-5, 'Haug 示例');
});

test('亚式：几何闭式解、蒙特卡洛落在误差范围内、控制变量降低误差、种子可复现', () => {
  for (const c of gold.asian) {
    near(o.asianGeo(c), c.geo, 1e-11);
    const m = o.asianMC({ ...c, n: 40000, seed: 11 });
    near(m.price, c.arith, 4 * Math.hypot(m.se, c.se), JSON.stringify(c));
    assert.ok(m.se < m.plainSe / 5, `${m.se} vs ${m.plainSe}`);
  }
  const x = { type: 'call', S: 100, K: 100, T: 1, r: 0.05, v: 0.2, n: 2000, steps: 12 };
  assert.deepEqual(o.asianMC({ ...x, seed: 5 }), o.asianMC({ ...x, seed: 5 }));
  assert.notEqual(o.asianMC({ ...x, seed: 5 }).price, o.asianMC({ ...x, seed: 6 }).price);
});

test('隐含波动率：还原、深度实值虚值、无套利边界', () => {
  for (const c of gold.bs) {
    const p = c.out.price, back = o.impliedVol(p, c);
    const time = p - Math.max(0, (c.type === 'call' ? 1 : -1) * (c.S * Math.exp(-c.q * c.T) - c.K * Math.exp(-c.r * c.T)));
    // 时间价值相对标的越小，浮点数里剩下的有效信息越少
    if (time > 1e-6 * c.S) near(back, c.v, 1e-7, JSON.stringify(c));
  }
  const x = { S: 100, T: 0.5, r: 0.03, q: 0.01 };
  for (const [K, v] of [[1000, 0.4], [20, 0.35], [300, 0.15], [100, 3], [100, 0.001]]) {
    const type = K > 100 ? 'call' : 'put';
    rel(o.impliedVol(o.bs({ type, ...x, K, v }).price, { type, ...x, K }), v, 1e-9, `K=${K} v=${v}`);
  }
  const c = { type: 'call', ...x, K: 80 }, floor = 100 * Math.exp(-0.005) - 80 * Math.exp(-0.015);
  assert.ok(Number.isNaN(o.impliedVol(floor - 0.01, c)));
  assert.ok(Number.isNaN(o.impliedVol(100, c)));
  assert.ok(Number.isNaN(o.impliedVol(-1, c)));
  near(o.impliedVol(floor, c), 0, 1e-6);
  assert.ok(Number.isNaN(o.impliedVol(5, { ...c, T: 0 })));
});

test('策略损益、盈亏平衡点、盈利概率对照 SciPy（含跨期组合）', () => {
  for (const c of gold.strategy) {
    const opt = { t: c.t, r: c.r, q: c.q }, tag = `${c.name} t=${c.t}`;
    for (const [s, y] of c.points) near(o.payoff(c.legs, s, opt), y, 1e-10, tag);
    const roots = o.breakevens(c.legs, opt);
    assert.equal(roots.length, c.roots.length, tag);
    roots.forEach((x, i) => near(x, c.roots[i], 1e-8, tag));
    near(o.probProfit(c.legs, 100, opt), c.prob, 1e-9, tag);
  }
});

const leg = (type, side, K, premium, qty = 1, T = 0.25) => ({ type, side, qty, K, T, premium, v: 0.2 });

test('极值：封顶、无限、S→0，手算对照', () => {
  const at = legs => {
    const e = o.extremes(legs);
    return [e.maxProfit, e.maxLoss].map(x => (Number.isFinite(x) ? Math.round(x * 1e9) / 1e9 : x));
  };
  const stock = { type: 'stock', side: 1, qty: 1, premium: 100 };
  assert.deepEqual(at([leg('call', 1, 100, 5)]), [Infinity, -5]);
  assert.deepEqual(at([leg('call', -1, 100, 5)]), [5, -Infinity]);
  assert.deepEqual(at([leg('put', 1, 100, 4)]), [96, -4]);
  assert.deepEqual(at([leg('put', -1, 100, 4)]), [4, -96]);
  assert.deepEqual(at([leg('call', 1, 100, 5), leg('call', -1, 110, 2)]), [7, -3]);
  assert.deepEqual(at([leg('call', 1, 100, 5), leg('call', -1, 110, 2, 2)]), [9, -Infinity]);
  assert.deepEqual(at([leg('call', -1, 100, 5), leg('call', 1, 110, 2, 2)]), [Infinity, -9]);
  assert.deepEqual(at([stock, leg('call', -1, 110, 2)]), [12, -98]);
  assert.deepEqual(at([stock, leg('put', 1, 90, 1), leg('call', -1, 110, 2)]), [11, -9]);
  assert.deepEqual(at([{ ...stock, side: -1 }, leg('call', 1, 110, 2)]), [98, -12]);
  assert.deepEqual(at([stock]), [Infinity, -100]);
  assert.deepEqual(o.breakevens([leg('call', 1, 100, 5), leg('call', -1, 110, 2)]).map(x => +x.toFixed(9)), [103]);
  assert.deepEqual(o.breakevens([leg('call', -1, 100, 5), leg('put', -1, 100, 4)]).map(x => +x.toFixed(9)), [91, 109]);
  assert.deepEqual(o.breakevens([leg('call', 1, 100, 300, 1)]).map(x => +x.toFixed(6)), [400]);
  assert.deepEqual(o.breakevens([leg('call', 1, 100, 1000, 1)]).map(x => +x.toFixed(6)), [1100], '远处的平衡点');

  // 日历价差：最大亏损约等于净支出；有股息时也不误报“无限”
  const far = { ...leg('call', 1, 100, 6), T: 0.5 }, calendar = [leg('call', -1, 100, 4), far];
  const e = o.extremes(calendar, { r: 0, q: 0 });
  near(e.maxLoss, -2, 1e-9);
  near(e.profitAt, 100, 1e-6);
  near(e.maxProfit, o.bs({ type: 'call', S: 100, K: 100, T: 0.25, r: 0, v: 0.2 }).price - 2, 1e-9);
  assert.ok(o.extremes(calendar, { r: 0.02, q: 0.03 }).maxLoss > -4);
  // 到期前也要找到内部极值
  const early = o.extremes([leg('call', -1, 100, 4), leg('put', -1, 100, 4)], { t: 0.1, r: 0, q: 0 });
  assert.equal(early.maxLoss, -Infinity);
  assert.ok(early.maxProfit < 8 && early.maxProfit > o.payoff([leg('call', -1, 100, 4), leg('put', -1, 100, 4)], 100, { t: 0.1, r: 0, q: 0 }) - 1e-12);
});

test('payoff 的乘数、数组、波动率平移与组合希腊值', () => {
  const legs = [leg('call', 2, 100, 5), { type: 'stock', side: -1, qty: 1, premium: 100 }].map(l => ({ ...l, side: Math.sign(l.side) }));
  assert.deepEqual(o.payoff(legs, [90, 120], { mult: 100 }), [500, -500]);
  const g = o.greeks(legs, 100, { t: 0, r: 0.03, q: 0.01, mult: 10 }), b = o.bs({ type: 'call', S: 100, K: 100, T: 0.25, r: 0.03, q: 0.01, v: 0.2 });
  near(g.delta, 10 * (b.delta - 1), 1e-12);
  near(g.vega, 10 * b.vega, 1e-12);
  near(g.value, 10 * (b.price - 100), 1e-10);
  near(g.pnl, 10 * (b.price - 5), 1e-10);
  near(o.payoff([leg('call', 1, 100, 0)], 100, { t: 0, r: 0, q: 0, dv: 0.05 }), o.bs({ type: 'call', S: 100, K: 100, T: 0.25, r: 0, v: 0.25 }).price, 1e-12);
});

test('策略库：不少于 20 种，任意价位和波动率都能搭出合理的腿', () => {
  assert.ok(o.STRATS.length >= 20);
  assert.equal(new Set(o.STRATS.map(s => s.key)).size, o.STRATS.length);
  assert.equal(new Set(o.STRATS.map(s => s.name)).size, o.STRATS.length);
  for (const s of o.STRATS) {
    assert.ok(['看涨', '看跌', '震荡', '波动放大', '保护', '收益增强'].includes(s.view), s.name);
    assert.ok(s.desc.length > 8);
    for (const [S, v, T] of [[2.873, 0.18, 30 / 365], [100, 0.25, 0.25], [3921, 0.12, 7 / 365], [68000, 0.9, 1], [0.35, 1.5, 2]]) {
      const legs = s.build(S, v, T), tag = `${s.name} S=${S}`;
      assert.ok(legs.length, tag);
      for (const l of legs) {
        assert.ok(['call', 'put', 'stock'].includes(l.type) && Math.abs(l.side) === 1 && l.qty > 0 && l.premium >= 0, tag);
        if (l.type !== 'stock') assert.ok(l.K > 0 && l.T >= T && l.v === v, tag);
      }
      assert.equal(new Set(legs.map(l => `${l.type}${l.K}${l.T}`)).size, legs.length, `${tag} 腿不重复`);
      near(o.payoff(legs, S, { t: 0 }), 0, 1e-9 * S, tag);
      const e = o.extremes(legs);
      assert.ok(e.maxProfit > 0, tag);
      const p = o.probProfit(legs, S);
      assert.ok(p >= 0 && p <= 1, tag);
    }
  }
  const pick = key => o.STRATS.find(s => s.key === key).build(100, 0.25, 0.25);
  const e = key => o.extremes(pick(key));
  for (const key of ['shortStraddle', 'shortStrangle', 'callRatio', 'syntheticShort']) assert.equal(e(key).maxLoss, -Infinity, key);
  for (const key of ['longCall', 'longStraddle', 'longStrangle', 'strip', 'strap', 'callBackspread', 'syntheticLong', 'protectivePut']) assert.equal(e(key).maxProfit, Infinity, key);
  for (const key of ['bullCall', 'bearPut', 'callButterfly', 'ironCondor', 'ironButterfly', 'collar', 'callCalendar', 'diagonal', 'box']) {
    assert.ok(Number.isFinite(e(key).maxProfit) && Number.isFinite(e(key).maxLoss), key);
  }
  const box = e('box');
  near(box.maxProfit, box.maxLoss, 1e-9, '盒式到期收入固定');
  // 认购与认沽蝶式到期损益相同
  for (const s of [80, 95, 100, 111]) near(o.payoff(pick('callButterfly'), s), o.payoff(pick('putButterfly'), s), 1e-9);
  assert.deepEqual([1, 2.9, 10, 20, 100, 500, 4000].map(o.strikeStep), [0.025, 0.05, 0.25, 0.5, 2.5, 10, 100]);
});

test('预期波动、微笑与期权链', () => {
  const m = o.expectedMove({ S: 100, v: 0.2, T: 0.25 });
  near(m.move, 10, 1e-12);
  const straddle = o.bs({ type: 'call', S: 100, K: 100, T: 0.25, r: 0, v: 0.2 }).price * 2;
  near(m.absMove, straddle, 0.02);
  near(o.probITM({ type: 'call', S: 100, K: m.hi, T: 0.25, r: 0, v: 0.2 }), 0.158655, 1e-6, '上沿以上的概率 ≈ 15.87%');
  assert.equal(o.smileVol(100, 100, 0.25, { atm: 0.2 }), 0.2);
  assert.ok(o.smileVol(80, 100, 0.25, { atm: 0.2, skew: -0.1 }) > 0.2);
  near(o.smileVol(110, 100, 1, { atm: 0.2, skew: -0.1, curv: 0.2 }), 0.2 - 0.1 * Math.log(1.1) + 0.2 * Math.log(1.1) ** 2, 1e-15);

  const rows = o.chain({ S: 101.3, T: 0.25, r: 0.02, q: 0.01, atm: 0.22, strikes: 11 });
  assert.equal(rows.length, 11);
  assert.equal(rows.filter(x => x.atm).length, 1);
  for (const [i, x] of rows.entries()) {
    if (i) assert.ok(x.K > rows[i - 1].K && x.call.price < rows[i - 1].call.price && x.put.price > rows[i - 1].put.price);
    near(x.call.price - x.put.price, 101.3 * Math.exp(-0.0025) - x.K * Math.exp(-0.005), 1e-10);
    assert.equal(x.call.iv, x.put.iv);
    near(o.impliedVol(x.call.price, { type: 'call', S: 101.3, K: x.K, T: 0.25, r: 0.02, q: 0.01 }), x.iv, 1e-8);
  }
  assert.deepEqual(o.chain({ S: 100, T: 0.1, r: 0, strikes: [90, 100] }).map(x => x.K), [90, 100]);
});

test('非法输入返回 NaN 或空数组，不抛错', () => {
  allNaN(o.bs(), 'bs');
  allNaN(o.bs({ type: 'call', S: 100, K: 100, T: 1, v: 0.2 }), '缺利率');
  allNaN(o.bs({ type: '其他', S: 100, K: 100, T: 1, r: 0, v: 0.2 }), '类型');
  allNaN(o.bs({ type: 'call', S: -1, K: 100, T: 1, r: 0, v: 0.2 }), '负价格');
  for (const f of [o.black76, o.binomial, o.barrier, o.digital, o.asianMC, o.expectedMove]) assert.ok(Object.values(f()).some(Number.isNaN), f.name);
  assert.ok(Number.isNaN(o.impliedVol()));
  assert.ok(Number.isNaN(o.asianGeo()));
  assert.ok(Number.isNaN(o.payoff(null, 100)));
  assert.ok(Number.isNaN(o.payoff([{ type: 'call', side: 1, qty: 1, K: 100, T: 1, premium: NaN, v: 0.2 }], 100)));
  assert.ok(Number.isNaN(o.greeks([], 100).delta));
  assert.ok(Number.isNaN(o.extremes([]).maxLoss));
  assert.ok(Number.isNaN(o.probProfit([], 100)));
  assert.ok(Number.isNaN(o.smileVol(0, 1, 1)));
  assert.deepEqual([o.breakevens(), o.chain(), o.STRATS[0].build(-1, 0.2, 1)], [[], [], []]);
  assert.ok(Number.isNaN(o.asianMC({ type: 'call', S: 100, K: 100, T: 1, r: 0, v: 0.2, n: 1e9 }).price), '路径数过大');
  for (const [name, f] of Object.entries(o)) {
    if (typeof f === 'function') assert.doesNotThrow(() => [f(), f(null), f(null, null, null, null), f({}, {}, {}, {})], name);
  }
});
