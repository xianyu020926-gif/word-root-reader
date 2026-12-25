import test from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGIES, defaultParams, DSL_DOC, compile, run, ruleTarget } from '../js/lib/backtest.js';
import {
  bestCell, defaultRange, equalPlan, groupTrades, momentumPlan, neighborMean, pickRange, rebalanceDays, segment, simulate, splitIndex, tradeReturns, volSize,
} from '../js/lib/backtest-page.js';
import {
  blockSums, deflatedSharpe, flipPrices, heldRuns, luckySharpe, overfitProbability, percentile, probSharpe, randomEntries, reshuffle, scatterRuns, spearman, sweep,
} from '../js/lib/backtest-page-stats.js';
import { EXAMPLES, EXTRA, GROUPS, checkRule, lex, numbersIn, partsOf, ruleStrategy, sampleOf, studiesOf, toRules, withNumbers } from '../js/lib/backtest-page-rules.js';
import { loadHistory } from '../js/core/history.js';
import { rng } from '../js/lib/stats.js';
import { INDICATORS } from '../js/lib/indicators.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const day = s => Date.parse(`${s}T00:00:00Z`);
const spx = (await loadHistory()).get('H.SPX').bars;
const recent = spx.slice(-1500);

test('区间：预设、自定义、越界', () => {
  const t = ['2015-06-01', '2018-01-02', '2019-12-31', '2020-01-02', '2020-12-31'].map(day);
  assert.deepEqual(pickRange(t, { range: 'all' }), [0, 4]);
  assert.deepEqual(pickRange(t, { range: '1y' }), [2, 4]); // 2019-12-31 起
  assert.deepEqual(pickRange(t, { range: 'custom', from: '2016-01-01', to: '2020-06-01' }), [1, 3]);
  assert.deepEqual(pickRange(t, { range: 'custom', from: '2030-01-01' }), [0, -1]);
  assert.deepEqual(pickRange([], {}), [0, -1]);
  assert.equal(splitIndex(100, 0.3), 70);
  assert.equal(splitIndex(100, 0), 100);
});

test('分段指标：两段净值首尾相接，全段与引擎一致', () => {
  const r = run({ bars: recent, strategy: 'smaCross', fee: 0.0005, slip: 0.0005 }), n = recent.length, o = { ppy: 252 };
  const a = segment(r, 0, 899, o), b = segment(r, 900, n - 1, o), all = segment(r, 0, n - 1, o);
  near((1 + a.total) * (1 + b.total) - 1, r.metrics.total);
  for (const k of ['cagr', 'sharpe', 'maxDD', 'trades', 'winRate', 'exposure']) near(all[k], r.metrics[k]);
  assert.equal(a.trades + b.trades, r.metrics.trades);
  near(tradeReturns(r.trades, 100000).reduce((s, x) => s * (1 + x), 1), r.equity.at(-1) / 100000);
  const g = groupTrades(r.trades, t => t.side);
  assert.equal(g.reduce((s, x) => s + x.n, 0), r.trades.length);
});

test('目标波动率仓位：预热期不开仓，波动翻倍仓位减半', () => {
  const bars = [], c = [100];
  for (let i = 1; i < 120; i++) c.push(c[i - 1] * (1 + (i % 2 ? 1 : -1) * (i < 60 ? 0.01 : 0.02)));
  c.forEach((x, i) => bars.push({ t: i * 864e5, c: x }));
  const w = volSize(bars.map(() => 1), bars, { vol: 0.08, ppy: 252, band: 0 });
  assert.equal(w[10], 0);
  near(w[59] / w[119], 2, 0.02);
  assert.deepEqual(volSize([0, 0], bars.slice(0, 2), { vol: 0.1, ppy: 252 }), [0, 0]);
});

test('参数范围和邻域', () => {
  assert.deepEqual(defaultRange({ key: 'n', def: 10, min: 2, max: 120, step: 1 }), { min: 4, max: 26, step: 2 });
  assert.deepEqual(defaultRange({ key: 'n', def: 0, min: 0, max: 30, step: 0.5 }), { min: 0, max: 8, step: 1 });
  const m = neighborMean([[1, 2, 3], [4, 9, NaN]]);
  near(m[0][0], 4); near(m[1][1], 19 / 5); assert.ok(Number.isNaN(m[1][2]));
  assert.deepEqual(bestCell([[1, NaN], [3, 2]]), { r: 1, c: 0, v: 3 });
  assert.equal(bestCell([[NaN]]), null);
});

test('临界价等于均线相交的解析解', async () => {
  const c = [10, 11, 12, 11, 13, 12, 14, 15, 14, 16], bars = c.map((x, i) => ({ t: i * 864e5, o: x, h: x, l: x, c: x, v: 1 }));
  const s = STRATEGIES.find(x => x.key === 'smaCross'), at = b => Math.max(0, s.signal(b, { fast: 2, slow: 4 }).at(-1));
  // (16+p)/2 = (15+14+16+p)/4 → p = 13
  const f = await flipPrices(bars, at);
  assert.equal(f.now, 1); assert.equal(f.up, null);
  near(f.down.price, 13, 1e-3); assert.equal(f.down.to, 0);
});

test('调仓日：周、月、季的最后一根，末根不算', () => {
  const t = ['2024-01-30', '2024-01-31', '2024-02-01', '2024-03-29', '2024-04-01', '2024-04-02'].map(day);
  assert.deepEqual(rebalanceDays(t, 'month'), [0, 1, 2, 3]);
  assert.deepEqual(rebalanceDays(t, 'quarter', 1), [1, 3]);
  assert.deepEqual(rebalanceDays(['2024-01-05', '2024-01-07', '2024-01-08', '2024-01-09'].map(day), 'week'), [0, 1]);
});

test('轮动：手算两次调仓，含成本、绝对动量和现金利息', () => {
  const times = ['2024-01-30', '2024-01-31', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-04'].map(day);
  const close = { A: [100, 110, 120, 90, 90, 99], B: [100, 105, 100, 120, 126, 126] };
  // 信号 1（1-31）A 动量 10% 居首，2-28 收盘 120 买入；信号 2（2-29）B 动量 20%，3-01 收盘 126 换仓
  const plan = momentumPlan({ times, close, symbols: ['A', 'B'], lookback: 1, top: 1, every: 'month', start: 1, ppy: 252 });
  assert.deepEqual(plan.map(p => [p.i, Object.keys(p.weights)[0]]), [[1, 'A'], [3, 'B']]);
  const free = simulate({ times, close, plan, start: 1, capital: 1000 });
  [1000, 1000, 750, 750, 750].forEach((v, i) => near(free.equity[i], v));
  const paid = simulate({ times, close, plan, start: 1, capital: 1000, cost: 0.01 });
  const w1 = 1000 / 1.01, w2 = w1 * 0.75, w3 = w2 * 0.99 / 1.01; // 买入后净值 w 满足 w = W − 1%·w；换仓时卖出额也收 1%
  near(paid.equity[1], w1); near(paid.equity[2], w2); near(paid.equity[3], w3);
  near(paid.costs, 1000 - w1 + w2 - w3);
  const fall = { A: [100, 90, 81, 80, 70, 70], B: [100, 95, 90, 80, 70, 70] };
  const safe = momentumPlan({ times, close: fall, symbols: ['A', 'B'], lookback: 1, top: 1, every: 'month', start: 1, ppy: 252 });
  assert.ok(safe.every(p => !p.picks.length && !Object.keys(p.weights).length));
  const parked = simulate({ times, close: fall, plan: safe, start: 1, capital: 1000, cashRate: 0.05, ppy: 252 });
  near(parked.equity.at(-1), 1000 * 1.05 ** (4 / 252)); near(parked.idle, 1);
  const toB = momentumPlan({ times, close: fall, symbols: ['A', 'B'], cash: 'B', lookback: 1, top: 2, absolute: true, every: 'month', start: 1, ppy: 252 });
  assert.deepEqual(toB[0].weights, { B: 1 });
});

test('等权再平衡：手算漂移与再平衡', () => {
  const times = ['2024-01-30', '2024-01-31', '2024-02-01', '2024-02-02'].map(day), close = { A: [10, 10, 20, 20], B: [10, 10, 10, 20] };
  const keep = simulate({ times, close, plan: equalPlan({ times, symbols: ['A', 'B'] }), capital: 100 });
  assert.deepEqual(keep.equity.map(v => +v.toFixed(6)), [100, 100, 150, 200]);
  const even = simulate({ times, close, plan: equalPlan({ times, symbols: ['A', 'B'], every: 'month' }), capital: 100 });
  assert.deepEqual(even.equity.map(v => +v.toFixed(6)), [100, 100, 150, 225]); // 2-01 调回各 75，B 再翻倍
});

test('夏普显著性：论文算例', () => {
  // Bailey & López de Prado (2014)：年化夏普 2.5、1250 个日收益、偏度 −3、峰度 10、100 次尝试、方差 0.5
  const sr = 2.5 / Math.sqrt(250), srStd = Math.sqrt(0.5 / 250);
  near(luckySharpe(100, srStd), 0.1132, 1e-3);
  near(deflatedSharpe({ sr, n: 1250, skew: -3, kurt: 7, trials: 100, srStd }).dsr, 0.9004, 1e-3);
  near(deflatedSharpe({ sr, n: 1250, skew: -3, kurt: 7, trials: 46, srStd }).dsr, 0.9505, 1e-3);
  near(probSharpe({ sr: 0, n: 100 }), 0.5);
  assert.equal(deflatedSharpe({ sr: 0.1, n: 100 }).lucky, 0);
});

test('过拟合概率：纯噪声接近一半，真有优势时接近 0', () => {
  const r = rng(3), noise = mu => Array.from({ length: 1000 }, () => (r() + r() + r() - 1.5) * 0.02 + mu);
  let sum = 0;
  for (let k = 0; k < 12; k++) sum += overfitProbability(Array.from({ length: 20 }, () => blockSums(noise(0)))).pbo;
  assert.ok(sum / 12 > 0.35 && sum / 12 < 0.65, String(sum / 12));
  const good = overfitProbability([blockSums(noise(0.004)), ...Array.from({ length: 19 }, () => blockSums(noise(0)))]);
  assert.ok(good.pbo < 0.02); assert.equal(good.splits, 252);
  near(spearman([1, 2, 3, 4], [10, 20, 40, 30]), 0.8);
  near(spearman([1, 2, 2, 3], [1, 2, 2, 3]), 1);
  assert.equal(percentile([1, 2, 3, 4], 3), 0.625);
});

test('重排：打乱顺序不改变期末收益，分位数有序，可取消', async () => {
  const rets = [0.1, -0.05, 0.2, -0.1, 0.03], total = rets.reduce((s, x) => s * (1 + x), 1) - 1;
  const a = await reshuffle({ rets, mode: 'shuffle', n: 200 });
  a.finals.forEach(v => near(v, total));
  assert.ok(a.dds.every(d => d <= 0 && d >= -0.145 - 1e-9)); // 两次亏损连在一起时最深：0.95 × 0.9 − 1
  near(Math.min(...a.dds), -0.145);
  const b = await reshuffle({ rets, mode: 'draw', n: 400 });
  assert.ok(new Set(b.finals.map(v => v.toFixed(6))).size > 50);
  b.x.forEach((_, i) => { for (let k = 1; k < 5; k++) assert.ok(b.lines[k][i] >= b.lines[k - 1][i]); });
  const c = new AbortController(); c.abort();
  await assert.rejects(reshuffle({ rets, n: 50, signal: c.signal }), { name: 'AbortError' });
});

test('随机入场：次数、时长、方向与策略相同', async () => {
  for (const exec of ['nextOpen', 'close']) {
    const options = { exec, fee: 0.001, short: true, ppy: 252 }, lag = exec === 'close' ? 0 : 1;
    const result = run({ ...options, bars: recent, strategy: 'bollRevert' }), runs = heldRuns(result.qty, result.target, lag);
    const again = run({ ...options, bars: recent, target: scatterRuns(runs, recent.length, lag, rng(5)) });
    near(again.metrics.exposure, result.metrics.exposure, 2e-3);
    const lens = q => heldRuns(q.qty, q.target, lag).map(x => x[0] * x.length).sort((a, b) => a - b);
    assert.deepEqual(lens(again), lens(result));
    const r = await randomEntries({ bars: recent, result, options, n: 20 });
    assert.equal(r.cagr.length, 20); assert.ok(new Set(r.cagr).size > 15);
  }
});

test('逐组回测与单独回测一致', async () => {
  const s = STRATEGIES[0], options = { fee: 0.001, ppy: 252 }, combos = [{ fast: 5, slow: 20 }, { fast: 10, slow: 50 }];
  const rows = await sweep({ bars: recent, combos, targetOf: p => s.signal(recent, p), options, split: 1000 });
  const alone = run({ ...options, bars: recent.slice(0, 1000), strategy: s, params: combos[1] });
  near(rows[1].inn.sharpe, alone.metrics.sharpe); near(rows[1].inn.total, alone.metrics.total);
  assert.equal(rows[0].blocks.reduce((k, b) => k + b[0], 0), 999);
});

test('等价公式：与内置策略逐根相同', () => {
  for (const s of STRATEGIES) {
    const params = defaultParams(s), code = toRules(s.key, params);
    if (!code) { assert.ok(['volTarget', 'dca', 'grid', 'maAtr', 'buyHold'].includes(s.key), s.key); continue; }
    assert.deepEqual(ruleTarget(code, spx), s.signal(spx, params), s.key);
  }
});

test('策略库：分组齐全，补充策略有信号，图上指标存在', () => {
  const all = [...STRATEGIES, ...EXTRA], keys = GROUPS.flatMap(g => g.keys);
  assert.deepEqual([...keys].sort(), all.map(s => s.key).sort());
  for (const s of EXTRA) assert.ok(s.signal(spx, {}).some(v => v === 1), s.key);
  for (const s of all) for (const x of Object.values(studiesOf(s.key, defaultParams(s), {})).flat()) assert.ok(INDICATORS.some(i => i.key === x.key), x.key);
  assert.deepEqual(studiesOf('formula', {}, EXAMPLES[4].code), { overlays: [{ key: 'ma', params: { n1: 200, n2: 5, n3: 0, n4: 0 } }], panes: [{ key: 'rsi', params: { n1: 2, n2: 0, n3: 0 } }] });
});

test('示例公式：都能编译，也都产生过信号', () => {
  assert.ok(EXAMPLES.length >= 10);
  for (const e of EXAMPLES) {
    const w = ruleStrategy(e.kind ?? 'rules', e.code).signal(spx);
    assert.equal(w.length, spx.length); assert.ok(w.some(v => v > 0) && w.some(v => !(v > 0)), e.name);
  }
  for (const d of DSL_DOC) { const s = sampleOf(d); if (s && s !== '[1]') assert.doesNotThrow(() => compile(s), s); }
});

test('公式分词、校验和改数字', () => {
  const text = 'cross(ma(10), ma(30)) and vol > 1.5 * ma(vol, 20)[1]';
  assert.equal(lex(text).map(t => t.text).join(''), text);
  assert.deepEqual(lex('foo + 2').map(t => t.kind), ['bad', 'space', 'op', 'space', 'num']);
  assert.equal(checkRule('close + 1', true).pos, 0); assert.equal(checkRule('close > mma(5)', true).pos, 8);
  assert.deepEqual(checkRule('close > 5', true), { type: 'bool' }); assert.deepEqual(checkRule('  '), {});
  const code = { entry: text, exit: 'crossdown(ma(10), ma(30)) or roc(20) < -5%' }, nums = numbersIn('rules', code);
  assert.deepEqual(nums.map(p => [p.def, p.spots.length]), [[10, 2], [30, 2], [1.5, 1], [20, 1], [20, 1], [5, 1]]);
  const next = withNumbers('rules', code, { [nums[0].key]: 8, [nums[2].key]: 2.5, [nums[5].key]: 3 });
  assert.equal(next.entry, 'cross(ma(8), ma(30)) and vol > 2.5 * ma(vol, 20)[1]');
  assert.equal(next.exit, 'crossdown(ma(8), ma(30)) or roc(20) < -3%');
  assert.deepEqual(partsOf('target'), ['target']);
  assert.throws(() => ruleStrategy('rules', { entry: 'close >' }), /第 \d+ 个字符/);
  assert.throws(() => ruleStrategy('rules', { entry: '' }), /买入条件/);
});
