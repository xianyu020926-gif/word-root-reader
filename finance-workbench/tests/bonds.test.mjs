import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as lib from '../js/lib/bonds.js';
import {
  bill, bootstrap, dayCount, discount, duration, fitNS, forward, interp, keyRates, nelsonSiegel,
  priceBond, scenario, schedule, yearFraction, ytm, zSpread,
} from '../js/lib/bonds.js';
import { rate } from '../js/lib/tvm.js';

const gold = JSON.parse(readFileSync(new URL('./fixtures/bond-golden.json', import.meta.url), 'utf8'));
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} 得到 ${a}，应为 ${b}`);

test('计息天数与 QuantLib 一致', () => {
  for (const [a, b, d30, act, isda] of gold.days) {
    assert.equal(dayCount(a, b, '30/360'), d30, `${a} ${b}`);
    assert.equal(dayCount(a, b, 'ACT/ACT'), act);
    near(yearFraction(a, b, 'ACT/ACT'), isda, 1e-12, `${a} ${b}`);
    near(yearFraction(a, b, 'ACT/360'), act / 360, 1e-12);
  }
  assert.ok(Number.isNaN(dayCount('2026-02-30', '2026-03-01')));
  assert.ok(Number.isNaN(dayCount('2026-01-01', '2026-03-01', '其他')));
});

test('价格、应计利息、久期、凸性、收益率与 QuantLib 一致（全程复利）', () => {
  for (const c of gold.bonds) {
    const bond = { settle: c.settle, maturity: c.maturity, freq: c.freq, conv: c.conv, coupon: c.coupon, lastSimple: false };
    const tag = JSON.stringify(bond);
    const p = priceBond({ ...bond, ytm: c.ytm });
    near(p.clean, c.clean, 1e-9, tag);
    near(p.accrued, c.accrued, 1e-10, tag);
    assert.deepEqual(p.flows.slice(0, 3).map(x => x.date), c.dates);
    assert.equal(p.flows.length, c.count);
    const d = duration({ ...bond, ytm: c.ytm });
    near(d.macaulay, c.macaulay, 1e-9, tag);
    near(d.modified, c.modified, 1e-9, tag);
    near(d.convexity, c.convexity, 1e-7, tag);
    near(d.effective, c.modified, 1e-4, tag);
    near(d.effectiveConvexity, c.convexity, 1e-2, tag);
    near(ytm({ ...bond, price: c.clean }), c.ytm, 1e-12, tag);
    near(ytm({ ...bond, dirty: p.dirty }), c.ytm, 1e-12, tag);
  }
});

test('ACT/360、ACT/365 与最后一期单利按 Excel PRICE 的文档公式', () => {
  for (const c of gold.excel) {
    const p = priceBond(c);
    near(p.clean, c.clean, 1e-10, JSON.stringify(c));
    near(p.accrued, c.accrued, 1e-10, JSON.stringify(c));
    near(ytm({ ...c, price: c.clean }), c.ytm, 1e-12);
  }
});

test('微软文档示例：PRICE、YIELD、DURATION、MDURATION、TBILL*', () => {
  near(priceBond({ settle: '2008-02-15', maturity: '2017-11-15', coupon: 0.0575, ytm: 0.065, freq: 2, conv: '30/360' }).clean, 94.63436, 1e-5);
  near(ytm({ settle: '2008-02-15', maturity: '2016-11-15', coupon: 0.0575, price: 95.04287, freq: 2, conv: '30/360' }), 0.065, 1e-7);
  near(duration({ settle: '2018-07-01', maturity: '2048-01-01', coupon: 0.08, ytm: 0.09, freq: 2 }).macaulay, 10.9191453, 1e-7);
  near(duration({ settle: '2008-01-01', maturity: '2016-01-01', coupon: 0.08, ytm: 0.09, freq: 2 }).modified, 5.73567, 1e-5);
  const days = dayCount('2008-03-31', '2008-06-01');
  near(bill({ days, discount: 0.0914 }).bey, 0.094151, 1e-6);
  near(bill({ days, discount: 0.09 }).price, 98.45, 1e-9);
  near(bill({ days, price: 98.45 }).mmy, 0.0914169629, 1e-9);
});

test('按年数的简写：平价、零息、非整数期', () => {
  near(priceBond({ face: 1000, coupon: 0.06, freq: 2, ytm: 0.06, years: 10 }).dirty, 1000, 1e-9);
  near(priceBond({ coupon: 0, freq: 1, ytm: 0.05, years: 10 }).clean, 100 / 1.05 ** 10, 1e-10);
  const z = duration({ coupon: 0, freq: 1, ytm: 0.05, years: 10 });
  near(z.macaulay, 10, 1e-12);
  near(z.convexity, 110 / 1.05 ** 2, 1e-9);
  const p = priceBond({ coupon: 0.08, freq: 2, ytm: 0.07, years: 2.25 });
  near(p.accrued, 2, 1e-12);
  near(p.dirty, 4 / 1.035 ** 0.5 + 4 / 1.035 ** 1.5 + 4 / 1.035 ** 2.5 + 4 / 1.035 ** 3.5 + 104 / 1.035 ** 4.5, 1e-10);
  near(priceBond({ coupon: 0.04, freq: 2, ytm: 0.03, years: 0.25 }).dirty, 102 / (1 + 0.03 * 0.25), 1e-12, '最后一期单利');
  near(p.flows.reduce((s, x) => s + x.pv, 0), p.dirty, 1e-12);
  near(ytm({ coupon: 0.03, freq: 1, years: 5, price: 120 }), rate(5, 3, -120, 100), 1e-13, '负收益率');
  near(ytm({ coupon: 0.05, freq: 2, years: 20, price: 12 }), ytm({ coupon: 0.05, freq: 2, years: 20, dirty: 12 }), 1e-13);
});

test('付息日从到期日回推，月末规则可关闭', () => {
  const b = { settle: '2026-01-10', maturity: '2027-06-30', coupon: 0.03, freq: 2 };
  assert.deepEqual(schedule(b).map(x => x.date), ['2026-06-30', '2026-12-31', '2027-06-30']);
  assert.deepEqual(schedule({ ...b, eom: false }).map(x => x.date), ['2026-06-30', '2026-12-30', '2027-06-30']);
  assert.deepEqual(schedule(b).map(x => x.amount), [1.5, 1.5, 101.5]);
  assert.equal(schedule(b)[0].days, 171);
  // 结算日就是付息日：应计为 0，当天的票息归卖方
  const p = priceBond({ ...b, settle: '2026-06-30', ytm: 0.03 });
  near(p.accrued, 0, 0);
  assert.equal(p.flows.length, 2);
  near(p.dirty, 100, 1e-10);
});

test('曲线：剥离、贴现因子、单调三次与 QuantLib / SciPy 一致', () => {
  const g = gold.curve;
  const zero = bootstrap(g.par.map(([t, rate]) => ({ t, rate })));
  g.nodes.forEach(([t, df], i) => near(zero[i].df, df, 1e-11, `t=${t}`));
  for (const [t, df] of g.discount) near(discount(zero, t), df, 1e-11, `t=${t}`);
  for (const [t, r] of g.cubic) near(interp(zero, t, { method: 'cubic' }), r, 1e-12, `t=${t}`);
  // 平价债用剥出的曲线折现应回到 100
  for (const [t, rate] of g.par) {
    const pv = Array.from({ length: t }, (_, i) => discount(zero, i + 1) * rate * 100).reduce((a, b) => a + b, 100 * discount(zero, t));
    near(pv, 100, 1e-10);
  }
  near((1 + interp(zero, 3)) ** 3 * (1 + forward(zero, 3, 5)) ** 2, (1 + interp(zero, 5)) ** 5, 1e-12);
  near(zero[3].fwd, forward(zero, 3, 5), 1e-12);
  const bond = { coupon: 0.04, freq: 1, years: 8, price: 104 };
  near(zSpread({ ...bond, curve: zero }), g.zspread.annual, 1e-10);
  near(zSpread({ ...bond, curve: zero, comp: 'cont' }), g.zspread.cont, 1e-10);
});

test('Hull 表 4.3：由国债价格剥离零息利率（连续复利）', () => {
  const zero = bootstrap([
    { t: 0.25, coupon: 0, price: 97.5 }, { t: 0.5, coupon: 0, price: 94.9 }, { t: 1, coupon: 0, price: 90 },
    { t: 1.5, coupon: 0.08, price: 96 }, { t: 2, coupon: 0.12, price: 101.6 },
  ], { freq: 2 });
  const cont = zero.map(p => Math.log1p(p.zero));
  [0.10127, 0.10469, 0.10536, 0.10681, 0.10808].forEach((r, i) => near(cont[i], r, 6e-6));
});

test('Nelson–Siegel：公式、参数还原、拟合残差不差于多起点非线性最小二乘', () => {
  const p = { b0: 0.031, b1: -0.017, b2: -0.008, tau: 2.3 };
  near(nelsonSiegel(p, 0), 0.014, 1e-15);
  near(nelsonSiegel(p, 1e6), 0.031, 1e-7);
  const ts = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30];
  const back = fitNS(ts.map(t => ({ t, rate: nelsonSiegel(p, t) })));
  for (const k of Object.keys(p)) near(back[k], p[k], 1e-5, k);
  const points = gold.ns.points.map(([t, rate]) => ({ t, rate }));
  assert.ok(fitNS(points).rmse <= gold.ns.ns * (1 + 1e-6));
  const nss = fitNS(points, { svensson: true });
  assert.ok(nss.rmse <= gold.ns.nss * (1 + 1e-3), `${nss.rmse} vs ${gold.ns.nss}`);
  assert.equal(nss.fitted.length, points.length);
  assert.ok(Number.isNaN(fitNS([{ t: 1, rate: 0.02 }]).b0));
});

test('Svensson 最优 tau2 落在 30 年上限时仍能很快结束', () => {
  // 这组数据曾让精修无限循环
  const points = [[0.25, 0.0142], [0.5, 0.0149], [1, 0.0158], [2, 0.0171], [3, 0.0183], [5, 0.0206], [7, 0.0229], [10, 0.0241], [15, 0.0268], [20, 0.0279], [30, 0.0275]].map(([t, rate]) => ({ t, rate }));
  const start = performance.now(), nss = fitNS(points, { svensson: true });
  assert.ok(performance.now() - start < 2000);
  near(nss.tau2, 30, 1e-9);
  assert.ok(nss.rmse < fitNS(points).rmse);
  // 平坦曲线：参数不唯一，但拟合必须精确
  const flat = fitNS(points.map(x => ({ t: x.t, rate: 0.02 })), { svensson: true });
  near(flat.rmse, 0, 1e-12);
});

test('关键利率久期之和等于平行久期，集中在到期附近', () => {
  const flat = { coupon: 0.03, freq: 1, ytm: 0.028, years: 10 };
  const k = keyRates(flat);
  near(k.reduce((s, x) => s + x.duration, 0), duration(flat).modified, 1e-5);
  assert.equal(k.reduce((a, b) => (b.duration > a.duration ? b : a)).t, 10);
  const zero = bootstrap(gold.curve.par.map(([t, rate]) => ({ t, rate })));
  const kc = keyRates({ coupon: 0.03, freq: 1, years: 10, price: 101, curve: zero });
  near(kc.reduce((s, x) => s + x.dv01, 0), kc.reduce((s, x) => s + x.duration, 0) * 101 / 1e4, 1e-12);
});

test('利率情景：分解相加、持有收益、陡峭化方向', () => {
  const bond = { coupon: 0.03, freq: 1, ytm: 0.03, years: 10 };
  const s = scenario({ bond, shift: 0.01, twist: 0.005, roll: 0.5 });
  near(s.parts.roll + s.parts.shift + s.parts.twist, s.pnl, 1e-11);
  const p = scenario({ bond, shift: 0.01 });
  near(p.after, priceBond({ ...bond, ytm: 0.04 }).dirty, 1e-9);
  near(p.approx.duration + p.approx.convexity + p.approx.residual, p.parts.shift, 1e-10);
  assert.ok(Math.abs(p.approx.residual) < 0.05);
  // 收益率不变持有一年，收益等于票息（平价债）
  const hold = scenario({ bond, roll: 1 });
  near(hold.coupons, 3, 1e-12);
  near(hold.pct, 0.03, 1e-11);
  assert.ok(scenario({ bond, twist: 0.01 }).pnl < 0);
  assert.ok(scenario({ bond: { ...bond, years: 2 }, twist: 0.01 }).pnl > 0);
  near(scenario({ bond, roll: 10 }).coupons, 130, 1e-9);
});

test('国库券超过 182 天用半年复利口径，来回换算一致', () => {
  for (const days of [28, 91, 182, 183, 270, 364]) {
    const a = bill({ days, discount: 0.045 });
    near(bill({ days, bey: a.bey }).price, a.price, 1e-10, `${days} 天`);
    near(bill({ days, price: a.price }).discount, 0.045, 1e-12);
    if (days > 182) near(a.price * (1 + a.bey / 2) * (1 + a.bey * (days / 365 - 0.5)), 100, 1e-10);
  }
});

test('非法输入返回 NaN 或空数组，不抛错', () => {
  assert.ok(Number.isNaN(priceBond({}).dirty));
  assert.ok(Number.isNaN(priceBond().dirty));
  assert.ok(Number.isNaN(priceBond({ coupon: 0.03, freq: 5, ytm: 0.03, years: 5 }).clean));
  assert.ok(Number.isNaN(priceBond({ coupon: 0.03, ytm: 0.03, settle: '2026-01-01', maturity: '2025-01-01' }).clean));
  assert.ok(Number.isNaN(ytm({ coupon: 0.03, freq: 1, years: 5, price: -1 })));
  assert.ok(Number.isNaN(duration({ coupon: 0.03, freq: 1, years: 5 }).modified));
  assert.ok(Number.isNaN(interp([], 1)));
  assert.ok(Number.isNaN(forward([{ t: 1, rate: 0.02 }], 2, 1)));
  assert.ok(Number.isNaN(zSpread({ coupon: 0.03, years: 5, price: 100 })));
  assert.ok(Number.isNaN(scenario({}).pnl));
  assert.ok(Number.isNaN(bill({ days: 0, price: 99 }).bey));
  assert.ok(Number.isNaN(nelsonSiegel(null, 1)));
  assert.deepEqual([schedule({}), bootstrap(null), bootstrap([{ t: 1 }]), keyRates({}), keyRates()], [[], [], [], [], []]);
  assert.deepEqual(bootstrap([{ t: 1e9, rate: 0.02 }]), [], '期限过长');
  for (const [name, f] of Object.entries(lib)) {
    if (typeof f === 'function') assert.doesNotThrow(() => [f(), f(null), f(null, null, null, null), f({}, {}, {}, {})], name);
  }
});
