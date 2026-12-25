import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../js/lib/backtest.js';
import * as I from '../js/lib/indicators.js';
import { rng, randn } from '../js/lib/stats.js';

const DAY = 86400000;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const same = (a, b, label, tol) => assert.ok(near(a, b, tol), `${label}: ${a} ≠ ${b}`);

function market(n, seed, vol = 0.02) {
  const r = rng(seed);
  let c = 50;
  return Array.from({ length: n }, (_, i) => {
    const o = c * Math.exp(randn(r) * vol * (r() < 0.05 ? 3 : 0.3));
    c = o * Math.exp(randn(r) * vol);
    return { t: Date.UTC(2021, 0, 1) + i * DAY, o, h: Math.max(o, c) * (1 + vol * r() / 2), l: Math.min(o, c) * (1 - vol * r() / 2), c, v: 1000 * r() };
  });
}
const bar = (i, o, h, l, c) => ({ t: Date.UTC(2024, 0, 1 + i), o, h, l, c, v: 1 });
const fixed = target => ({ target });

/** 账目恒等式：每根现金 + 市值 = 净值；Σ盈亏 = 净值变化；成本可由成交还原。 */
function audit(bars, r, capital, label) {
  const scale = capital * 1e-9;
  r.equity.forEach((e, i) => assert.ok(Math.abs(r.cash[i] + r.qty[i] * bars[i].c - e) <= scale, `${label} 第 ${i} 根`));
  const pnl = r.trades.reduce((s, t) => s + t.pnl, 0);
  assert.ok(Math.abs(pnl - (r.equity.at(-1) - capital)) <= scale * 10, `${label} Σ盈亏 ${pnl} ≠ ${r.equity.at(-1) - capital}`);
  for (const t of r.trades) {
    const s = t.side === 'long' ? 1 : -1;
    assert.ok(Math.abs(s * t.qty * (t.exitPrice - t.entryPrice) - t.cost - t.pnl) <= scale, `${label} 单笔盈亏`);
    assert.ok(t.qty > 0 && t.mae <= 0 && t.mfe >= 0 && t.exitT >= t.entryT && t.bars >= 0, `${label} 交易字段`);
    same(t.ret, t.pnl / (t.entryPrice * t.qty), `${label} ret`);
    assert.ok(s * (t.exitPrice / t.entryPrice - 1) >= t.mae - 1e-12 && s * (t.exitPrice / t.entryPrice - 1) <= t.mfe + 1e-12, `${label} 出场价应在 mae、mfe 之间`);
  }
  same(r.trades.reduce((s, t) => s + t.cost, 0), r.metrics.fees, `${label} 手续费`);
  assert.equal(r.trades.filter(t => t.open).length, r.qty.at(-1) ? 1 : 0, label);
}

test('手算小例：信号次根开盘成交，买卖都计手续费和滑点', () => {
  const bars = [bar(0, 10, 10, 10, 10), bar(1, 10, 12, 9, 11), bar(2, 11, 13, 10, 12), bar(3, 12, 12, 11, 11), bar(4, 11, 11, 10, 10)];
  const r = B.run({ bars, ...fixed([1, 1, 0, 0, 0]), capital: 1000, fee: 0.01, slip: 0.1 });
  // 第 2 根开盘 10 买入，成交 11，含费单价 11.11；第 4 根开盘 12 卖出，成交 10.8
  const qty = 1000 / 11.11, cash = qty * 10.8 * 0.99;
  [1000, qty * 11, qty * 12, cash, cash].forEach((v, i) => same(r.equity[i], v, `净值[${i}]`));
  assert.equal(r.trades.length, 1);
  const t = r.trades[0];
  same(t.entryPrice, 11, '买价'); same(t.exitPrice, 10.8, '卖价'); same(t.pnl, cash - 1000, '盈亏');
  same(t.cost, qty * 0.11 + qty * 0.108, '费用'); same(t.mae, 9 / 11 - 1, 'mae'); same(t.mfe, 13 / 11 - 1, 'mfe');
  assert.deepEqual([t.side, t.entryT, t.exitT, t.bars, t.open, t.reason], ['long', bars[1].t, bars[3].t, 2, false, '信号平仓']);
  same(r.metrics.totalCost, t.cost + qty * 1 + qty * 1.2, '总成本含滑点');
  assert.deepEqual(r.bench, [1000, 1100, 1200, 1100, 1000]);
  same(r.exposure, 2 / 5, '持仓占比');
  assert.deepEqual([r.metrics.trades, r.metrics.winRate, r.metrics.maxConsecLosses], [1, 0, 1]);
});

test('exec=close 在当根收盘成交；期末未平仓按收盘价计浮盈', () => {
  const bars = [bar(0, 10, 10, 10, 10), bar(1, 10, 12, 9, 12), bar(2, 12, 15, 12, 15)];
  const r = B.run({ bars, ...fixed([1, 1, 1]), capital: 100, exec: 'close' });
  assert.deepEqual(r.equity, [100, 120, 150]);
  const t = r.trades[0];
  assert.deepEqual([t.open, t.pnl, t.exitPrice, t.reason, r.metrics.trades, r.metrics.openTrades], [true, 50, 15, '持仓中', 0, 1]);
  assert.deepEqual(B.run({ bars, ...fixed([1, 1, 1]), capital: 100 }).equity, [100, 120, 150]);
  const closed = B.run({ bars, ...fixed([1, 1, 1]), capital: 100, fee: 0.01, closeOut: true });
  assert.equal(closed.trades[0].open, false);
  same(closed.equity[2], closed.cash[2], '期末平仓后全是现金');
});

test('做空与反手：默认不做空，short=true 时负仓位生效', () => {
  const bars = [bar(0, 10, 10, 10, 10), bar(1, 10, 10, 8, 8), bar(2, 8, 8, 8, 8), bar(3, 8, 10, 8, 10)];
  assert.deepEqual(B.run({ bars, ...fixed([-1, -1, 1, 1]), capital: 100 }).trades.map(t => t.side), ['long']);
  const r = B.run({ bars, ...fixed([-1, 1, 1, 1]), capital: 100, short: true });
  // 10 元做空 10 股，8 元反手：赚 20，再用 120 元买 15 股，涨到 10 元
  [100, 120, 120, 150].forEach((v, i) => same(r.equity[i], v, `净值[${i}]`));
  assert.deepEqual(r.trades.map(t => [t.side, +t.pnl.toFixed(9), t.reason]), [['short', 20, '反手'], ['long', 30, '持仓中']]);
  same(r.trades[0].mfe, 0.2, '空头 mfe');
});

test('止损止盈：盘中触发、同根都碰到按止损、跳空按开盘价', () => {
  const start = [bar(0, 100, 100, 100, 100), bar(1, 100, 101, 99, 100)];
  const once = (next, opt, target = [1, 1, 1, 1]) => {
    const r = B.run({ bars: [...start, next, bar(3, 100, 100, 100, 100)], ...fixed(target), capital: 100, short: true, ...opt });
    return [r.trades[0].exitPrice, r.trades[0].reason, r.trades.length];
  };
  const both = { stop: 0.05, takeProfit: 0.1 };
  assert.deepEqual(once(bar(2, 100, 104, 94, 100), both), [95, '止损', 1]);
  assert.deepEqual(once(bar(2, 100, 112, 99, 105), both).map(v => (typeof v === 'number' ? +v.toFixed(9) : v)), [110, '止盈', 1]);
  assert.deepEqual(once(bar(2, 100, 120, 90, 100), both), [95, '止损', 1], '两边都碰到');
  assert.deepEqual(once(bar(2, 90, 96, 88, 95), both), [90, '止损', 1], '向下跳空');
  assert.deepEqual(once(bar(2, 115, 118, 80, 95), both), [115, '止盈', 1], '开盘已越过止盈价');
  assert.deepEqual(once(bar(2, 100, 106, 99, 100), both, [-1, -1, -1, -1]), [105, '止损', 1], '空头止损');
  assert.deepEqual(once(bar(2, 112, 113, 80, 90), both, [-1, -1, -1, -1]), [112, '止损', 1], '空头跳空');
  assert.deepEqual(once(bar(2, 100, 101, 88, 95), both, [-1, -1, -1, -1]), [90, '止盈', 1], '空头止盈');
  same(once(bar(2, 100, 109, 95, 100), { trail: 0.1 }, [-1, -1, -1, -1])[0], 99 * 1.1, '空头移动止损用截至上一根的最低价 99');
  // 移动止损只看截至上一根的最高价 101，当根的新高 130 不提前抬高止损线
  same(once(bar(2, 100, 130, 91, 100), { trail: 0.1 })[0], 100 * 0 + 100, '未触发则持有到期末');
  same(once(bar(2, 100, 130, 90, 100), { trail: 0.1 })[0], 101 * 0.9, '移动止损价');
  assert.equal(once(bar(2, 100, 130, 90, 100), { trail: 0.1 })[1], '移动止损');
});

test('止损后不会立刻重新进场，等信号归零或反向', () => {
  const bars = [100, 100, 90, 95, 96, 97, 98].map((c, i) => bar(i, c, c, c, c));
  const entries = target => B.run({ bars, ...fixed(target), stop: 0.05 }).trades.map(t => t.entryIndex);
  assert.deepEqual(entries([1, 1, 1, 1, 1, 1, 1]), [1]);
  assert.deepEqual(entries([1, 1, 1, 0, 1, 1, 1]), [1, 5]);
});

test('仓位比例、分批与整手', () => {
  const bars = [10, 10, 20, 20, 20].map((c, i) => bar(i, c, c, c, c));
  assert.deepEqual(B.run({ bars, ...fixed([1, 1, 1, 1, 1]), capital: 100, size: 0.5 }).equity, [100, 100, 150, 150, 150]);
  const r = B.run({ bars, ...fixed([1, 1, 0.5, 0.5, 0.5]), capital: 100 });
  assert.deepEqual([r.equity.at(-1), r.trades.map(t => [t.qty, t.pnl, t.reason])], [200, [[5, 50, '减仓'], [5, 50, '持仓中']]]);
  const lots = B.run({ bars, ...fixed([-1, -1, -1, 1, 1]), capital: 3090, lot: 100, short: true, fee: 0.0001 });
  assert.ok(lots.qty.every(q => q % 100 === 0) && lots.qty[1] === -300);
});

test('账目恒等式：随机目标 × 随机参数 × 全部内置策略', () => {
  const capital = 50000;
  for (let seed = 1; seed <= 60; seed++) {
    const bars = market(300, seed), r = rng(1000 + seed), pick = (...a) => a[Math.floor(r() * a.length)];
    const options = {
      capital, fee: r() * 0.003, slip: r() * 0.003, exec: pick('nextOpen', 'close'), short: r() < 0.5, size: pick(0.3, 1, 1, 1.5),
      stop: pick(0, 0.03, 0.1), takeProfit: pick(0, 0.05, 0.2), trail: pick(0, 0.04, 0.1), lot: pick(0, 0, 10), closeOut: r() < 0.3,
    };
    let w = 0;
    const target = bars.map(() => (r() < 0.15 ? (w = pick(-1, -0.5, 0, 0.3, 0.7, 1)) : w));
    audit(bars, B.run({ bars, target, ...options }), capital, `随机 ${seed}`);
    const s = B.STRATEGIES[seed % B.STRATEGIES.length];
    audit(bars, B.run({ bars, strategy: s.key, ...options }), capital, s.key);
  }
});

test('满仓做多不透支，净值归零后停止交易', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const bars = market(200, seed), r = B.run({ bars, strategy: 'smaCross', params: { fast: 3, slow: 8 }, fee: 0.002, slip: 0.002 });
    assert.ok(r.cash.every(c => c >= -1e-6), `seed ${seed}`);
  }
  const squeeze = [10, 10, 10, 25, 12, 10].map((c, i) => bar(i, c, c, c, c));
  const r = B.run({ bars: squeeze, ...fixed([-1, -1, -1, 1, -1, 1]), capital: 100, short: true });
  assert.equal(r.trades.length, 1);
  assert.equal(r.trades[0].reason, '爆仓');
  assert.ok(r.equity.slice(3).every(v => v === -50));
});

test('不使用未来数据：改动之后的 K 线，之前的净值和仓位不变', () => {
  const cut = 260;
  for (const s of B.STRATEGIES) for (const exec of ['nextOpen', 'close']) {
    const a = market(400, 21), b = [...a.slice(0, cut), ...market(400, 99).slice(cut).map((x, i) => ({ ...x, t: a[cut + i].t }))];
    const go = bars => B.run({ bars, strategy: s, exec, short: true, fee: 0.001, stop: 0.08, trail: 0.12 });
    const x = go(a), y = go(b);
    assert.deepEqual(y.equity.slice(0, cut), x.equity.slice(0, cut), `${s.key} ${exec}`);
    assert.deepEqual(y.qty.slice(0, cut), x.qty.slice(0, cut), `${s.key} ${exec}`);
  }
  // nextOpen 下，某根的收盘和信号都不影响当根仓位
  const a = market(50, 3), t1 = a.map((_, i) => +(i >= 20)), t2 = a.map((_, i) => +(i >= 21));
  assert.equal(B.run({ bars: a, target: t1 }).qty[20], 0);
  assert.ok(B.run({ bars: a, target: t1 }).qty[21] > 0 && B.run({ bars: a, target: t2 }).qty[21] === 0);
});

test('信号只依赖过去：逐个截断点重算，末根信号都不变', () => {
  // 只比一个截断点抓不到“偷看下一根”，所以逐点截断
  const list = market(260, 33), rules = ['cross(ma(5), ma(20))', 'close > highest(20)[1] and rsi(14) < 80', 'count(close > open, 5) >= 3', 'supertrend(10, 3)', 'macd_hist'].map(B.compile);
  const signals = [...B.STRATEGIES.map(s => [s.key, b => s.signal(b)]), ...rules.map(f => [f.expr, f])];
  for (const [name, signal] of signals) {
    const full = signal(list);
    for (let k = 60; k < 260; k++) assert.ok(Object.is(signal(list.slice(0, k))[k - 1], full[k - 1]), `${name} 第 ${k - 1} 根`);
  }
});

test('内置策略：结构完整，信号等长且在 -1 到 1 之间，都会产生交易', () => {
  assert.ok(B.STRATEGIES.length >= 12);
  assert.equal(new Set(B.STRATEGIES.map(s => s.key)).size, B.STRATEGIES.length);
  const bars = market(900, 5);
  for (const s of B.STRATEGIES) {
    assert.ok(/[\u4e00-\u9fff]/.test(s.name) && s.desc.endsWith('。'), s.key);
    for (const p of s.params) assert.ok(p.label && p.def >= p.min && p.def <= p.max && p.step > 0, `${s.key}.${p.key}`);
    const sig = s.signal(bars, B.defaultParams(s));
    assert.ok(sig.length === 900 && sig.every(v => v >= -1 && v <= 1) && sig.some(v => v !== 0), s.key);
    assert.deepEqual(s.signal([], B.defaultParams(s)), [], s.key);
    assert.equal(s.signal(bars.slice(0, 3), B.defaultParams(s)).length, 3, s.key);
  }
});

test('定投只买不卖，每期金额相等；网格低买高卖', () => {
  const bars = market(300, 8);
  const r = B.run({ bars, strategy: 'dca', params: { every: 10, times: 20 }, exec: 'close', capital: 20000 });
  const buys = r.qty.map((q, i) => (q - (r.qty[i - 1] ?? 0)) * bars[i].c).filter(v => Math.abs(v) > 1e-6);
  assert.equal(buys.length, 20);
  buys.forEach(v => same(v, 1000, '每期金额', 1e-9));
  const wave = Array.from({ length: 120 }, (_, i) => { const c = 100 * (1 + 0.2 * Math.sin(i / 6)); return bar(i, c, c, c, c); });
  const g = B.run({ bars: wave, strategy: 'grid', exec: 'close' }), fills = [];
  g.qty.forEach((q, i) => { const d = q - (g.qty[i - 1] ?? 0); if (Math.abs(d) > 1e-6) fills.push([Math.sign(d), wave[i].c]); });
  assert.ok(fills.length > 20 && fills.every(([side, price], i) => !i || side === Math.sign(fills[i - 1][1] - price)), '跌了才买、涨了才卖');
  assert.ok(g.metrics.total > g.metrics.benchTotal);
});

test('逐笔统计', () => {
  const s = B.tradeStats([10, 20, -5, -5, -10, 30, 0].map(pnl => ({ pnl, ret: pnl / 100, bars: 2 })).concat({ pnl: 99, open: true }));
  assert.deepEqual([s.trades, s.openTrades, s.profitFactor, s.avgWin, s.payoff, s.maxConsecWins, s.maxConsecLosses], [7, 1, 3, 20, 3, 2, 3]);
  same(s.winRate, 3 / 7, '胜率'); same(s.avgLoss, -20 / 3, '平均亏损'); same(s.expectancy, 40 / 7, '期望');
});

test('空数据和未知策略不抛错', () => {
  for (const r of [B.run(), B.run({ bars: [] }), B.run({ bars: market(5, 1), strategy: '不存在' })]) assert.ok(r.trades.length === 0 && r.metrics.trades === 0);
  assert.equal(B.run({ bars: market(1, 1), strategy: 'buyHold' }).equity.length, 1);
});

// ───────────────────────── 表达式 ─────────────────────────

const bars = market(260, 31), c = bars.map(b => b.c), x = expr => B.compile(expr)(bars);
const equalSeries = (a, b, label) => { assert.equal(a.length, b.length, label); a.forEach((v, i) => assert.ok(Object.is(v, b[i]) || (Number.isNaN(v) && Number.isNaN(b[i])) || near(v, b[i], 1e-12), `${label}[${i}] ${v} ${b[i]}`)); };

test('表达式：运算优先级、下标和函数都对应到指标库', () => {
  const at = 200;
  assert.equal(x('1 + 2 * 3 - 4 / 2')[0], 5);
  assert.equal(x('-(2 + 3) * 2')[0], -10);
  assert.equal(x('.5 + 1e2 + 5%')[0], 100.55);
  equalSeries(x('(high + low) / 2'), bars.map(b => (b.h + b.l) / 2), '中价');
  equalSeries(x('close[1]'), c.map((_, i) => (i ? c[i - 1] : NaN)), 'close[1]');
  equalSeries(x('ref(ma(close, 5), 2)'), x('ma(5)[2]'), 'ref');
  const m = I.macd(c), b = I.boll(c, 20, 2), q = I.kdj(bars);
  const pairs = {
    'ma(close,20)': I.sma(c, 20), 'sma(20)': I.sma(c, 20), 'ema(12)': I.ema(c, 12), 'wma(close,10)': I.wma(c, 10), 'rsi(14)': I.rsi(c, 14), 'rsi': I.rsi(c, 14),
    'atr(14)': I.atr(bars, 14), 'macd_dif': m.dif, 'macd_dea(12,26,9)': m.dea, 'macd_hist()': m.hist, 'boll_up(20,2)': b.up, 'boll_mid': b.mid, 'boll_low(close,20,2)': b.low,
    'k': q.k, 'd(9,3,3)': q.d, 'j': q.j, 'highest(20)': I.highest(bars.map(b => b.h), 20), 'lowest(close,20)': I.lowest(c, 20), 'std(20)': I.stdev(c, 20), 'roc(20)': I.roc(c, 20),
    'abs(close - open)': bars.map(b => Math.abs(b.c - b.o)), 'max(open, close, ma(5))': I.sma(c, 5).map((v, i) => Math.max(bars[i].o, c[i], v)), 'min(open, 50)': bars.map(b => Math.min(b.o, 50)),
    'sum(vol, 3)': I.rollSum(bars.map(b => b.v), 3), 'adx(14)': I.adx(bars, 14).adx, 'cci(14)': I.cci(bars, 14), 'wr(14)': I.wr(bars, 14),
    'supertrend(10,3)': I.supertrend(bars, 10, 3).line, 'obv': I.obv(bars), 'vwap': I.vwap(bars), 'vwap(20)': I.vwap(bars, 20),
  };
  for (const [expr, ref] of Object.entries(pairs)) equalSeries(x(expr), ref, expr);
  assert.equal(x('count(close > open, 5)')[at], bars.slice(at - 4, at + 1).filter(b => b.c > b.o).length);
  const up = I.cross(I.sma(c, 5), I.sma(c, 20));
  assert.deepEqual(x('cross(ma(5), ma(20))'), up.map(v => v === 1));
  assert.deepEqual(x('crossdown(ma(5), ma(20))'), up.map(v => v === -1));
});

test('表达式：逻辑、连写比较、大小写和全角符号', () => {
  const r = I.rsi(c, 14), base = x('close > ma(close, 20) and not (rsi(14) >= 70 or close < open)');
  assert.deepEqual(base, bars.map((b, i) => b.c > I.sma(c, 20)[i] && !(r[i] >= 70 || b.c < b.o)));
  assert.deepEqual(x('CLOSE＞MA（C，２０） && !(RSI(14) ≥ 70 || c < o)'), base);
  assert.deepEqual(x('30 < rsi(14) < 70'), r.map(v => v > 30 && v < 70));
  assert.deepEqual(x('1 < 2 or close > open and 1 > 2'), bars.map(() => true));
  assert.equal(B.compile('close').type, 'num');
  assert.equal(B.compile('close > 1').type, 'bool');
});

test('表达式：数据不足时判断不成立，取反也不成立', () => {
  assert.equal(x('close > ma(50)').slice(0, 49).some(Boolean), false);
  assert.equal(x('not (close > ma(50))').slice(0, 49).some(Boolean), false);
  assert.equal(x('not (close > ma(50) and close > 0)').slice(0, 49).some(Boolean), false);
  assert.equal(x('not (close > ma(50) or close < 0)').slice(0, 49).some(Boolean), false);
  assert.equal(x('close > ma(50) or close > 0').slice(0, 49).every(Boolean), true, '一边已成立则成立');
  assert.equal(x('not (close > ma(50) and close < 0)').slice(0, 49).every(Boolean), true, '一边已不成立则不成立');
  assert.deepEqual(B.compile('close > ma(5)')([]), []);
});

test('表达式：写错时给出中文说明和位置', () => {
  const cases = [
    ['', 0, '空的'], ['close >', 7, '没写完'], ['clsoe > 5', 0, '是不是想写 close'], ['ma(close, 5', 11, '右括号'], ['ma(close, vol)', 10, '固定的数字'],
    ['close[-1]', 6, '未来'], ['ref(close, -2)', 11, '未来'], ['close[1.5]', 6, '整数'], ['close and open', 0, '条件'], ['close > 5)', 9, '多出了'], ['5 6', 2, '多出了'],
    ['ma(close, 5, 6)', 13, '最多 2 个参数'], ['ma', 0, '缺少参数 n'], ['ma(close, 0)', 10, '1 到 5000'], ['close(1)', 5, '不是函数'], ['20a > 1', 0, '写法不对'],
    ['close > open + ', 15, '没写完'], ['not close', 4, '条件'], ['sum(close > open, 5)', 4, 'count'], ['close # 1', 6, '不认识符号'], ['(close > open) + 1', 0, '数值'], ['constructor', 0, '不认识'],
  ];
  for (const [expr, pos, words] of cases) {
    assert.throws(() => B.compile(expr), e => {
      assert.ok(e instanceof Error && e.message.includes(words) && e.message.startsWith(`第 ${e.pos + 1} 个字符`), `${expr} → ${e.message}`);
      assert.equal(e.pos, pos, `${expr} → ${e.message}`);
      return true;
    });
  }
  assert.throws(() => B.compile('('.repeat(5000)), /太长/);
});

test('表达式帮助覆盖全部函数，示例都能编译', () => {
  assert.ok(B.DSL_DOC.every(d => d.name && d.sig && /[\u4e00-\u9fff]/.test(d.desc)));
  const names = new Set(B.DSL_DOC.map(d => d.name));
  for (const f of 'ma sma ema wma rsi atr macd_dif macd_dea macd_hist boll_up boll_mid boll_low k d j highest lowest std roc ref abs max min cross crossdown count sum adx cci wr supertrend obv vwap'.split(' ')) assert.ok(names.has(f), f);
  for (const d of B.DSL_DOC.slice(0, 10)) B.compile(d.sig);
});

test('进出场规则转成目标仓位', () => {
  const t = (rules, n = 6) => B.ruleTarget(rules, bars.slice(0, n));
  const at = (...on) => Array.from({ length: 6 }, (_, i) => on.includes(i));
  assert.deepEqual(t({ entry: at(1, 4), exit: at(3) }), [0, 1, 1, 0, 1, 1]);
  assert.deepEqual(t({ entry: at(1), exit: at(1, 3) }), [0, 0, 0, 0, 0, 0], '同根进出场都成立时不进场');
  assert.deepEqual(t({ entry: at(1), shortEntry: at(3), shortExit: at(5) }), [0, 1, 1, -1, -1, 0], '反手');
  const s = B.ruleTarget({ entry: 'cross(ma(5), ma(20))', exit: 'crossdown(ma(5), ma(20))', shortEntry: ' ' }, bars);
  assert.ok(s.some(v => v === 1) && s.every(v => v === 0 || v === 1));
  assert.throws(() => t({ entry: 'close' }), /买入条件要写成判断/);
});

// ───────────────────────── 寻优与前推 ─────────────────────────

test('参数寻优：剔除无效组合、按指标排序、报告进度、可取消', async () => {
  const list = market(500, 12), grid = { fast: [5, 10, 40], slow: { min: 20, max: 40, step: 10 } }, seen = [];
  const r = await B.optimize({ bars: list, strategy: 'smaCross', grid, metric: 'sharpe', fee: 0.001, onProgress: (a, b) => seen.push([a, b]) });
  assert.equal(r.length, 6);
  assert.ok(r.every((e, i) => e.params.fast < e.params.slow && (!i || e.metrics.sharpe <= r[i - 1].metrics.sharpe)));
  assert.deepEqual(seen.at(-1), [6, 6]);
  assert.deepEqual(r[0].metrics, B.run({ bars: list, strategy: 'smaCross', params: r[0].params, fee: 0.001 }).metrics);
  const low = await B.optimize({ bars: list, strategy: 'smaCross', grid, metric: 'vol' });
  assert.ok(low[0].metrics.vol <= low.at(-1).metrics.vol, '波动率越低越靠前');
  const dd = await B.optimize({ bars: list, strategy: 'smaCross', grid, metric: 'maxDD' });
  assert.ok(dd[0].metrics.maxDD >= dd.at(-1).metrics.maxDD, '回撤越浅越靠前');

  const ctl = new AbortController();
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const big = { fast: { min: 2, max: 30, step: 1 }, slow: { min: 31, max: 120, step: 1 } };
  await assert.rejects(B.optimize({ bars: list, strategy: 'smaCross', grid: big, signal: ctl.signal, onProgress: n => { if (n === 300) ctl.abort(); } }), e => e.name === 'AbortError');
  clearInterval(timer);
  assert.ok(ticks > 1, '计算途中应让出事件循环');
  assert.deepEqual(await B.optimize({ bars: list, strategy: '不存在', grid }), []);
});

test('滚动前推：各段只用之前的数据选参，样本外净值首尾相接', async () => {
  const list = market(620, 14), opt = { strategy: 'smaCross', grid: { fast: [5, 10], slow: [20, 40] }, metric: 'total', trainBars: 200, testBars: 100, fee: 0.001, capital: 10000 };
  const seen = [], w = await B.walkForward({ bars: list, ...opt, onProgress: (a, b) => seen.push([a, b]) });
  assert.equal(w.segments.length, 5);
  assert.deepEqual(seen.at(-1), [20, 20]);
  assert.deepEqual([w.equity.length, w.times.length, w.bench.length], [421, 421, 421]);
  assert.deepEqual(w.times, list.slice(199).map(b => b.t));
  same(w.segments.reduce((s, g) => s * (1 + g.testReturn), 10000), w.equity.at(-1), '分段收益连乘');
  same(w.trades.reduce((s, t) => s + t.pnl, 10000), w.equity.at(-1), '逐笔盈亏');
  assert.ok(w.trades.every(t => !t.open));
  w.segments.forEach((g, i) => {
    assert.deepEqual([g.trainFrom, g.trainTo, g.testFrom, g.testTo], [i * 100, i * 100 + 199, i * 100 + 200, Math.min(i * 100 + 299, 619)].map(k => list[k].t));
  });
  // 首段的选参结果应等于只在训练段上寻优
  const signals = p => B.findStrategy('smaCross').signal(list, p).slice(0, 200);
  const best = B.expandGrid(opt.grid, B.findStrategy('smaCross')).map(params => [params, B.run({ bars: list.slice(0, 200), target: signals(params), fee: 0.001 }).metrics.total]).sort((a, b) => b[1] - a[1])[0];
  assert.deepEqual(w.segments[0].params, best[0]);
  same(w.segments[0].trainMetric, best[1], '训练段指标');
  // 改动第二段之后的数据，不影响第一段的结果
  const altered = [...list.slice(0, 300), ...market(620, 77).slice(300)];
  const v = await B.walkForward({ bars: altered, ...opt });
  assert.deepEqual(v.equity.slice(0, 101), w.equity.slice(0, 101));
  assert.deepEqual((await B.walkForward({ bars: list.slice(0, 50), ...opt })).segments, []);
});
