import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as lib from '../js/lib/valuation.js';
import {
  RATIOS, altmanZ, beneishM, capm, dcf, ddmGordon, ddmH, ddmTwoStage, dupont, football, multiples,
  piotroski, ratios, residualIncome, reverseDcf, sensitivity, wacc,
} from '../js/lib/valuation.js';

const gold = JSON.parse(readFileSync(new URL('./fixtures/val-golden.json', import.meta.url), 'utf8'));
const [prev, cur] = gold.statements;
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} 得到 ${a}，应为 ${b}`);

test('CAPM 与 WACC', () => {
  near(capm({ rf: 0.03, beta: 1.2, erp: 0.05 }), 0.09, 1e-15);
  near(capm({ rf: 0.03, beta: 1.2, rm: 0.08, extra: 0.01 }), 0.1, 1e-15);
  near(wacc({ equity: 600, debt: 400, ke: 0.1, kd: 0.05, tax: 0.25 }), 0.075, 1e-15);
  near(wacc({ equity: 500, debt: 300, preferred: 200, ke: 0.12, kd: 0.06, kp: 0.08, tax: 0.25 }), 0.0895, 1e-15);
});

test('多阶段 DCF 与独立实现一致：两种现金流口径、两种终值、年中折现、增速过渡', () => {
  for (const { input, out } of gold.dcf) {
    const r = dcf(input), tag = JSON.stringify(input);
    for (const k of ['ev', 'perShare', 'tv', 'tvShare']) near(r[k], out[k], 1e-12, `${k} ${tag}`);
    out.fcf.forEach((x, i) => near(r.rows[i].fcf, x, 1e-12));
    near(r.pvFcf + r.pvTv, r.ev, 1e-14);
    near(r.equity, r.ev - input.netDebt, 1e-14);
    // 隐含倍数与隐含增速互相还原
    const other = r.impliedMultiple === input.terminal.multiple
      ? { method: 'gordon', g: r.impliedG } : { method: 'multiple', multiple: r.impliedMultiple };
    if (!input.midYear && (input.fcf0 || other.method === 'multiple')) near(dcf({ ...input, terminal: other }).ev, r.ev, 1e-12, `互推 ${tag}`);
  }
  const { input } = gold.dcf[4], r = dcf(input);
  near(dcf({ ...input, terminal: { method: 'gordon', g: r.impliedG } }).ev, r.ev, 1e-12, '年中折现下由倍数反推增速');
});

test('单阶段 DCF 等于增长年金加永续增长的闭式解', () => {
  const g = 0.08, k = 0.1, n = 10, gt = 0.03;
  const annuity = 100 * 1.08 / (k - g) * (1 - (1.08 / 1.1) ** n), tv = 100 * 1.08 ** n * 1.03 / (k - gt) / 1.1 ** n;
  near(dcf({ fcf0: 100, stages: [{ years: n, growth: g }], wacc: k, terminal: { method: 'gordon', g: gt } }).ev, annuity + tv, 1e-13);
  const simple = dcf({ revenue0: 1000, margins: { fcf: 0.1 }, stages: [{ years: 5, growth: 0.05 }], wacc: 0.1, terminal: { g: 0.02 } });
  near(simple.ev, dcf({ fcf0: 100, stages: [{ years: 5, growth: 0.05 }], wacc: 0.1, terminal: { g: 0.02 } }).ev, 1e-13);
  assert.ok(Number.isNaN(simple.perShare));
});

test('反向 DCF 还原增速', () => {
  const { input, price, growth } = gold.reverse;
  near(reverseDcf({ ...input, price }), growth, 1e-9);
  near(reverseDcf({ ...input, ev: dcf(input).ev }), input.stages[0].growth, 1e-10);
  near(reverseDcf({ ...input, equity: dcf(input).equity, stage: 1 }), input.stages[1].growth, 1e-10);
  assert.ok(Number.isNaN(reverseDcf({ ...input, price: -100 })));
});

test('股利折现与剩余收益，对照长级数求和', () => {
  near(ddmGordon({ d1: 2, r: 0.1, g: 0.05 }), 40, 1e-14);
  near(ddmGordon({ d0: 2, r: 0.1, g: 0.05 }), 42, 1e-14);
  const two = ddmTwoStage(gold.two);
  near(two.value, gold.two.value, 1e-12);
  assert.equal(two.rows.length, 7);
  near(ddmTwoStage({ d0: 1, g1: 0.05, years: 10, g2: 0.05, r: 0.1 }).value, ddmGordon({ d0: 1, r: 0.1, g: 0.05 }), 1e-13);
  near(ddmH({ d0: 1, gs: 0.05, gl: 0.05, half: 5, r: 0.1 }), 21, 1e-13);
  near(ddmH({ d0: 2, gs: 0.14, gl: 0.04, half: 4, r: 0.09 }), 2 * (1.04 + 4 * 0.1) / 0.05, 1e-13);
  near(residualIncome(gold.ri).value, gold.ri.value, 1e-12);
  // ROE、分红率不变且超额收益按 g 永续时，剩余收益模型与戈登模型等价
  const g = 0.15 * 0.6;
  near(residualIncome({ bps: 10, roe: 0.15, r: 0.12, years: 3, payout: 0.4, persistence: 1 + g }).value, ddmGordon({ d1: 10 * 0.15 * 0.4, r: 0.12, g }), 1e-12);
  near(residualIncome({ bps: 10, roe: 0.12, r: 0.12, years: 5 }).value, 10, 1e-14, 'ROE 等于要求回报时不值溢价');
});

test('敏感性表的行列方向', () => {
  assert.deepEqual(sensitivity((x, y) => x * 10 + y, [1, 2, 3], [4, 5]), [[14, 24, 34], [15, 25, 35]]);
  assert.deepEqual(sensitivity(() => { throw new Error('x'); }, [1], [1]), [[NaN]]);
});

test('财务比率、杜邦、Altman、Beneish 与 pandas 独立计算一致', () => {
  const r = ratios(cur, prev);
  for (const [k, v] of Object.entries(gold.golden.ratios)) near(r[k], v, 1e-12, k);
  assert.deepEqual(Object.keys(r).sort(), RATIOS.map(x => x.key).sort(), 'RATIOS 与返回字段一一对应');
  assert.ok(Object.values(r).every(Number.isFinite));
  near(ratios(cur).roe, cur.netIncome / cur.equity, 1e-14);
  assert.ok(Number.isNaN(ratios({ ...cur, netIncome: -5 }).pe));

  for (const d of [dupont(cur), dupont(cur, prev)]) {
    for (const list of [d.three, d.five]) near(list.reduce((p, x) => p * x.value, 1), d.roe, 1e-13);
  }
  near(dupont(cur, prev).roe, r.roe, 1e-13);

  const z = altmanZ(cur);
  near(z.z, gold.golden.z, 1e-12);
  near(z.z2, gold.golden.z2, 1e-12);
  assert.equal(z.zone, z.z > 2.99 ? 'safe' : z.z < 1.81 ? 'distress' : 'grey');
  const b = beneishM(cur, prev);
  near(b.m, gold.golden.m, 1e-12);
  for (const x of b.items) near(x.value, gold.golden.index[x.key], 1e-12, x.key);
  // 全部指数为 1、无应计项时的基准分
  near(beneishM({ ...prev, cfo: prev.netIncome }, prev).m, -4.84 + 0.92 + 0.528 + 0.404 + 0.892 + 0.115 - 0.172 - 0.327, 1e-12);
});

test('Piotroski F 分逐项', () => {
  const f = piotroski(cur, prev);
  assert.equal(f.items.length, 9);
  assert.equal(f.score, f.items.filter(x => x.pass).length);
  assert.deepEqual(Object.fromEntries(f.items.map(x => [x.key, x.pass])), {
    roa: true, cfo: true,
    droa: cur.netIncome / cur.totalAssets > prev.netIncome / prev.totalAssets,
    accrual: cur.cfo > cur.netIncome, leverage: true,
    liquidity: cur.currentAssets / cur.currentLiabilities > prev.currentAssets / prev.currentLiabilities,
    shares: true, margin: true,
    turnover: cur.revenue / cur.totalAssets > prev.revenue / prev.totalAssets,
  });
  const worse = piotroski({ ...prev, netIncome: -10, cfo: -20 }, { ...cur, shares: 400 });
  assert.equal(worse.items.find(x => x.key === 'shares').pass, false);
  assert.equal(worse.items.find(x => x.key === 'accrual').pass, false);
  assert.ok(piotroski(cur).items.filter(x => !x.known).every(x => !x.pass));
  assert.equal(piotroski().score, 0);
});

test('可比倍数与估值区间', () => {
  const peers = [{ pe: 10, pb: 1, evEbitda: 6 }, { pe: 20, pb: 2, evEbitda: 8 }, { pe: 30, pb: 3, evEbitda: 10 }, { pe: -5, pb: NaN }];
  const m = Object.fromEntries(multiples({ company: cur, peers }).map(x => [x.key, x]));
  assert.equal(m.pe.count, 3);
  near(m.pe.midValue, 20 * cur.eps, 1e-12);
  near(m.pe.lowValue, 15 * cur.eps, 1e-12);
  near(m.evEbitda.midValue, (8 * cur.ebitda - (cur.shortDebt + cur.longDebt - cur.cash)) / cur.shares, 1e-12);
  assert.ok(Number.isNaN(m.ps.midValue));
  const f = football([{ label: 'DCF', lo: 20, hi: 30 }, { label: 'PE', lo: 28, hi: 24, mid: 27 }, { label: '坏', lo: NaN, hi: 1 }], { price: 40 });
  assert.equal(f.items.length, 2);
  assert.deepEqual([f.min, f.max, f.center, f.overlap], [20, 40, 26, [24, 28]]);
  near(f.upside, -0.35, 1e-14);
});

test('非法输入返回 NaN 或空，不抛错', () => {
  const nan = [capm(), wacc(), dcf().ev, dcf({ fcf0: 1, stages: [{ years: 5, growth: 0.1 }], wacc: 0.02, terminal: { method: 'gordon', g: 0.03 } }).ev,
    dcf({ fcf0: 1, stages: [], wacc: 0.1 }).ev, dcf({ fcf0: 1, stages: [null], wacc: 0.1, terminal: null }).ev, reverseDcf(), ddmGordon({ d0: 1, r: 0.05, g: 0.05 }), ddmTwoStage().value, ddmH(), residualIncome().value,
    ratios(null).roe, dupont().roe, altmanZ().z, altmanZ(null).z2, beneishM().m, football().center];
  nan.forEach((x, i) => assert.ok(Number.isNaN(x), `第 ${i} 项得到 ${x}`));
  assert.deepEqual([multiples(), sensitivity(null, [1], [1]), football(null).items], [[], [], []]);
  assert.ok(Number.isNaN(dcf({ fcf0: 1, stages: [{ years: 1e9, growth: 0.1 }], wacc: 0.1 }).ev), '年数过大');
  for (const [name, f] of Object.entries(lib)) {
    if (typeof f === 'function') assert.doesNotThrow(() => [f(), f(null), f(null, null, null, null), f({}, {}, {}, {})], name);
  }
});
