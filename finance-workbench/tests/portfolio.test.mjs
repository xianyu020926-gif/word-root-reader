import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brinson, dividendsByMonth, equityCurve, exposures, hhi, income12m, mirror, mwr, mwrPeriod, positions, twr } from '../js/lib/portfolio.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/pf-golden.json', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} ≠ ${b}`);
const sum = a => a.reduce((x, y) => x + y, 0);
const CNY = { currency: 'CNY' };
const day = i => new Date(Date.UTC(2025, 0, 6 + i)).toISOString().slice(0, 10);
const tx = (date, type, symbol, qty, price, extra) => ({ date, type, symbol, qty, price, ...CNY, ...extra });
const money = (date, type, amount, extra) => ({ date, type, amount, ...CNY, ...extra });
const priceTable = p => (s, d) => p[s][Math.round((Date.parse(d) - Date.UTC(2025, 0, 6)) / 86400000)];

test('持仓、已实现、现金与独立 Python 账本一致（两种成本口径，含做空）', () => {
  golden.cases.forEach((c, k) => {
    for (const method of ['avg', 'fifo']) {
      const got = positions(c.transactions, { method }), want = c[method];
      near(got.cash.CNY, want.cash, 1e-9, `${k} ${method} 现金`);
      for (const [s, w] of Object.entries(want.positions)) {
        const p = got.list.find(x => x.symbol === s);
        for (const f of ['qty', 'cost', 'realized', 'dividends']) near(p[f], w[f], 1e-8, `${k} ${method} ${s} ${f}`);
        if (p.qty) near(p.avgCost, w.cost / w.qty, 1e-9);
        near(sum(got.closed.filter(x => x.symbol === s).map(x => x.pnl)), w.realized, 1e-8, '平仓记录合计');
        if (method === 'fifo') { near(sum(p.lots.map(l => l.qty)), p.qty); near(sum(p.lots.map(l => l.cost)), p.cost, 1e-8); }
      }
    }
    assert.equal(positions(c.transactions).warnings.some(w => w.kind === 'short'), k === 1);
  });
});

test('盈亏恒等式：现金 + 市值 − 净投入 = 浮盈 + 已实现 + 分红 + 利息 − 费用', () => {
  for (const c of golden.cases) for (const method of ['avg', 'fifo']) {
    const { list, cash, totals: t } = positions(c.transactions, { method }), price = priceTable(c.prices);
    const mv = p => p.qty * price(p.symbol, day(419));
    near(cash.CNY + sum(list.map(mv)) - (t.deposits.CNY - (t.withdrawals.CNY ?? 0)),
      sum(list.map(p => mv(p) - p.cost + p.realized + p.dividends)) + (t.interest.CNY ?? 0) - (t.fees.CNY ?? 0), 1e-9);
  }
});

test('逐日净值、时间加权、资金加权与 Python / pyxirr 一致', () => {
  for (const c of golden.cases) {
    const curve = equityCurve(c.transactions, { priceAt: priceTable(c.prices), base: 'CNY', to: c.curve.to });
    assert.equal(curve.length, 420);
    near(curve[0].value, c.curve.first); near(curve[200].value, c.curve.mid); near(curve[419].value, c.curve.last);
    const t = twr(curve);
    near(t.total, c.curve.twr, 1e-9); near(t.annual, (1 + c.curve.twr) ** (365 / 419) - 1, 1e-9);
    assert.equal(t.series.length, 420);
    near(mwr(curve), c.curve.mwr, 1e-8);
    near(mwrPeriod(curve), (1 + c.curve.mwr) ** (419 / 365) - 1, 1e-8);
    // 切片后收益仍可直接相乘
    near((1 + twr(curve.slice(0, 150)).total) * (1 + twr(curve.slice(150)).total) - 1, t.total, 1e-9);
    // from 起步与从头算再截取相同
    const late = equityCurve(c.transactions, { priceAt: priceTable(c.prices), base: 'CNY', from: day(150), to: c.curve.to });
    near(late[0].open, curve[149].value); near(late.at(-1).invested, curve.at(-1).invested); near(twr(late).total, twr(curve.slice(150)).total);
  }
  for (const x of golden.xirr) {
    const base = Date.UTC(2025, 0, 6), at = d => new Date(base + d * 86400000).toISOString().slice(0, 10), n = x.days.length;
    const curve = x.days.map((d, i) => ({ date: at(d), value: i === n - 1 ? x.amounts[i] : 1, flow: i === n - 1 ? 0 : -x.amounts[i], ...(i ? {} : { open: 0 }) }));
    near(mwr(curve), x.rate, 1e-7, 'xirr');
  }
});

test('拆股、先进先出批次、同日拆股先于买入', () => {
  const list = [tx('2026-01-05', 'buy', 'A', 100, 10, { fee: 5 }), tx('2026-01-06', 'buy', 'A', 100, 12), tx('2026-01-08', 'buy', 'A', 10, 6), { date: '2026-01-08', type: 'split', symbol: 'A', ratio: 2, ...CNY }, tx('2026-01-09', 'sell', 'A', 250, 7, { tax: 1 })];
  const p = positions(list, { method: 'fifo' });
  assert.deepEqual(p.closed.map(c => [c.openDate, c.qty, c.days]), [['2026-01-05', 200, 4], ['2026-01-06', 50, 3]]);
  near(p.list[0].realized, 250 * 7 - 1 - 1005 - 300);
  assert.deepEqual(p.list[0].lots.map(l => [l.date, l.qty, l.price]), [['2026-01-06', 150, 6], ['2026-01-08', 10, 6]]);
  assert.equal(positions(list).list[0].qty, 160);
});

test('做空、反手与清仓后的残量', () => {
  const p = positions([tx('2026-01-05', 'sell', 'A', 100, 10, { fee: 10 }), tx('2026-01-15', 'buy', 'A', 150, 8, { fee: 15 })]);
  assert.deepEqual([p.closed[0].side, p.closed[0].days, p.warnings[0].kind, p.warnings[0].qty], ['short', 10, 'short', 100]);
  near(p.closed[0].pnl, 990 - 810); near(p.closed[0].ret, 180 / 990);
  near(p.list[0].qty, 50); near(p.list[0].cost, 405);
  const q = positions([tx('2026-01-05', 'buy', 'B', 0.1, 3), tx('2026-01-05', 'buy', 'B', 0.2, 3), tx('2026-01-06', 'sell', 'B', 0.3, 4)]);
  assert.deepEqual([q.list[0].qty, q.list[0].cost, q.list[0].avgCost, q.warnings.length], [0, 0, 0, 0]);
  near(q.list[0].realized, 0.3);
});

test('没有入金记录时按缺口自动转入，收益率有意义', () => {
  const list = [tx('2026-01-05', 'buy', 'A', 100, 10), tx('2026-01-06', 'sell', 'A', 100, 11), tx('2026-01-06', 'buy', 'B', 100, 12)];
  const p = positions(list);
  assert.deepEqual([p.cash.CNY, p.totals.implicit.CNY], [0, 1100]);
  assert.equal(positions(list, { implicit: false }).cash.CNY, -1100);
  const curve = equityCurve(list, { priceAt: (s, d) => ({ A: 10, B: d > '2026-01-06' ? 13.2 : 12 })[s], base: 'CNY', to: '2026-01-07' });
  assert.deepEqual(curve.map(c => c.flow), [1000, 100, 0]);
  near(twr(curve).total, (1200 / 1100) * (1320 / 1200) - 1);
  // 有过入金就不再补，现金可以为负
  assert.equal(positions([money('2026-01-05', 'deposit', 500), ...list.slice(0, 1)]).cash.CNY, -500);
});

test('清仓当天提现不会算出 −100%，之后的零钱也不影响曲线', () => {
  const list = [money('2026-01-05', 'deposit', 1000), tx('2026-01-05', 'buy', 'A', 100, 10), tx('2026-01-07', 'sell', 'A', 100, 11), money('2026-01-07', 'withdraw', 1099.99), money('2026-01-09', 'interest', 0.05)];
  const curve = equityCurve(list, { priceAt: () => 10, base: 'CNY', to: '2026-01-10' });
  near(curve[2].late, 1099.99); near(twr(curve).total, 0.1, 1e-9);
  near(twr([{ date: '2026-01-05', value: 1000, flow: 1000 }, { date: '2026-01-06', value: 0, flow: -1100 }]).total, 0.1);
});

test('多币种与多组合', () => {
  const rate = { CNY: 1, USD: 7 }, convert = (x, a, b) => x * rate[a] / rate[b];
  const list = [money('2026-01-05', 'deposit', 7000, { portfolioId: 'p' }), money('2026-01-05', 'deposit', 100, { currency: 'USD', portfolioId: 'p' }), tx('2026-01-06', 'buy', 'U', 5, 20, { currency: 'USD', portfolioId: 'p' }), tx('2026-01-06', 'buy', 'A', 100, 10, { portfolioId: 'q' })];
  const p = positions(list);
  assert.deepEqual(p.cash, { CNY: 7000, USD: 0 });
  assert.equal(p.totals.implicit.CNY, 1000, '只有没入金的组合 q 自动转入');
  const curve = equityCurve(list, { priceAt: s => ({ U: 22, A: 10 })[s], convert, base: 'CNY', to: '2026-01-06' });
  assert.deepEqual(curve.map(c => [c.value, c.flow]), [[7700, 7700], [7000 + 5 * 22 * 7 + 1000, 1000]]);
  assert.ok(Number.isNaN(equityCurve(list, { priceAt: () => 1, base: 'CNY' })[1].value), '缺汇率时不能硬加');
  const byBook = ['p', 'q'].map(k => equityCurve(list.filter(t => t.portfolioId === k), { priceAt: s => ({ U: 22, A: 10 })[s], convert, base: 'CNY', to: '2026-01-06' }).at(-1).value);
  near(sum(byBook), curve[1].value);
});

test('asOf、无效记录、缺价回退', () => {
  const list = [tx('2026-01-05', 'buy', 'A', 100, 10), tx('2026-02-05', 'sell', 'A', 50, 12), tx('2026-02-31', 'buy', 'A', 1, 1), { date: '2026-01-05', type: 'gift' }, tx('2026-01-05', 'buy', 'A', null, 3)];
  const p = positions(list, { asOf: '2026-01-31' });
  assert.equal(p.list[0].qty, 100);
  assert.equal(p.warnings.filter(w => w.kind === 'invalid').length, 3);
  assert.deepEqual(equityCurve(list.slice(0, 1), { base: 'CNY', to: '2026-01-06' }).map(c => c.value), [1000, 1000]);
  for (const bad of [undefined, null, 'x', [], [null]]) {
    assert.deepEqual(positions(bad).list, []); assert.deepEqual(equityCurve(bad), []);
    assert.ok(Number.isNaN(twr(bad).total)); assert.ok(Number.isNaN(mwr(bad)));
  }
});

test('Brinson 三项之和恰为超额收益', () => {
  const port = [{ sector: '银行', weight: 0.4, ret: 0.05 }, { sector: '医药', weight: 0.3, ret: -0.02 }, { sector: '半导体', weight: 0.2, ret: 0.12 }];
  const bench = { 银行: { weight: 0.5, ret: 0.03 }, 医药: { weight: 0.3, ret: 0.01 }, 通信: { weight: 0.2, ret: 0.04 } };
  const rows = brinson({ port, bench });
  near(sum(rows.map(r => r.total)), sum(port.map(r => r.weight * r.ret)) - sum(Object.values(bench).map(r => r.weight * r.ret)), 1e-14);
  const chip = rows.find(r => r.sector === '半导体');
  near(chip.allocation, 0.2 * (0.12 - 0.026)); near(chip.selection + chip.interaction, 0);
  near(rows.find(r => r.sector === '现金及其他').allocation, 0.1 * (0 - 0.026));
  near(rows[0].allocation, -0.1 * (0.03 - 0.026)); near(rows[0].selection, 0.5 * 0.02); near(rows[0].interaction, -0.1 * 0.02);
});

test('敞口、集中度、分红统计、同步投入基准', () => {
  const list = [{ sector: '银行', marketValue: 300 }, { sector: '', marketValue: 100 }, { sector: '银行', marketValue: 100 }];
  assert.deepEqual(exposures(list, 'sector').map(x => [x.key, x.value, x.weight]), [['银行', 400, 0.8], ['未分类', 100, 0.2]]);
  near(hhi([0.5, 0.3, 0.2]), 0.38); near(hhi([5, 3, 2]), 0.38); assert.ok(Number.isNaN(hhi([])));
  const divs = [money('2025-11-10', 'dividend', 100, { symbol: 'A', tax: 10 }), money('2026-01-10', 'dividend', 50, { symbol: 'B' }), money('2024-12-31', 'dividend', 70, { symbol: 'A' }), money('2026-01-15', 'interest', 5)];
  assert.deepEqual(dividendsByMonth(divs, { from: '2025-11-01' }).map(m => [m.ym, m.amount]), [['2025-11', 90], ['2025-12', 0], ['2026-01', 50]]);
  const y = income12m(divs, { asOf: '2026-01-31' });
  assert.deepEqual([y.total, y.dividends, y.interest, y.bySymbol[0]], [145, 140, 5, { symbol: 'A', amount: 90 }]);
  const curve = [{ date: 'a', value: 100, flow: 100, open: 0 }, { date: 'b', value: 220, flow: 100, open: 100 }];
  assert.deepEqual(mirror(curve, d => ({ a: 10, b: 11 })[d]).map(x => x.value), [100, 220]);
});

test('两万笔流水仍然很快', () => {
  const list = Array.from({ length: 20000 }, (_, i) => tx(day(i % 700), i % 3 ? 'buy' : 'sell', `S${i % 40}`, 100 + (i % 7) * 10, 10 + (i % 11)));
  const t0 = performance.now();
  positions(list, { method: 'fifo' });
  equityCurve(list, { priceAt: () => 12, base: 'CNY', to: day(1400) });
  assert.ok(performance.now() - t0 < 2500, `${performance.now() - t0} ms`);
});
