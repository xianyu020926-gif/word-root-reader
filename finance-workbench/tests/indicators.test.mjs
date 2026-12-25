import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as I from '../js/lib/indicators.js';
import { rng, randn } from '../js/lib/stats.js';

const load = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const raw = load('ind-bars.json'), golden = load('ind-golden.json');
const bars = raw.t.map((t, i) => ({ t, o: raw.o[i], h: raw.h[i], l: raw.l[i], c: raw.c[i], v: raw.v[i] }));
const x = raw.c, DAY = 86400000;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const firstValid = v => v.findIndex(Number.isFinite);

function randomBars(n, seed = 1, step = DAY) {
  const r = rng(seed);
  let c = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = c * Math.exp(randn(r) * 0.004);
    c = o * Math.exp(randn(r) * 0.015);
    return { t: Date.UTC(2020, 0, 1) + i * step, o, h: Math.max(o, c) * (1 + 0.005 * r()), l: Math.min(o, c) * (1 - 0.005 * r()), c, v: 1e6 * r() };
  });
}

/** 指标名 → 计算结果。键与 gen_ind.py 里的一致。 */
function computeAll() {
  const boll = I.boll(x, 20, 2), macd = I.macd(x), kdj = I.kdj(bars), adx = I.adx(bars, 14), aroon = I.aroon(bars, 25);
  const kc = I.keltner(bars, 20, 2, 10), st = I.supertrend(bars, 10, 3), ce = I.chandelier(bars, 22, 3), ich = I.ichimoku(bars);
  const dma = I.dma(x), sr = I.stochRsi(x), ha = I.heikinAshi(bars), dc = I.donchian(bars, 20);
  return {
    sma20: I.sma(x, 20), wma15: I.wma(x, 15), stdev20: I.stdev(x, 20), boll_up: boll.up, boll_mid: boll.mid, boll_low: boll.low,
    highest20: I.highest(raw.h, 20), lowest20: I.lowest(raw.l, 20), roc12: I.roc(x, 12), mom10: I.mom(x, 10),
    rsi14: I.rsi(x, 14), rsi6: I.rsi(x, 6), tr: I.tr(bars), atr14: I.atr(bars, 14),
    pdi14: adx.pdi, mdi14: adx.mdi, adx14: adx.adx, adxr14: adx.adxr, cci14: I.cci(bars, 14), obv: I.obv(bars),
    sar: I.sar(bars), sar_fast: I.sar(bars, 0.05, 0.3), aroon_up: aroon.up, aroon_down: aroon.down, wr14: I.wr(bars, 14), mfi14: I.mfi(bars, 14),
    ema12: I.ema(x, 12), dema20: I.dema(x, 20), tema10: I.tema(x, 10), trix12: I.trix(x, 12), hma16: I.hma(x, 16),
    macd_dif: macd.dif, macd_dea: macd.dea, macd_hist: macd.hist, k: kdj.k, d: kdj.d, j: kdj.j,
    donchian_up: dc.up, donchian_low: dc.low, kc_up: kc.up, kc_low: kc.low, st_line: st.line, st_dir: st.dir, ce_line: ce.line, ce_dir: ce.dir,
    tenkan: ich.tenkan, kijun: ich.kijun, span_a: ich.spanA, span_b: ich.spanB, chikou: ich.chikou,
    dma: dma.dma, ama: dma.ama, bias6: I.bias(x, 6), psy12: I.psy(x, 12), stochrsi_k: sr.k, stochrsi_d: sr.d, hv20: I.hv(x, 20, 252),
    cmf20: I.cmf(bars, 20), vwap5: I.vwap(bars, 5), vwap_cum: I.vwap(bars), volratio5: I.volumeRatio(bars, 5), vr26: I.vr(bars, 26),
    ha_o: ha.map(b => b.o), ha_c: ha.map(b => b.c), ha_h: ha.map(b => b.h), ha_l: ha.map(b => b.l),
  };
}

test('与 TA-Lib、pandas 对照值一致', async t => {
  const mine = computeAll();
  assert.deepEqual(Object.keys(golden.series).sort(), Object.keys(mine).sort());
  for (const [key, ref] of Object.entries(golden.series)) {
    await t.test(key, () => {
      const v = mine[key];
      assert.equal(v.length, bars.length);
      assert.equal(firstValid(v), ref.first, '首个有效下标');
      golden.at.forEach((i, k) => {
        if (ref.v[k] === null) assert.ok(Number.isNaN(v[i]), `[${i}] 应为 NaN，得到 ${v[i]}`);
        else assert.ok(near(v[i], ref.v[k]), `[${i}] ${v[i]} ≠ ${ref.v[k]}`);
      });
    });
  }
});

test('EMA 以首值起步，根数足够后与 TA-Lib 的均值起步收敛', () => {
  assert.equal(I.ema([10, 20, 30], 1)[0], 10);
  assert.deepEqual(I.ema([10, 13, 10], 2).slice(1), [12, 12 + (10 - 12) * 2 / 3]);
  const last = { ema12: I.ema(x, 12), dema20: I.dema(x, 20), tema10: I.tema(x, 10), trix12: I.trix(x, 12) };
  for (const [k, v] of Object.entries(golden.tail)) assert.ok(near(last[k].at(-1), v, 1e-7), `${k}: ${last[k].at(-1)} ≠ ${v}`);
});

test('布林带的带宽和位置', () => {
  const b = I.boll(x, 20, 2), i = 200;
  assert.ok(near(b.width[i], (b.up[i] - b.low[i]) / b.mid[i]));
  assert.ok(near(b.pctB[i], (x[i] - b.low[i]) / (b.up[i] - b.low[i])));
});

test('价格不动、成交为零时取中性值，不出现除零', () => {
  const flat = Array.from({ length: 80 }, (_, i) => ({ t: Date.UTC(2024, 0, 1 + i), o: 0.1, h: 0.1, l: 0.1, c: 0.1, v: 0 })), c = flat.map(b => b.c);
  const last = v => v.at(-1);
  assert.equal(last(I.rsi(c, 14)), 50);
  assert.deepEqual(Object.values(I.kdj(flat)).map(last), [50, 50, 50]);
  assert.equal(last(I.wr(flat, 14)), 50);
  assert.equal(last(I.cci(flat, 14)), 0);
  assert.equal(last(I.mfi(flat, 14)), 50);
  assert.equal(last(I.cmf(flat, 20)), 0);
  assert.equal(last(I.stochRsi(c).d), 50);
  assert.equal(last(I.vr(flat, 26)), 100);
  // 0.1 累加再平均会有末位误差，常数序列必须严格等于原值
  for (const fn of [I.sma, I.ema, I.wma, I.rma, I.hma, I.dema, I.tema]) assert.equal(last(fn(c, 7)), 0.1, fn.name);
  const b = I.boll(c, 20);
  assert.deepEqual([last(b.up), last(b.low), last(b.width), last(b.pctB)], [0.1, 0.1, 0, 0.5]);
  assert.ok(near(last(I.vwap(flat)), 0.1, 1e-15) && near(last(I.vwap(flat, 5)), 0.1, 1e-15));
  assert.deepEqual([last(I.adx(flat).pdi), last(I.adx(flat).adx)], [0, 0]);
  assert.ok(Number.isNaN(last(I.volumeRatio(flat))));
  assert.deepEqual(I.patterns(flat), []);
  assert.deepEqual(I.zigzag(flat, 0.05), []);
});

test('空数组、周期超过长度、周期非法都不抛错', () => {
  const small = bars.slice(0, 3), c = [1, 2, 3];
  for (const fn of [I.sma, I.ema, I.wma, I.rma, I.dema, I.tema, I.hma, I.stdev, I.highest, I.lowest, I.change, I.roc, I.mom, I.rsi, I.trix, I.bias, I.psy, I.hv]) {
    assert.deepEqual(fn([], 5), [], fn.name);
    assert.deepEqual(fn(undefined, 5), [], fn.name);
    const long = fn(c, 50);
    assert.ok(long.length === 3 && long.every(Number.isNaN), fn.name);
    assert.equal(fn(c, NaN).length, 3, fn.name);
  }
  for (const fn of [I.tr, I.atr, I.obv, I.wr, I.cci, I.mfi, I.cmf, I.vwap, I.sar, I.volumeRatio, I.vr]) {
    assert.deepEqual(fn([]), [], fn.name);
    assert.equal(fn(small, 50).length, 3, fn.name);
  }
  assert.deepEqual([I.heikinAshi([]), I.zigzag([]), I.volumeProfile([]), I.patterns([]), I.cross([], [])], [[], [], [], [], []]);
});

test('开头带 NaN 的序列从首个有效值算起', () => {
  const y = [NaN, NaN, ...x.slice(0, 60)];
  for (const fn of [I.sma, I.ema, I.wma, I.stdev, I.highest]) {
    const a = fn(y, 10), b = fn(x.slice(0, 60), 10);
    assert.equal(firstValid(a), 11, fn.name);
    b.forEach((v, i) => assert.ok(Number.isNaN(v) ? Number.isNaN(a[i + 2]) : near(a[i + 2], v), fn.name));
  }
});

test('交叉：上穿 1、下穿 -1，支持常数', () => {
  assert.deepEqual(I.cross([1, 2, 3, 2, 1], [2, 2, 2, 2, 2]), [0, 0, 1, 0, -1]);
  assert.deepEqual(I.cross([1, 3, 1], 2), [0, 1, -1]);
  assert.deepEqual(I.cross([NaN, 3, 1], 2), [0, 0, -1]);
});

test('不使用未来数据：截断后的结果与全样本前段完全相同', () => {
  const cut = 170, part = bars.slice(0, cut), repaint = new Set(['zigzag', 'ichimoku.chikou']);
  for (const d of I.INDICATORS) {
    if (repaint.has(d.key)) continue;
    const full = d.calc(bars), half = d.calc(part);
    full.lines.forEach((line, k) => {
      if (repaint.has(`${d.key}.${line.key}`)) return;
      assert.deepEqual(half.lines[k].values, line.values.slice(0, cut), `${d.key}.${line.key}`);
    });
  }
});

test('注册表结构完整', () => {
  assert.ok(I.INDICATORS.length >= 30);
  assert.equal(new Set(I.INDICATORS.map(d => d.key)).size, I.INDICATORS.length);
  for (const d of I.INDICATORS) {
    assert.ok(/[\u4e00-\u9fff]/.test(d.name) && d.desc.endsWith('。') && ['main', 'sub'].includes(d.pane), d.key);
    for (const p of d.params) {
      assert.ok(p.label && [p.def, p.min, p.max, p.step].every(Number.isFinite) && p.def >= p.min && p.def <= p.max, `${d.key}.${p.key}`);
    }
    for (const input of [undefined, {}, { n: NaN, n1: -5, k: 1e9 }]) for (const list of [bars, bars.slice(0, 2), []]) {
      const r = d.calc(list, input);
      assert.ok(Array.isArray(r.levels) && Array.isArray(r.range) && r.lines.length, d.key);
      for (const line of r.lines) {
        assert.ok(line.key && line.name && ['line', 'hist', 'dots', 'cloud'].includes(line.style), `${d.key}.${line.key}`);
        assert.equal(line.values.length, list.length, `${d.key}.${line.key}`);
        assert.ok(line.values.every(v => typeof v === 'number'), `${d.key}.${line.key}`);
      }
    }
    assert.ok(d.calc(bars).lines.some(l => l.values.some(Number.isFinite)), `${d.key} 默认参数应有输出`);
  }
});

test('注册表的百分比类指标以百分数显示，区间类落在 0–100', () => {
  const roc = I.indicator('roc').calc(bars, { n: 12 }).lines[0].values;
  assert.ok(near(roc[50], I.roc(x, 12)[50] * 100));
  for (const d of I.INDICATORS) {
    const r = d.calc(bars);
    if (r.range.length) for (const l of r.lines) for (const v of l.values) assert.ok(Number.isNaN(v) || (v >= r.range[0] - 1e-9 && v <= r.range[1] + 1e-9), `${d.key}.${l.key} ${v}`);
  }
});

test('日内 VWAP：连续交易按北京时间 0 点重置，有停盘的按间断重置', () => {
  const typical = b => (b.h + b.l + b.c) / 3;
  const direct = (list, i, from) => { let a = 0, v = 0; for (let j = from; j <= i; j++) { a += typical(list[j]) * list[j].v; v += list[j].v; } return a / v; };
  const hour = randomBars(72, 3, 3600000), start = hour.findIndex(b => (b.t + 8 * 3600000) % DAY === 0);
  const a = I.vwap(hour);
  assert.ok(near(a[start], typical(hour[start])));
  assert.ok(near(a[start + 5], direct(hour, start + 5, start)));
  const session = randomBars(12, 4).map((b, i) => ({ ...b, t: Date.UTC(2024, 0, 2 + Math.floor(i / 4), 2 + (i % 4)) })), s = I.vwap(session);
  assert.ok(near(s[4], typical(session[4])) && near(s[7], direct(session, 7, 4)));
});

test('之字转向：高低点交替，幅度达标，拐点是区间极值', () => {
  const list = randomBars(1500, 7), pct = 0.06, z = I.zigzag(list, pct);
  assert.ok(z.length > 10);
  assert.ok(z.slice(0, -1).every(p => p.confirmed) && !z.at(-1).confirmed);
  for (let k = 1; k < z.length; k++) {
    const a = z[k - 1], b = z[k];
    assert.notEqual(a.kind, b.kind);
    assert.ok(b.i > a.i);
    if (b.confirmed) assert.ok(Math.abs(b.price / a.price - 1) >= pct - 1e-12);
    const seg = list.slice(a.i + 1, b.i + 1);
    assert.equal(b.price, b.kind === 'high' ? Math.max(...seg.map(q => q.h)) : Math.min(...seg.map(q => q.l)));
  }
});

test('成交量分布守恒，斐波那契与平均 K 线', () => {
  const list = randomBars(200, 9), vp = I.volumeProfile(list, 30), total = list.reduce((s, b) => s + b.v, 0);
  assert.equal(vp.length, 30);
  assert.ok(near(vp.reduce((s, b) => s + b.v, 0), total));
  assert.ok(near(vp.reduce((s, b) => s + b.up, 0), list.filter(b => b.c >= b.o).reduce((s, b) => s + b.v, 0)));
  assert.ok(vp.every((b, i) => b.up <= b.v * (1 + 1e-12) && (!i || near(b.lo, vp[i - 1].hi))));
  assert.deepEqual(I.volumeProfile([{ t: 0, o: 5, h: 5, l: 5, c: 5, v: 9 }]), [{ lo: 5, hi: 5, v: 9, up: 9 }]);
  assert.deepEqual(I.fib(100, 200).map(f => [f.r, +f.price.toFixed(6)]), [[0, 200], [0.236, 176.4], [0.382, 161.8], [0.5, 150], [0.618, 138.2], [0.786, 121.4], [1, 100]]);
  assert.ok(I.heikinAshi(list).every(b => b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c)));
});

/** 14 根同向小实体作铺垫，再接上形态本身，返回末根识别出的形态。 */
function shape(dir, ...tail) {
  let p = 100;
  const list = Array.from({ length: 14 }, () => { const o = p; p += dir; return [o, Math.max(o, p) + 0.2, Math.min(o, p) - 0.2, p]; });
  for (const [o, h, l, c] of tail) list.push([p + o, p + h, p + l, p + c]);
  const out = I.patterns(list.map(([o, h, l, c], i) => ({ t: i * DAY, o, h, l, c, v: 1 })));
  return out.filter(e => e.i === list.length - 1).map(e => [e.key, e.dir]);
}

test('K 线形态：形状和趋势都对才识别', () => {
  const has = (list, key, dir) => assert.ok(list.some(e => e[0] === key && e[1] === dir), `${key} 应识别，得到 ${JSON.stringify(list)}`);
  const not = (list, key) => assert.ok(!list.some(e => e[0] === key), `${key} 不应识别`);
  // [开, 高, 低, 收]，都相对铺垫段的末根收盘
  has(shape(-1, [0, 1, -1, 0.05]), 'doji', 0);
  const hammer = [0, 0.45, -1.5, 0.4], inverted = [0, 1.6, -0.05, 0.4];
  has(shape(-1, hammer), 'hammer', 1); has(shape(1, hammer), 'hangingMan', -1); not(shape(1, hammer), 'hammer');
  has(shape(-1, inverted), 'invertedHammer', 1); has(shape(1, inverted), 'shootingStar', -1);
  has(shape(-1, [-0.1, 1.6, -0.2, 1.5]), 'bullEngulf', 1); not(shape(1, [-0.1, 1.6, -0.2, 1.5]), 'bullEngulf');
  has(shape(1, [0.1, 0.2, -1.6, -1.5]), 'bearEngulf', -1);
  has(shape(-1, [0, 0.1, -2.1, -2], [-2.1, -2, -2.6, -2.4], [-2.3, -0.4, -2.4, -0.5]), 'morningStar', 1);
  has(shape(1, [0, 2.1, -0.1, 2], [2.1, 2.6, 2, 2.4], [2.3, 2.4, 0.4, 0.5]), 'eveningStar', -1);
  has(shape(-1, [0, 1.2, -0.1, 1.1], [0.8, 2.2, 0.7, 2.1], [1.8, 3.2, 1.7, 3.1]), 'threeSoldiers', 1);
  has(shape(1, [0, 0.1, -1.2, -1.1], [-0.8, -0.7, -2.2, -2.1], [-1.8, -1.7, -3.2, -3.1]), 'threeCrows', -1);
  has(shape(1, [0, 2.1, -0.1, 2], [2.2, 2.3, 0.4, 0.5]), 'darkCloud', -1);
  has(shape(-1, [0, 0.1, -2.1, -2], [-2.2, -0.4, -2.3, -0.5]), 'piercing', 1);
  has(shape(-1, [0, 0.1, -2.1, -2], [-1.5, -0.8, -1.6, -1]), 'bullHarami', 1);
  has(shape(1, [0, 2.1, -0.1, 2], [1.5, 1.6, 0.8, 1]), 'bearHarami', -1);
  assert.ok(I.patterns(bars).every(e => e.name && [1, 0, -1].includes(e.dir) && e.t === bars[e.i].t));
});

test('一万根 K 线：全部指标合计不超过 1.5 秒', () => {
  const list = randomBars(10000, 11), t0 = performance.now();
  for (const d of I.INDICATORS) d.calc(list);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `${ms.toFixed(0)}ms`);
});
