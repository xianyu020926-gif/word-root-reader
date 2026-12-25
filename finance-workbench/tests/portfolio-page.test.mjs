import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equityCurve, twr } from '../js/lib/portfolio.js';
import { attribute, basket, canonical, cashEffect, contributions, currencySplit, markDuplicates, periodStart, periodTable, readColumns, runningQty, windowOf } from '../js/lib/portfolio-page.js';
import { parseTransactions } from '../js/lib/csv.js';

const near = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const sum = a => a.reduce((x, y) => x + y, 0);
const day = i => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
const idx = d => Math.round((Date.parse(d) - Date.UTC(2026, 0, 5)) / 864e5);
const PX = { A: i => 10 * (1 + 0.01 * i), B: i => 50 - 0.2 * i + 3 * Math.sin(i), U: i => 20 + 0.1 * i };
const priceAt = (s, d) => PX[s][Symbol.iterator] ? NaN : PX[s](idx(d)) / (s === 'A' && idx(d) >= 20 ? 2 : 1);
const convert = (x, a, b) => x * { CNY: 1, USD: 7 }[a] / { CNY: 1, USD: 7 }[b];
const tx = (i, type, symbol, qty, price, x) => ({ id: `t${i}${type}${symbol}`, portfolioId: 'p', date: day(i), type, symbol, qty, price, currency: 'CNY', ...x });
const LIST = [
  { id: 'd1', portfolioId: 'p', date: day(0), type: 'deposit', amount: 20000, currency: 'CNY' },
  tx(1, 'buy', 'A', 1000, 10.1, { fee: 5 }), tx(3, 'buy', 'U', 40, 20.5, { currency: 'USD', fee: 1 }), tx(5, 'buy', 'B', 60, 48),
  { id: 'dv', portfolioId: 'p', date: day(9), type: 'dividend', symbol: 'A', amount: 300, tax: 30, currency: 'CNY' },
  { id: 'd2', portfolioId: 'p', date: day(12), type: 'deposit', amount: 8000, currency: 'CNY' },
  { id: 'sp', portfolioId: 'p', date: day(20), type: 'split', symbol: 'A', ratio: 2, currency: 'CNY' },
  tx(24, 'sell', 'B', 60, 44, { fee: 4, tax: 2 }), tx(26, 'sell', 'A', 500, 6.2), tx(26, 'buy', 'A', 200, 6.1),
  { id: 'w1', portfolioId: 'p', date: day(30), type: 'withdraw', amount: 3000, currency: 'CNY' },
  { id: 'in', portfolioId: 'p', date: day(31), type: 'interest', amount: 12, currency: 'CNY' }, { id: 'fe', portfolioId: 'p', date: day(33), type: 'fee', amount: 9, currency: 'CNY' },
];
const curve = equityCurve(LIST, { priceAt, convert, base: 'CNY', to: day(40) });
const series = twr(curve).series;

test('贡献之和等于时间加权收益率，盈亏之和等于总值变化减净流入', () => {
  for (const from of ['', day(10), day(25), day(40)]) {
    const c = contributions(LIST, curve, series, { from, priceAt, convert, base: 'CNY' }), w = windowOf(series, from);
    near(c.total, series.at(-1).nav / w.nav0 - 1);
    const part = curve.slice(w.whole ? 0 : w.i + 1);
    near(c.pnl, curve.at(-1).value - (w.whole ? 0 : curve[w.i].value) - sum(part.map(p => p.flow)), 1e-9);
    near(sum(c.rows.map(r => r.weight)) + c.cash.weight, 1);
  }
  const all = contributions(LIST, curve, series, { priceAt, convert, base: 'CNY' });
  near(all.cash.pnl, 12 - 9);
  // B：60 股 48 买、44 卖，费税 6；含分红的 A 按手算核对
  near(all.rows.find(r => r.symbol === 'B').pnl, 60 * (44 - 48) - 6);
  near(all.rows.find(r => r.symbol === 'A').pnl, 1700 * priceAt('A', day(40)) - 10100 - 5 + 270 + 3100 - 1220);
  near(all.rows.find(r => r.symbol === 'U').pnl, 7 * (40 * (24 - 20.5) - 1));
  assert.equal(all.rows.find(r => r.symbol === 'A').qty, 1700);
});

test('区间表：起点、收益、基准与金额', () => {
  assert.equal(periodStart('week', '2026-12-25'), '2026-12-21');
  assert.equal(periodStart('ytd', '2026-12-25'), '2026-01-01');
  assert.equal(periodStart('all', '2026-12-25'), '');
  const t = Object.fromEntries(periodTable(curve, series, { now: day(40), benchAt: d => 100 + idx(d) }).map(x => [x.id, x]));
  near(t.all.ret, series.at(-1).nav - 1);
  near(t.all.bench, 0.4);
  near(t.month.ret, series.at(-1).nav / series[idx('2026-01-31')].nav - 1);
  near(t.month.bench, 140 / (100 + idx('2026-01-31')) - 1);
  near(t.day.pnl, curve.at(-1).value - curve.at(-2).value);
  near(t.all.pnl, curve.at(-1).value - 25000);
  assert.equal(t.ytd.from, day(0));
  assert.ok(Number.isNaN(t['1y'].ret));
});

test('逐笔持仓与现金变动', () => {
  const q = runningQty(LIST);
  assert.deepEqual([q.get('t1buyA'), q.get('sp'), q.get('t26sellA'), q.get('t26buyA'), q.get('t24sellB')], [1000, 2000, 1500, 1700, 0]);
  assert.deepEqual([cashEffect(LIST[1]), cashEffect(LIST[4]), cashEffect(LIST[7]), cashEffect(LIST.at(-1)), cashEffect(LIST[6])], [-10105, 270, 60 * 44 - 6, -9, 0]);
});

test('行业归因合计等于超额收益；指数 ETF 穿透后不改变合计', () => {
  const members = [{ symbol: 'x', sector: '银行', shares: 10 }, { symbol: 'y', sector: '医药', shares: 5 }, { symbol: 'z', sector: '医药', shares: 5 }];
  const px = { x: [10, 11], y: [10, 9], z: [10, 14] }, b = basket(members, (s, d) => px[s][d], 0, 1);
  near(b.ret, (110 + 45 + 70) / 200 - 1);
  near(sum(b.sectors.map(s => s.weight * s.ret)), b.ret);
  const c = { rows: [{ symbol: 'ETF', weight: 0.5, contrib: 0.08 }, { symbol: 'x', weight: 0.3, contrib: 0.02 }], cash: { contrib: 0.001 } };
  const rows = attribute(c, s => (s === 'ETF' ? b : '银行'), b);
  near(sum(rows.map(r => r.total)), 0.101 - b.ret);
  near(sum(rows.map(r => r.wp)), 1);
  near(rows.find(r => r.sector === '银行').wp, 0.5 * 0.5 + 0.3);
  const fx = currencySplit([{ currency: 'USD', weight: 0.4, contrib: 0.04, pnl: 4 }, { currency: 'CNY', weight: 0.5, contrib: 0.01, pnl: 1 }], 'CNY', () => 0.05);
  near(fx.find(r => r.currency === 'USD').fx, 0.4 * 1.1 * 0.05);
  assert.equal(fx.find(r => r.currency === 'CNY').fx, 0);
});

test('导入：列对应、标准化、去重', () => {
  const text = '客户号,12345\n成交日期,操作,证券代码,证券名称,成交数量,成交均价,手续费,印花税,过户费\n20260106,证券买入,600519,某酒,100,1500.5,5,0,0.3\n20260110,证券卖出,600519,某酒,100,1520,5,76,0.3\n';
  const c = readColumns(text);
  assert.ok(c.known);
  assert.equal(c.header[c.cols.price], '成交均价');
  const { transactions, names, errors } = parseTransactions(canonical(c.rows, c.cols));
  assert.equal(errors.length, 0);
  assert.deepEqual(names, { 600519: '某酒' });
  assert.deepEqual([transactions[0].type, transactions[0].qty, transactions[0].fee, transactions[1].tax], ['buy', 100, 5.3, 76]);
  const odd = readColumns('甲,乙,丙,丁\n2026-01-06,600519,100,1500\n');
  assert.equal(odd.known, false);
  assert.equal(parseTransactions(canonical(odd.rows, { ...odd.cols, date: 0, symbol: 1, qty: 2, price: 3 })).transactions[0].type, 'buy');
  const twice = [transactions[0], transactions[0]];
  assert.deepEqual(markDuplicates(twice, [transactions[0]]).map(t => t.dup), [true, false]);
});
