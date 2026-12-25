import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as t from '../js/lib/tvm.js';

const gold = JSON.parse(readFileSync(new URL('./fixtures/tvm-golden.json', import.meta.url), 'utf8'));
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} 得到 ${a}，应为 ${b}`);
const rel = (a, b, tol, msg) => near(a, b, tol * Math.max(1, Math.abs(b)), msg);

test('fv / pv / pmt / nper / rate 与 numpy_financial 一致（期末、期初，含零利率和负利率）', () => {
  for (const c of gold.annuity) {
    const tag = JSON.stringify(c);
    rel(t.fv(c.r, c.n, c.pmt, c.pv, c.due), c.fv, 1e-11, tag);
    rel(t.pv(c.r, c.n, c.pmt, c.fv, c.due ? 'begin' : 'end'), c.back, 1e-10, tag);
    rel(t.pmt(c.r, c.n, c.pv, c.fv, c.due), c.pay, 1e-10, tag);
    rel(t.nper(c.r, c.pmt, c.pv, c.fv, c.due), c.n, 1e-9, tag);
    // 利率可能多解，验证解出的利率能让等式成立；从已知利率附近出发应回到它
    near(t.rate(c.n, c.pmt, c.pv, c.fv, c.due, c.r), c.r, 1e-9, tag);
  }
});

test('Excel / numpy 文档示例', () => {
  near(t.fv(0.05 / 12, 120, -100, -100), 15692.9288943357, 1e-8);
  near(t.pmt(0.075 / 12, 180, 200000), -1854.0247200054619, 1e-8);
  near(t.nper(0.07 / 12, -150, 8000), 64.07334877066185, 1e-9);
  near(t.rate(48, -200, 8000), 0.0077014725, 5e-11, 'Excel RATE');
  near(t.xirr([['2008-01-01', -10000], ['2008-03-01', 2750], ['2008-10-30', 4250], ['2009-02-15', 3250], ['2009-04-01', 2750]].map(([date, amount]) => ({ date, amount }))), 0.373362535, 5e-9, 'Excel XIRR');
  near(t.mirr([-120000, 39000, 30000, 21000, 37000, 46000], 0.1, 0.12), 0.126094, 5e-7, 'Excel MIRR');
  near(t.xnpv(0.09, [['2008-01-01', -10000], ['2008-03-01', 2750], ['2008-10-30', 4250], ['2009-02-15', 3250], ['2009-04-01', 2750]].map(([date, amount]) => ({ date, amount }))), 2086.647602, 5e-6, 'Excel XNPV');
});

test('NPV、IRR、MIRR、XIRR 与 numpy_financial / pyxirr 一致', () => {
  for (const c of gold.flows) {
    rel(t.npv(c.r, c.flows), c.npv, 1e-12);
    near(t.irr(c.flows, c.irr), c.irr, 1e-10);
    near(t.mirr(c.flows, c.f, c.r), c.mirr, 1e-12);
  }
  for (const c of gold.xirr) {
    const items = c.items.map(([date, amount]) => ({ date, amount }));
    rel(t.xirr(items, c.xirr), c.xirr, 1e-9, JSON.stringify(c.items));
    rel(t.xnpv(0.07, items), c.xnpv, 1e-11);
    // 顺序打乱不影响结果
    near(t.xirr([...items].reverse(), c.xirr), t.xirr(items, c.xirr), 1e-9);
  }
});

test('IRR 的特殊情形：多解、重根、极端、无解', () => {
  const two = t.irrAll([-1600, 10000, -10000]);
  assert.equal(two.length, 2);
  near(two[0], 0.25, 1e-12);
  near(two[1], 4, 1e-11);
  near(t.irr([-100, 230, -132]), 0.1, 1e-11, '取最接近 10% 的根');
  near(t.irr([-100, 220, -121]), 0.1, 1e-6, '重根');
  near(t.irr([-100, 1]), -0.99, 1e-12);
  near(t.irr([-1, 1e6]), 1e6 - 1, 1e-3);
  near(t.irr([-1e6, ...new Array(360).fill(5307.267)]) * 12, 0.049, 1e-8);
  assert.ok([[10, -1, 5], [1, 2], [0, 0], [], [-1, NaN]].every(f => Number.isNaN(t.irr(f))));
  assert.ok(Number.isNaN(t.xirr([{ date: '2026-01-01', amount: -1 }, { date: '2026-01-01', amount: 2 }])));
  assert.ok(Number.isNaN(t.xirr([{ date: '坏日期', amount: -1 }, { date: '2026-01-01', amount: 2 }])));
});

test('利率换算（Hull 第 4 章示例）与 72 法则', () => {
  near(t.convertRate(0.1, 2, Infinity), 0.09758, 5e-6);
  near(t.convertRate(0.08, Infinity, 4), 0.0808, 5e-5);
  near(t.ear(0.12, 12), 0.12682503013196977, 1e-15);
  near(t.nominal(t.ear(0.07, 365), 365), 0.07, 1e-14);
  near(t.ear(0.05, Infinity), Math.exp(0.05) - 1, 1e-16);
  near(t.doubling(0.08), 9.006468342000588, 1e-12);
  near(t.rule72(0.08), 9, 1e-12);
  near(t.realRate(0.05, 0.03), 0.01941747572815533, 1e-15);
  near(t.cagr(100, 200, 10), 0.07177346253629313, 1e-15);
  near(t.realValue(t.futureCost(100, 0.03, 20), 0.03, 20), 100, 1e-12);
});

test('复利增长与定投', () => {
  const g = t.grow({ initial: 10000, monthly: 1000, annual: 0.08, years: 10, inflation: 0.025 });
  const i = 1.08 ** (1 / 12) - 1;
  near(g.final, -t.fv(i, 120, 1000, 10000), 1e-7);
  assert.equal(g.contributed, 130000);
  near(g.interest, g.final - 130000, 1e-9);
  near(g.real, g.final / 1.025 ** 10, 1e-9);
  assert.equal(g.series.length, 121);
  near(t.grow({ initial: 10000, annual: 0.08, years: 10 }).final, 10000 * 1.08 ** 10, 1e-8);
  near(t.grow({ monthly: 100, annual: 0.05, years: 10, timing: 'begin', compounding: 'nominal' }).final, -t.fv(0.05 / 12, 120, 100, 0, 1), 1e-8);
  assert.equal(t.grow({ monthly: 100, annual: 0, years: 2, step: 0.1 }).contributed, 1200 + 1320);

  const d = t.dca({ prices: [10, 5, 20, 10], amount: 100, dates: ['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01'] });
  assert.equal(d.shares, 45);
  assert.equal(d.value, 450);
  near(d.avgCost, 400 / 45, 1e-12);
  near(d.avgPrice, 11.25, 1e-12);
  assert.ok(d.avgCost < d.avgPrice, '定额定投的平均成本不高于平均价');
  assert.equal(d.lump.value, 400);
  near(t.xnpv(d.annual, [100, 100, 100].map((a, k) => ({ date: `2025-0${k + 1}-01`, amount: -a })).concat({ date: '2025-04-01', amount: 350 })), 0, 1e-6);
  assert.equal(t.dca({ prices: [10, NaN, 20, 10], amount: 100, every: 2 }).times, 2);
});

test('等额本息：与未取整的 ppmt / ipmt 一致，取整后逐期平衡、末期归零', () => {
  for (const c of gold.loan) {
    const fine = t.loan({ ...c, dp: 9 });
    for (const [k, principal, interest] of c.rows) {
      near(fine.rows[k - 1].principal, principal, 1e-4);
      near(fine.rows[k - 1].interest, interest, 1e-4);
    }
    const l = t.loan({ ...c, startDate: '2026-01-31' });
    near(l.firstPayment, c.payment, 0.005);
    let balance = c.principal;
    for (const r of l.rows) {
      near(r.payment, r.principal + r.interest, 1e-6);
      near(r.interest, balance * c.rate / 12, 0.00501);
      balance -= r.principal;
      near(r.balance, balance, 1e-5);
    }
    assert.equal(l.rows.at(-1).balance, 0);
    assert.equal(l.months, c.months);
    near(l.totalPaid, c.principal + l.totalInterest, 1e-6);
    assert.ok(Math.abs(l.lastPayment - l.firstPayment) < 5);
    assert.deepEqual(l.rows.slice(0, 3).map(r => r.date), ['2026-02-28', '2026-03-31', '2026-04-30']);
  }
});

test('等额本金、先息后本、零利率', () => {
  const p = t.loan({ principal: 1200000, rate: 0.036, months: 240, method: 'principal', firstDate: '2026-03-15' });
  assert.equal(p.rows[0].date, '2026-03-15');
  assert.ok(p.rows.every(r => r.principal === 5000));
  near(p.totalInterest, 1200000 * 0.003 * 241 / 2, 1e-6);
  near(p.rows[0].payment - p.rows[1].payment, 15, 1e-9);
  const b = t.loan({ principal: 100000, rate: 0.06, months: 12, method: 'interest' });
  assert.deepEqual([b.rows[0].payment, b.lastPayment, b.totalInterest], [500, 100500, 6000]);
  const z = t.loan({ principal: 1000, rate: 0, months: 3 });
  assert.deepEqual(z.rows.map(r => r.payment), [333.33, 333.33, 333.34]);
});

test('提前还款：缩短年限与减少月供', () => {
  const base = { principal: 1000000, rate: 0.049, months: 360, startDate: '2026-01-15' };
  const none = t.loan(base);
  const cut = t.loan({ ...base, prepay: [{ month: 24, amount: 200000, mode: 'shorten' }] });
  const less = t.loan({ ...base, prepay: [{ month: '2028-01', amount: 200000, mode: 'reduce' }] });
  assert.equal(cut.rows[23].prepay, 200000);
  assert.equal(less.rows[23].prepay, 200000, '按年月匹配到同一期');
  assert.ok(cut.rows.slice(0, -1).every(r => r.payment === none.firstPayment), '月供不变');
  near(cut.months, 24 + Math.ceil(t.nper(0.049 / 12, -none.firstPayment, cut.rows[23].balance)), 0);
  assert.equal(less.months, 360);
  near(less.rows[24].payment, -t.pmt(0.049 / 12, 336, less.rows[23].balance), 0.005);
  assert.ok(cut.savedInterest > less.savedInterest && less.savedInterest > 0);
  assert.equal(cut.savedMonths, 360 - cut.months);
  for (const l of [cut, less]) {
    assert.equal(l.rows.at(-1).balance, 0);
    near(l.rows.reduce((s, r) => s + r.principal + r.prepay, 0), 1000000, 1e-5);
    near(l.rows.reduce((s, r) => s + r.payment + r.prepay, 0), l.totalPaid, 1e-5);
  }
  const eq = t.loan({ ...base, method: 'principal', prepay: [{ month: 12, amount: 100000, mode: 'reduce' }] });
  assert.equal(eq.months, 360);
  near(eq.rows[12].principal, eq.rows[11].balance / 348, 0.005);
  const all = t.loan({ ...base, prepay: [{ month: 3, amount: 5e6, mode: 'shorten' }] });
  assert.equal(all.months, 3);
  assert.equal(all.rows[2].balance, 0);
});

test('方案对比与组合贷', () => {
  const a = { principal: 1000000, rate: 0.035, months: 360 };
  const c = t.compareLoans(a, { ...a, method: 'principal' });
  assert.ok(c.interestDiff > 0 && c.firstPaymentDiff < 0);
  const k = c.crossover - 1;
  assert.ok(c.b.rows[k].payment < c.a.rows[k].payment && c.b.rows[k - 1].payment >= c.a.rows[k - 1].payment);
  const m = t.mixedLoan({ fund: { principal: 600000, rate: 0.026, months: 240 }, commercial: { principal: 900000, rate: 0.031, months: 360 }, startDate: '2026-01-01' });
  assert.equal(m.rows.length, 360);
  near(m.firstPayment, m.fund.firstPayment + m.commercial.firstPayment, 1e-9);
  near(m.totalInterest, m.fund.totalInterest + m.commercial.totalInterest, 1e-6);
  assert.equal(m.rows[239].fundPayment, m.fund.lastPayment);
  assert.equal(m.rows[240].fundPayment, 0);
});

test('分期真实利率与 pyxirr 一致', () => {
  for (const c of gold.instalment) {
    const r = t.flatRateApr({ principal: 12000, months: c.months, feeRate: c.fee });
    // pyxirr 的收敛精度约 1e-10，再用净现值为零确认
    near(r.monthly, c.monthly, 1e-9);
    near(t.npv(r.monthly, [-1, ...new Array(c.months).fill(1 / c.months + c.fee)]), 0, 1e-12);
    near(r.apr, r.monthly * 12, 1e-15);
    near(r.ear, c.ear, 1e-8);
  }
  assert.ok(t.flatRateApr({ principal: 1, months: 12, feeRate: 0.006 }).apr > 1.8 * 0.072);
  assert.equal(t.flatRateApr({ principal: 1200, months: 12, feeRate: 0 }).apr, 0);
  // 手续费一次性在期初收取
  const up = t.flatRateApr({ principal: 1000, months: 10, upfrontRate: 0.05 });
  near(t.npv(up.monthly, [950, ...new Array(10).fill(-100)]), 0, 1e-9);
});

test('凯利、仓位、保本价、强平价', () => {
  near(t.kelly({ p: 0.6, b: 1 }).f, 0.2, 1e-15);
  near(t.kelly({ p: 0.4, b: 1 }).f, -0.2, 1e-15);
  const k = t.kelly({ p: 0.55, b: 2, a: 1 });
  const growth = f => 0.55 * Math.log(1 + 2 * f) + 0.45 * Math.log(1 - f);
  assert.ok(growth(k.f) >= growth(k.f + 0.01) && growth(k.f) >= growth(k.f - 0.01));
  near(k.growth, growth(k.f), 1e-14);
  const s = t.positionSize({ equity: 100000, riskPct: 0.01, entry: 20, stop: 18.5, lot: 100, target: 24.5 });
  assert.deepEqual([s.qty, s.side, s.actualRisk, s.notional], [600, 'long', 900, 12000]);
  near(s.rr, 3, 1e-12);
  assert.equal(t.positionSize({ equity: 100000, riskPct: 0.02, entry: 100, stop: 99, maxPct: 0.5 }).qty, 500);

  const cost = { feeRate: 0.00025, minFee: 5, taxRate: 0.0005, otherRate: 0.00001 };
  for (const qty of [100, 10000]) {
    for (const side of ['long', 'short']) {
      const { price, fees } = t.breakeven({ entry: 10, qty, side, ...cost });
      const fee = (x, sell) => Math.max(5, x * 0.00025) + x * 0.00001 + (sell ? x * 0.0005 : 0);
      const [buy, sell] = side === 'long' ? [10 * qty, price * qty] : [price * qty, 10 * qty];
      near(sell - buy - fee(buy, false) - fee(sell, true), 0, 1e-8, `${side} ${qty}`);
      near(fees, fee(buy, false) + fee(sell, true), 1e-8);
    }
  }
  for (const side of ['long', 'short']) {
    const { price } = t.liquidation({ side, entry: 50000, leverage: 10, mmr: 0.005 });
    const pnl = (side === 'long' ? 1 : -1) * (price - 50000);
    near(5000 + pnl, 0.005 * price, 1e-8);
  }
  near(t.recoveryGain(0.5), 1, 1e-15);
});

test('财务自由、持有成本、远期汇率、点值', () => {
  const f = t.fire({ expense: 120000, assets: 500000, income: 300000, rate: 0.07, inflation: 0.025, age: 30 });
  assert.equal(f.target, 3000000);
  near(-t.fv(f.realRate, f.years, 180000, 500000), 3000000, 1e-5);
  near(f.savingsRate, 0.6, 1e-15);
  assert.equal(t.fire({ expense: 40000, assets: 1e6, saving: 0, rate: 0.05 }).years, 0);
  assert.ok(Number.isNaN(t.fire({ expense: 40000, assets: 0, saving: 0, rate: 0.05 }).years));
  near(t.forwardFx({ spot: 0.75, rd: 0.01, rf: 0.03, T: 2, comp: 'cont' }).forward, 0.7206, 5e-5, 'Hull 例 5.6');
  near(t.forwardFx({ spot: 7.1, rd: 0.018, rf: 0.045, days: 180 }).forward, 7.1 * 1.009 / 1.0225, 1e-12);
  near(t.carryCost({ spot: 40, r: 0.05, T: 0.25 }).fair, 40.503, 5e-4, 'Hull 例：无收益资产远期');
  const c = t.carryCost({ spot: 3500, futures: 3450, days: 73, r: 0.02, q: 0.01 });
  near(3500 * Math.exp((c.impliedRepo - 0.01) * 0.2), 3450, 1e-9);
  assert.equal(t.pip({ lots: 1 }).value, 10);
  near(t.pip({ lots: 2, pipSize: 0.01, toAccount: 1 / 150, pips: 30 }).total, 400, 1e-9);
});

test('日期工具与非法输入', () => {
  assert.equal(t.dayString(t.shiftMonths(t.dayNumber('2024-01-31'), 1)), '2024-02-29');
  assert.equal(t.dayString(t.shiftMonths(t.dayNumber('2023-02-28'), 6, true)), '2023-08-31');
  assert.equal(t.dayNumber('1970-01-02'), 1);
  assert.ok(Number.isNaN(t.dayNumber('2026-13-01')));
  const nan = [t.fv(), t.pv(NaN, 1), t.pmt(0.1, 0, 1), t.nper(0, 0, 1), t.rate(0, 1, 1), t.npv(-1, [1]), t.irr(), t.xirr(null), t.mirr([1, 2], 0.1), t.ear(0.1, 0),
    t.nominal(-2), t.cagr(0, 1, 1), t.doubling(0), t.realRate(0.1, -1), t.grow().final, t.dca().value, t.loan().totalPaid, t.kelly().f, t.positionSize().qty,
    t.breakeven().price, t.liquidation().price, t.fire().target, t.flatRateApr().apr, t.carryCost().fair, t.forwardFx().forward, t.pip({ lots: NaN }).value, t.mixedLoan().totalPaid];
  nan.forEach((x, i) => assert.ok(Number.isNaN(x), `第 ${i} 项`));
  assert.deepEqual([t.loan().rows, t.grow().series, t.irrAll('x'), t.mixedLoan().rows], [[], [], [], []]);
  assert.deepEqual(t.loan({ principal: 0.001, rate: 0.04, months: 12 }).rows, [], '本金不足一分');
  assert.equal(t.dayString(1e12), '');
  assert.equal(t.fire({ expense: 1, assets: 0, saving: 0, rate: 0, maxYears: Infinity }).series.length, 201);
  for (const [name, f] of Object.entries(t)) {
    if (typeof f === 'function') assert.doesNotThrow(() => [f(), f(null), f(null, null, null, null), f({}, {}, {}, {})], name);
  }
});
