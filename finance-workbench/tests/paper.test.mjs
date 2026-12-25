import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, check, openAccount, place, stats, trigger, valuation } from '../js/lib/paper.js';

const DAY = 86400000, T0 = Date.UTC(2026, 0, 5, 2);
const make = ({ price = { A: 10, U: 100 }, bars = {}, fee = 0, closes = {} } = {}) => ({
  p: price,
  get: s => ({ A: { symbol: 'A', name: '甲', type: 'stock', currency: 'CNY' }, U: { symbol: 'U', name: '乙', type: 'stock', currency: 'USD' } })[s],
  price(s) { return this.p[s]; }, bars: (s, a, b) => (bars[s] ?? []).filter(x => x.t >= a && x.t < b), closeOn: (s, d) => closes[d]?.[s] ?? price[s],
  rate: (a, b) => (a === b ? 1 : a === 'USD' ? 7 : 1 / 7), fees: () => ({ fee, tax: 0 }), day: t => new Date(t).toISOString().slice(0, 10), dayEnd: t => (Math.floor(t / DAY) + 1) * DAY,
});
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const start = (o = {}) => openAccount({ initial: 100000, slip: 0, now: T0, ...o });

test('市价买入再卖出：现金、成本、费用、盈亏都对', () => {
  const env = make({ fee: 5 });
  let s = place(start(), { symbol: 'A', side: 'buy', qty: 1000 }, T0, env).state;
  near(s.cash, 100000 - 10000 - 5); near(s.positions.A.cost, 10.005);
  env.p.A = 12;
  near(valuation(s, env).equity, 101995);
  const r = place(s, { symbol: 'A', side: 'sell', qty: 400 }, T0 + 1000, env);
  near(r.trade.pnl, 400 * (12 - 10.005) - 5);
  s = place(r.state, { symbol: 'A', side: 'sell', qty: 600 }, T0 + 2000, env).state;
  assert.deepEqual(s.positions, {});
  near(s.cash, 100000 + 2000 - 15);
  near(stats(s).realized, 2000 - 15);
});
test('外币标的按汇率折算', () => {
  const env = make();
  const s = place(start(), { symbol: 'U', side: 'buy', qty: 10 }, T0, env).state;
  near(s.cash, 100000 - 7000);
  env.p.U = 110;
  near(valuation(s, env).equity, 100700);
});
test('资金不足、超卖、未开做空、A 股整手与 T+1 都会拒绝', () => {
  const env = make();
  assert.match(place(start(), { symbol: 'A', side: 'buy', qty: 10001 }, T0, env).error, /购买力/);
  assert.match(place(start(), { symbol: 'A', side: 'sell', qty: 1 }, T0, env).error, /没有持仓/);
  const cn = start({ cn: true });
  assert.match(check(cn, { symbol: 'A', side: 'buy', qty: 150, type: 'market' }, env, T0), /100/);
  const s = place(cn, { symbol: 'A', side: 'buy', qty: 200 }, T0, env).state;
  assert.match(place(s, { symbol: 'A', side: 'sell', qty: 100 }, T0 + 3600000, env).error, /T\+1/);
  assert.equal(place(s, { symbol: 'A', side: 'sell', qty: 100 }, T0 + DAY, env).error, '');
  assert.match(place(start(), { symbol: 'A', side: 'buy', qty: 1, tp: 9 }, T0, env).error, /止盈/);
});
test('挂单占用购买力，取消前不能重复使用', () => {
  const env = make();
  const s = place(start(), { symbol: 'A', side: 'buy', type: 'limit', price: 9, qty: 10000 }, T0, env).state;
  near(valuation(s, env).power, 10000);
  assert.match(place(s, { symbol: 'A', side: 'buy', qty: 2000 }, T0, env).error, /购买力/);
});
test('触发规则：跳空按开盘价成交，追踪止损跟着最高点走', () => {
  assert.equal(trigger({ type: 'limit', side: 'buy', price: 9 }, { o: 8.5, h: 9.2, l: 8.4, c: 9 }), 8.5);
  assert.equal(trigger({ type: 'limit', side: 'buy', price: 9 }, { o: 10, h: 10, l: 8.9, c: 9 }), 9);
  assert.equal(trigger({ type: 'limit', side: 'sell', price: 11 }, { o: 10, h: 10.9, l: 9, c: 10 }), null);
  assert.equal(trigger({ type: 'stop', side: 'sell', stop: 9 }, { o: 8, h: 8.5, l: 7.9, c: 8 }), 8);
  const o = { type: 'trail', side: 'sell', trail: 0.1, peak: 10 };
  assert.equal(trigger(o, { o: 10, h: 12, l: 10, c: 12 }), null);
  assert.equal(o.peak, 12);
  near(trigger(o, { o: 11.5, h: 11.6, l: 10.5, c: 10.6 }), 10.8);
});
test('离开期间按时间顺序补撮合：先成交入场，再触发止盈，另一张联动单取消', () => {
  const bars = { A: [[1, 10, 10.1, 9.8, 9.9], [2, 9.9, 9.9, 9.4, 9.5], [3, 9.5, 10.5, 9.5, 10.4], [4, 10.4, 11.2, 10.4, 11.1], [5, 11, 11, 8, 8.2]].map(([m, o, h, l, c]) => ({ t: T0 + m * 60000, o, h, l, c })) };
  const env = make({ bars });
  const s = place(start(), { symbol: 'A', side: 'buy', type: 'limit', price: 9.5, qty: 1000, tp: 11, sl: 9 }, T0, env).state;
  const r = advance(s, T0 + 10 * 60000, env);
  assert.deepEqual(r.events.map(e => [e.kind, e.trade.side, e.trade.price, e.trade.t]), [['fill', 'buy', 9.5, T0 + 120000], ['fill', 'sell', 11, T0 + 240000]]);
  assert.equal(r.state.orders.length, 0);
  assert.deepEqual(r.state.positions, {});
  near(r.state.cash, 100000 + 1500);
  assert.equal(r.events[1].trade.reason, '止盈');
});
test('同一根 K 线内同时碰到止盈和止损时按止损算', () => {
  const env = make({ bars: { A: [{ t: T0 + 60000, o: 10, h: 12, l: 8, c: 10 }] } });
  const s = place(start(), { symbol: 'A', side: 'buy', qty: 100, tp: 11, sl: 9 }, T0, env).state;
  const r = advance(s, T0 + 120000, env);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].trade.reason, '止损');
});
test('跨日逐日记录净值', () => {
  const env = make({ closes: { '2026-01-05': { A: 11 }, '2026-01-06': { A: 12 } } });
  const s = place(start(), { symbol: 'A', side: 'buy', qty: 1000 }, T0, env).state;
  env.p.A = 13;
  const r = advance(s, T0 + 2 * DAY, env);
  assert.deepEqual(r.state.curve, [['2026-01-05', 101000], ['2026-01-06', 102000], ['2026-01-07', 103000]]);
});
test('做空与反手：盈亏方向正确', () => {
  const env = make();
  let s = place(start({ short: true }), { symbol: 'A', side: 'sell', qty: 1000 }, T0, env).state;
  near(s.positions.A.qty, -1000);
  env.p.A = 9;
  near(valuation(s, env).equity, 101000);
  s = place(s, { symbol: 'A', side: 'buy', qty: 1500 }, T0 + 1, env).state;
  near(s.positions.A.qty, 500); near(s.positions.A.cost, 9);
  near(s.trades.at(-1).pnl, 1000);
});
test('融资账户亏到维持线以下会强制平仓', () => {
  const env = make();
  const s = place(start({ leverage: 5 }), { symbol: 'A', side: 'buy', qty: 45000 }, T0, env).state;
  env.p.A = 8.3;
  const r = advance(s, T0 + 1000, env);
  assert.equal(r.events[0].kind, 'liquidation');
  assert.deepEqual(r.state.positions, {});
  near(r.state.cash, 100000 - 45000 * 1.7);
});
test('推进不会修改传入的状态', () => {
  const env = make();
  const s = place(start(), { symbol: 'A', side: 'buy', qty: 100, sl: 9.9 }, T0, env).state, text = JSON.stringify(s);
  env.p.A = 9.5;
  assert.equal(advance(s, T0 + 1000, env).events.length, 1);
  assert.equal(JSON.stringify(s), text);
});
