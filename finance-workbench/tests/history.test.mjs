import test from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { decodeSeries, loadHistory, openHistory } from '../js/core/history.js';

const map = await loadHistory();
const day = t => new Date(t).toISOString().slice(0, 10);
const bars = symbol => map.get(symbol).bars;
const on = (symbol, date) => {
  const bar = bars(symbol).find(b => day(b.t) === date);
  assert.ok(bar, `${symbol} 缺少 ${date}`);
  return bar;
};
const move = (symbol, date) => {
  const all = bars(symbol);
  const i = all.findIndex(b => day(b.t) === date);
  return all[i].c / all[i - 1].c - 1;
};
const near = (actual, expected, tol, msg) => assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} 实际 ${actual}，应为 ${expected} ± ${tol}`);

test('解码：增量还原成开高低收量', () => {
  const s = { t0: '2024-01-05', dt: '03', ohlc: true, scale: 2, vUnit: 100, c: [1000, -50], o: [990, 10], h: [5, 0], l: [0, 20], v: [7, 0] };
  assert.deepEqual(decodeSeries(s), [
    { t: Date.UTC(2024, 0, 5), o: 9.9, h: 10.05, l: 9.9, c: 10, v: 700 },
    { t: Date.UTC(2024, 0, 8), o: 10.1, h: 10.1, l: 9.3, c: 9.5, v: 0 },
  ]);
  const flat = decodeSeries({ t0: '2024-01-05', dt: '0', ohlc: false, scale: 3, c: [1234] });
  assert.deepEqual(flat, [{ t: Date.UTC(2024, 0, 5), o: 1.234, h: 1.234, l: 1.234, c: 1.234, v: 0 }]);
  assert.throws(() => openHistory({}), /格式/);
  assert.deepEqual(openHistory({ version: 1, calendars: {}, series: [] }).barsOf('H.NONE'), []);
});

test('清单：代码、中文名、来源、许可和区间齐全', () => {
  for (const s of ['H.SPX', 'H.SPX.C', 'H.IXIC', 'H.VIX', 'H.WTI', 'H.GOOG', 'H.AAPL', 'H.AAPL.K', 'H.MSFT', 'H.MTUM', 'H.USDCNY']) assert.ok(map.has(s), s);
  assert.equal([...map.values()].filter(h => h.inst.kind === 'stock' && !h.inst.ohlc).length, 20);
  for (const [symbol, { inst }] of map) {
    assert.equal(inst.symbol, symbol);
    assert.match(symbol, /^H\.[A-Z.]+$/);
    assert.equal(inst.type, 'history');
    assert.equal(inst.source, 'history');
    assert.equal(inst.lot, 1);
    for (const k of ['name', 'en', 'kind', 'currency', 'origin', 'license', 'desc', 'from', 'to']) assert.ok(inst[k], `${symbol} 缺少 ${k}`);
    assert.ok(Number.isInteger(inst.dp) && typeof inst.sector === 'string' && typeof inst.ohlc === 'boolean', symbol);
  }
});

test('每条序列：日期递增且是工作日，价格为正，高低价包住开收价', () => {
  for (const [symbol, { inst, bars: list }] of map) {
    assert.ok(list.length > 1000, `${symbol} 太短`);
    assert.equal(day(list[0].t), inst.from, symbol);
    assert.equal(day(list.at(-1).t), inst.to, symbol);
    let last = -Infinity;
    for (const b of list) {
      assert.ok(b.t > last && b.t % 86400000 === 0, `${symbol} 日期 ${day(b.t)}`);
      assert.ok(![0, 6].includes(new Date(b.t).getUTCDay()), `${symbol} 周末 ${day(b.t)}`);
      assert.ok(b.l > 0 && b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c) && b.v >= 0, `${symbol} ${day(b.t)}`);
      last = b.t;
    }
    if (!inst.ohlc) assert.ok(list.every(b => b.o === b.c && b.h === b.c && b.l === b.c && b.v === 0), symbol);
    else assert.ok(list.filter(b => b.v === 0).length <= 2, `${symbol} 成交量缺失太多`);
  }
});

test('没有复权断层：单日涨跌幅都在各自合理范围内', () => {
  const limit = { index: 0.16, fx: 0.08, etf: 0.15, stock: 0.55, commodity: 0.35 };
  for (const [symbol, { inst, bars: list }] of map) {
    if (symbol === 'H.VIX') continue;
    for (let i = 1; i < list.length; i++) {
      const r = list[i].c / list[i - 1].c - 1;
      assert.ok(Math.abs(r) < limit[inst.kind], `${symbol} ${day(list[i].t)} ${r.toFixed(3)}`);
    }
  }
  // 拆股当天不能出现腰斩
  near(move('H.AAPL.K', '2005-02-28'), 0.0082, 0.001);
  assert.ok(Math.abs(move('H.MSFT.K', '2003-02-18')) < 0.05);
});

test('标普 500：已知的高低点', () => {
  assert.equal(on('H.SPX', '2009-03-09').c, 676.53);
  assert.equal(on('H.SPX', '2008-10-15').c, 907.84);
  assert.equal(on('H.SPX', '2007-10-09').c, 1565.15);
  assert.equal(on('H.SPX.C', '2020-03-23').c, 2237.4);
  assert.equal(on('H.SPX.C', '2022-01-03').c, 4796.56);
  near(move('H.SPX', '2008-10-15'), -0.0903, 0.0002, '2008-10-15');
  near(move('H.SPX.C', '2020-03-16'), -0.1198, 0.0002, '2020-03-16');
  // 2008 年 10 月单月跌近 17%
  near(on('H.SPX', '2008-10-31').c / on('H.SPX', '2008-09-30').c - 1, -0.169, 0.003, '2008-10');
  const crisis = bars('H.SPX').filter(b => day(b.t) >= '2007-10-09' && day(b.t) <= '2010-12-31');
  assert.equal(day(crisis.reduce((a, b) => (b.c < a.c ? b : a)).t), '2009-03-09');
});

test('两个来源的标普 500 在重叠区间逐日一致', () => {
  const close = new Map(bars('H.SPX.C').map(b => [b.t, b.c]));
  for (const b of bars('H.SPX')) assert.equal(close.get(b.t), b.c, day(b.t));
});

test('其他序列：已知事件', () => {
  assert.equal(on('H.IXIC', '2000-03-10').c, 5048.62);
  assert.equal(on('H.IXIC', '2002-10-09').c, 1114.11);
  assert.equal(on('H.GOOG', '2004-08-19').c, 100.34); // 上市首日
  near(on('H.GOOG', '2004-08-19').v, 22351900, 1e4);
  assert.equal(on('H.WTI', '2008-07-03').c, 145.31);
  assert.equal(on('H.VIX', '2015-08-24').c, 40.74);
  near(move('H.AAPL', '2008-09-29'), -0.179, 0.001);
  near(move('H.USDCNY', '2005-07-21'), -0.0201, 0.0003); // 汇改
  near(move('H.GBPUSD', '2016-06-24'), -0.078, 0.002); // 脱欧公投
  // 三角关系：美元/人民币 × 人民币/日元 ≈ 美元/日元
  near(on('H.USDCNY', '2024-08-05').c * on('H.CNYJPY', '2024-08-05').c, on('H.USDJPY', '2024-08-05').c, 0.02);
});

test('同一家公司的两种口径收益率接近', () => {
  for (const s of ['AAPL', 'MSFT']) {
    const a = new Map(bars(`H.${s}`).map(b => [b.t, b.c]));
    const k = bars(`H.${s}.K`).filter(b => a.has(b.t));
    assert.ok(k.length > 2000);
    const gaps = k.slice(1).map((b, i) => Math.abs(b.c / k[i].c - a.get(b.t) / a.get(k[i].t))).sort((x, y) => x - y);
    assert.ok(gaps[Math.floor(gaps.length / 2)] < 0.0005 && gaps.at(-1) < 0.02, `${s} 中位差 ${gaps[Math.floor(gaps.length / 2)]}，最大 ${gaps.at(-1)}`);
  }
});

test('文件体积在预算内', async () => {
  const size = async f => (await stat(new URL(`../data/${f}`, import.meta.url))).size;
  const main = await size('history.json');
  assert.ok(main < 900e3 && main + (await size('history-long.json')) < 1800e3);
});
