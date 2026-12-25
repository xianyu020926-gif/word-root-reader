import test from 'node:test';
import assert from 'node:assert/strict';
import { buyHold, cutRound, pickRound, play, progress, randomTraders, rankOf, review, score, WARMUP } from '../js/lib/training.js';
import { run } from '../js/lib/backtest.js';
import { rng } from '../js/lib/stats.js';

const DAY = 86400000;
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);
const B = (o, h, l, c, v = 1) => ({ o, h, l, c, v });
const walk = (n, seed = 7) => {
  const r = rng(seed);
  let c = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = c * (1 + (r() - 0.5) * 0.02);
    c = o * (1 + (r() - 0.48) * 0.05);
    return { t: Date.UTC(2010, 0, 1) + i * DAY, o, h: Math.max(o, c) * (1 + r() * 0.01), l: Math.min(o, c) * (1 - r() * 0.01), c, v: 1000 * (1 + r()) };
  });
};

test('买入、加仓、减仓、平仓：手算', () => {
  const bars = [B(100, 102, 99, 101), B(110, 112, 108, 111), B(120, 121, 118, 119), B(90, 95, 89, 94), B(95, 96, 94, 95)];
  const r = play({ bars, capital: 10000, actions: [{ at: 0, type: 'buy', size: 0.5 }, { at: 1, type: 'buy', size: 0.25 }, { at: 2, type: 'sell', size: 0.5 }, { at: 3, type: 'close' }] });
  // 5000/100 = 50 份；权益 10500 的 25% = 2625，买 2625/110 份
  const q1 = 50, q2 = 2625 / 110, q = q1 + q2;
  assert.equal(r.trades.length, 1);
  const [t] = r.trades;
  near(t.entry, (5000 + 2625) / q);
  near(t.exit, (120 + 90) / 2);
  near(t.pnl, (q / 2) * 210 - 7625);
  near(r.equity.at(-1), 10000 + t.pnl);
  assert.deepEqual([t.from, t.to, t.days, t.why, t.averaged], [0, 3, 3, 'order', 0]);
  near(t.size, 0.7625);
  near(r.equity[0], 10050);
  assert.equal(r.qty, 0);
});

test('手续费满仓不透支，做空盈亏，强制平仓', () => {
  const bars = [B(100, 100, 100, 100), B(80, 80, 80, 80)];
  const long = play({ bars, capital: 1000, fee: 0.01, actions: [{ at: 0, type: 'buy', size: 1 }] });
  near(long.equity.at(-1), (1000 / 1.01 / 100) * 80 * 0.99);
  near(long.fees, 1000 / 1.01 * 0.01 + (1000 / 1.01 / 100) * 80 * 0.01);
  const short = play({ bars, capital: 1000, actions: [{ at: 0, type: 'short', size: 0.5 }] });
  near(short.equity.at(-1), 1100);
  assert.equal(short.trades[0].side, 'short');
  near(short.trades[0].ret, 0.2);
  const blown = play({ bars: [B(100, 100, 100, 100), B(100, 170, 100, 165), B(165, 165, 165, 165)], capital: 1000, actions: [{ at: 0, type: 'short', size: 1 }] });
  assert.deepEqual([blown.trades[0].why, blown.trades[0].to], ['margin', 1]); // 权益 350 < 1650 × 25%
  near(blown.equity.at(-1), 350);
  const cover = play({ bars: [B(100, 100, 100, 100), B(90, 90, 90, 90), B(80, 80, 80, 80)], capital: 1000, actions: [{ at: 0, type: 'short', size: 1 }, { at: 1, type: 'buy', size: 0.5 }] });
  near(cover.equity.at(-1), 1000 + 5 * 10 + 5 * 20);
});

test('止损止盈：盘中触发、跳空、同一根、改价与撤单', () => {
  const buy = { at: 0, type: 'buy', size: 1, stop: 0.05, target: 0.1 };
  const go = (bars, more = []) => play({ bars, capital: 100, actions: [buy, ...more] }).trades[0];
  assert.deepEqual([go([B(100, 104, 94, 99), B(99, 99, 99, 99)]).why, go([B(100, 104, 94, 99), B(99, 99, 99, 99)]).exit], ['stop', 95]);
  assert.equal(go([B(100, 101, 99, 100), B(90, 92, 88, 91)]).exit, 90); // 跳空低开按开盘价
  assert.equal(go([B(100, 101, 99, 100), B(120, 125, 118, 121)]).exit, 120); // 跳空高开按开盘价
  assert.equal(go([B(100, 111, 94, 100), B(1, 1, 1, 1)]).why, 'stop'); // 同一根都碰到
  near(go([B(100, 101, 99, 100), B(100, 111, 99, 108)]).exit, 110);
  assert.equal(go([B(100, 101, 99, 100), B(100, 101, 97, 98)], [{ at: 1, type: 'stop', price: 98.5 }]).exit, 98.5);
  assert.equal(go([B(100, 101, 99, 100), B(100, 101, 90, 98)], [{ at: 1, type: 'stop', price: null }]).why, 'end');
  const s = play({ bars: [B(100, 106, 99, 104), B(100, 100, 100, 100)], capital: 100, actions: [{ at: 0, type: 'short', size: 1, stop: 0.05 }] }).trades[0];
  assert.deepEqual([s.why, s.exit, s.days], ['stop', 105, 1]);
});

test('没走完时不提前平仓；盈亏加总等于权益变化', () => {
  const bars = walk(60);
  const mid = play({ bars, cursor: 30, capital: 1000, actions: [{ at: 3, type: 'buy', size: 1 }] });
  assert.equal(mid.equity.length, 30);
  assert.ok(mid.qty > 0 && mid.trades.length === 0);
  const r = rng('actions');
  const actions = Array.from({ length: 40 }, (_, k) => ({ at: Math.floor(k * 1.5), type: ['buy', 'sell', 'short', 'close'][Math.floor(r() * 4)], size: [0.25, 0.5, 1][Math.floor(r() * 3)], stop: 0.04, target: 0.06 }));
  const all = play({ bars, capital: 1000, fee: 0.001, actions });
  assert.ok(all.trades.length > 5);
  near(all.trades.reduce((s, t) => s + t.pnl, 0), all.equity.at(-1) - 1000, 1e-9);
  near(all.trades.reduce((s, t) => s + t.fees, 0), all.fees);
});

test('与回测引擎一致：满仓进出加止损止盈', () => {
  const bars = walk(250, 11);
  const target = bars.map((_, i) => (Math.floor(i / 17) % 2 ? 1 : 0));
  const actions = [];
  target.forEach((w, i) => { if (i + 1 < bars.length && w !== (target[i - 1] ?? 0)) actions.push(w ? { at: i + 1, type: 'buy', size: 1, stop: 0.06, target: 0.09 } : { at: i + 1, type: 'close' }); });
  const a = play({ bars, capital: 1e5, fee: 0.0007, actions });
  const b = run({ bars, target, capital: 1e5, fee: 0.0007, stop: 0.06, takeProfit: 0.09, exec: 'nextOpen', closeOut: true });
  near(a.equity.at(-1), b.equity.at(-1), 1e-9);
  a.equity.forEach((v, i) => near(v, b.equity[i], 1e-9));
  assert.equal(a.trades.length, b.trades.length);
});

test('买入持有', () => {
  const bars = [B(100, 110, 100, 110), B(110, 121, 110, 121)];
  assert.deepEqual(buyHold(bars, 1000).map(Math.round), [1100, 1210]);
  near(buyHold(bars, 1000, 0.01).at(-1), (1000 / 101) * 121 * 0.99);
  near(buyHold(bars, 1000, 0.01, false).at(-1), (1000 / 101) * 121);
});

test('随机对照：可复现，均值与穷举一致', () => {
  const bars = walk(12, 3);
  const trades = [{ side: 'long', size: 1 }];
  const price = [...bars.map(b => b.o), bars.at(-1).c];
  const every = [];
  for (let i = 0; i < price.length; i++) for (let j = i + 1; j < price.length; j++) every.push(price[j] / price[i] - 1);
  const exact = every.reduce((s, x) => s + x, 0) / every.length;
  const got = randomTraders({ bars, trades, n: 40000, seed: 'x' });
  near(got.reduce((s, x) => s + x, 0) / got.length, exact, 6e-4);
  assert.deepEqual(randomTraders({ bars, trades, n: 20, seed: 5 }), randomTraders({ bars, trades, n: 20, seed: 5 }));
  assert.notDeepEqual(randomTraders({ bars, trades, n: 20, seed: 5 }), randomTraders({ bars, trades, n: 20, seed: 6 }));
  const flat = Array.from({ length: 10 }, () => B(100, 100, 100, 100));
  randomTraders({ bars: flat, trades: [...trades, { side: 'short', size: 0.5 }], n: 30 }).forEach(x => near(x, 0));
  randomTraders({ bars: flat, trades, fee: 0.01, n: 5 }).forEach(x => near(x, -0.02));
  assert.equal(randomTraders({ bars: flat, trades: Array(9).fill(trades[0]), n: 3 }).length, 3); // 次数多于能排下的时点
  assert.deepEqual(randomTraders({ bars, trades: [] }), []);
  assert.equal(rankOf(2, [1, 2, 3, 4]), 0.375);
  assert.ok(Number.isNaN(rankOf(1, [])));
});

test('结算与复盘', () => {
  // 先涨后跌：赚的 2 天就走，亏的拿 8 天且没有止损
  const c = [100, 102, 104, 103, 100, 97, 94, 91, 88, 85, 84, 84];
  const play0 = c.map((x, i) => B(i ? c[i - 1] : 100, Math.max(x, i ? c[i - 1] : 100), Math.min(x, i ? c[i - 1] : 100), x));
  const lead = Array.from({ length: 30 }, () => B(100, 100, 100, 100));
  const actions = [{ at: 0, type: 'buy', size: 1 }, { at: 2, type: 'close' }, { at: 3, type: 'buy', size: 1 }, { at: 11, type: 'close' }];
  const r = score({ bars: play0, actions, capital: 1000, fee: 0, seed: 1 });
  assert.equal(r.trades.length, 2);
  near(r.ret, 1.02 * (84 / 104) - 1);
  near(r.holdRet, -0.16);
  assert.equal(r.winRate, 0.5);
  near(r.payoff, 20 / (1020 * (20 / 104)));
  near(r.exposure, 10 / 12);
  assert.ok(r.percentile >= 0 && r.percentile <= 1 && r.random.length === 500);
  const v = review(r, { bars: [...lead, ...play0], k0: 30, capital: 1000 });
  assert.deepEqual(v.points.map(p => p.key).slice(0, 2), ['stop', 'hold']);
  assert.match(v.text, /前者是后者的 4\.0 倍/);
  assert.match(v.text, /最大一笔亏了 19\.2%/);
  assert.match(v.tip, /最多亏多少/);
  const none = review(score({ bars: play0, actions: [], capital: 1000, fee: 0 }), { bars: play0, k0: 0, capital: 1000 });
  assert.match(none.text, /没有交易/);
});

test('抽题、换算、进步曲线', () => {
  const long = walk(400), short = walk(150);
  const barsOf = s => (s === 'L' ? long : short);
  for (let i = 0; i < 30; i++) {
    const p = pickRound(['S', 'L'], barsOf, 120, rng(i));
    assert.equal(p.symbol, 'L');
    assert.ok(p.start >= WARMUP && p.start + 120 <= 400);
  }
  assert.equal(pickRound(['S'], barsOf, 120), null);
  const cut = cutRound(long, 300, 60);
  assert.deepEqual([cut.k0, cut.bars.length, cut.real.at(-1)], [250, 310, long[359]]);
  near(cut.bars[249].c, 100);
  near(cut.bars[300].c / cut.bars[260].o, long[350].c / long[310].o);
  assert.ok(cut.bars.every((b, i) => i === 0 || b.t - cut.bars[i - 1].t === DAY));
  const p = progress([{ at: 2, ret: 0.1, hold: 0.2, percentile: 0.4, winRate: null }, { at: 1, ret: 0.3, hold: 0.1, percentile: 0.8, winRate: 0.5 }]);
  assert.deepEqual([p.n, p.beat, p.winRate, p.rows[0].at], [2, 0.5, 0.5, 1]);
  near(p.excess, 0.05);
  near(p.smooth[1], 0.6);
});
