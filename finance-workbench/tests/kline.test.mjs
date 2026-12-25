// K 线图里不依赖画面的部分：视口、价格刻度、时间轴、画线几何与序列化。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/charts/kline-scale.js';
import * as T from '../js/charts/kline-tools.js';

const DAY = 86400000;
const MIN = 60000;
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const bar = (t, c) => ({ t, o: c, h: c + 1, l: c - 1, c, v: 100 });
/** 从 start 起 n 个工作日 */
function weekdays(n, start = Date.UTC(2024, 0, 1)) {
  const out = [];
  for (let t = start; out.length < n; t += DAY) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(bar(t, 100 + out.length));
  return out;
}
/** A 股 5 分钟线：北京时间 9:30–11:30、13:00–15:00 */
function sessions(days, start = Date.UTC(2026, 11, 21)) {
  const out = [];
  for (let d = 0; d < days; d++) {
    for (const from of [90, 300]) for (let m = 0; m < 120; m += 5) out.push(bar(start + d * DAY + (from + m) * MIN, 10));
  }
  return out;
}
const view = (n, w = 1000, count = 120) => {
  const vp = new S.Viewport();
  vp.w = w;
  vp.n = n;
  vp.setCount(count);
  return vp;
};

/* ---------- 数据 ---------- */

test('cleanBars：去掉时间无效的，乱序时排好', () => {
  const list = [bar(3 * DAY, 3), bar(DAY, 1), null, { t: NaN, c: 1 }, bar(2 * DAY, 2)];
  assert.deepEqual(S.cleanBars(list).map((b) => b.t / DAY), [1, 2, 3]);
  assert.deepEqual(S.cleanBars(undefined), []);
  const good = weekdays(5);
  assert.equal(S.cleanBars(good), good, '本来就干净时原样返回，不复制');
});

test('alignShift / sameSeries：认得出追加、滚动窗口和换标的', () => {
  const a = weekdays(100);
  assert.equal(S.alignShift(a, [...a, bar(a.at(-1).t + DAY, 1)]), 0);
  assert.equal(S.alignShift(a, a.slice(10)), -10);
  assert.equal(S.alignShift(a.slice(10), a), 10);
  assert.equal(S.alignShift(a, weekdays(50, Date.UTC(2010, 0, 1))), null);
  assert.ok(S.sameSeries(a, a.map((b) => ({ ...b })), 0));
  assert.ok(!S.sameSeries(a, a.map((b) => ({ ...b, c: b.c * 5 })), 0));
  assert.ok(S.sameBars(a, a.map((b) => ({ ...b }))));
  assert.ok(!S.sameBars(a, a.with(-1, { ...a.at(-1), v: 101 })));
  assert.ok(S.sameBars([bar(1, NaN)], [bar(1, NaN)]));
});

test('heikin：开收按定义换算，缺失值不扩散', () => {
  const bars = [{ t: 1, o: 10, h: 12, l: 9, c: 11, v: 1 }, { t: 2, o: 11, h: 14, l: 10, c: 13, v: 1 }];
  const [a, b] = S.heikin(bars);
  near(a.o, 10.5); near(a.c, 10.5);
  near(b.o, 10.5); near(b.c, 12); near(b.h, 14); near(b.l, 10);
  const gap = S.heikin([bars[0], { t: 2, o: NaN, h: NaN, l: NaN, c: NaN, v: NaN }, { ...bars[1], t: 3 }]);
  assert.ok(Number.isFinite(gap[2].c) && Number.isFinite(gap[2].o));
});

/* ---------- 视口 ---------- */

test('视口：位置与序号互逆，默认留 5 根空白', () => {
  const vp = view(500);
  near(vp.spacing, 8);
  near(vp.index(vp.x(432.25)), 432.25);
  near(vp.x(499) + 0.5 * vp.spacing, 1000 - 5 * 8);
  assert.deepEqual(vp.inside(), [380, 499]);
  assert.ok(vp.pinned);
});

test('视口：以指针为锚缩放', () => {
  const vp = view(500);
  vp.pan(2000);
  for (const [x, f] of [[300, 1.4], [710, 0.8], [40, 1.1]]) {
    const at = vp.index(x);
    assert.ok(vp.zoomAt(x, f));
    near(vp.index(x), at, 1e-9);
  }
});

test('视口：缩放和平移都有边界', () => {
  const vp = view(500);
  vp.zoomAt(500, 1e-6);
  assert.deepEqual(vp.range(), [0, 499], '缩到最小时全部可见');
  vp.zoomAt(500, 1e6);
  assert.ok(vp.inside()[1] - vp.inside()[0] >= 1, '放到最大时仍有几根');
  vp.pan(-1e9);
  assert.ok(vp.inside()[1] === 499 && vp.inside()[0] <= 499, '往左拖不会把 K 线拖没');
  vp.pan(1e9);
  assert.ok(vp.inside()[0] === 0 && vp.inside()[1] >= 0);
});

test('视口：新数据到来时，贴右边的跟着走，翻看历史的不动', () => {
  const vp = view(500);
  vp.update(501, 0);
  assert.deepEqual(vp.inside(), [381, 500]);
  vp.pan(1600);
  const [a, b] = vp.inside();
  assert.ok(!vp.pinned);
  vp.update(505, 0);
  assert.deepEqual(vp.inside(), [a, b]);
  vp.update(605, 100); // 前面补了 100 根历史
  assert.deepEqual(vp.inside(), [a + 100, b + 100]);
});

test('视口：0、1、2 根与宽度 0 都不出 NaN', () => {
  for (const n of [0, 1, 2]) for (const w of [0, 300]) {
    const vp = view(n, w);
    vp.pan(50); vp.zoomAt(10, 2); vp.update(n + 1, 0);
    assert.ok(Number.isFinite(vp.right) && vp.spacing > 0, `n=${n} w=${w}`);
  }
});

/* ---------- 价格 ---------- */

const scale = (lo, hi, log = false) => {
  const s = new S.PriceScale();
  Object.assign(s, { log, top: 20, bottom: 420 });
  s.fit(lo, hi);
  return s;
};

test('价格刻度：普通与对数坐标都可逆，低价在下', () => {
  for (const log of [false, true]) {
    const s = scale(10, 40, log);
    for (const p of [10, 17.3, 40]) near(s.p(s.y(p)), p, 1e-9);
    assert.ok(s.y(10) > s.y(40));
  }
  const s = scale(10, 40, true);
  near(s.y(10) - s.y(20), s.y(20) - s.y(40), 1e-9);
});

test('价格刻度：价格全相同也有范围', () => {
  const s = scale(10, 10);
  assert.ok(s.hi > 10 && s.lo < 10);
  assert.ok(S.priceTicks(s, 40, 2).length >= 2);
});

test('刻度取整数步长，间隔不小于要求，精度不超过报价', () => {
  const s = scale(11.37, 14.92);
  const ticks = S.priceTicks(s, 40, 2);
  assert.ok(ticks.length >= 4);
  ticks.slice(1).forEach((p, i) => assert.ok(s.y(ticks[i]) - s.y(p) >= 40 - 1e-6));
  assert.ok(ticks.every((p) => S.decimals(p) <= 2));
  assert.equal(S.niceStep(0.0003, 2), 0.01);
  assert.equal(S.niceStep(0.21), 0.25);
});

test('对数坐标：跨度小时等差，跨度大时逐级放大', () => {
  const small = S.priceTicks(scale(26000, 33000, true), 38, 2);
  const steps = new Set(small.slice(1).map((p, i) => p - small[i]));
  assert.equal(steps.size, 1);
  const s = scale(1, 100, true);
  const wide = S.priceTicks(s, 38, 2);
  assert.ok(wide.length > 5);
  wide.slice(1).forEach((p, i) => assert.ok(s.y(wide[i]) - s.y(p) >= 28));
});

test('百分比刻度以基准价为 0%', () => {
  const list = S.percentTicks(scale(80, 130), 40, 100);
  const zero = list.find((t) => Math.abs(t.r) < 1e-12);
  near(zero.p, 100);
  list.forEach((t) => near(t.p, 100 * (1 + t.r), 1e-9));
});

test('spreadLabels：不重叠、不越界、次序不变', () => {
  const ys = [100, 102, 101, 300, 5];
  const at = S.spreadLabels(ys, 19, 10, 310);
  const order = ys.map((y, i) => i).sort((a, b) => ys[a] - ys[b]);
  order.slice(1).forEach((i, k) => assert.ok(at[i] - at[order[k]] >= 19 - 1e-9));
  assert.ok(Math.min(...at) >= 10 && Math.max(...at) <= 310);
  assert.equal(S.spreadLabels([50], 19, 10, 310)[0], 50);
});

test('大数写法', () => {
  assert.equal(S.bigNumber(2000000, true), '200万');
  assert.equal(S.bigNumber(1250000000, true), '12.5亿');
  assert.equal(S.valueFormat(0, 3e6)(996200), '99.62万');
  assert.equal(S.valueFormat(0, 3e6, true)(996200), '99.6万');
});

/* ---------- 时间 ---------- */

test('时间文字：日线按 UTC，日内按北京时间', () => {
  assert.equal(S.barText(Date.UTC(2026, 11, 25), '1d'), '2026-12-25 周五');
  assert.match(S.barText(Date.UTC(2026, 11, 25, 1, 30), '5m'), /12-25.*09:30/);
  assert.match(S.barText(Date.UTC(2026, 11, 24, 16, 0), '60m'), /12-25.*00:00/, '北京时间已是次日');
  assert.equal(S.tickText(Date.UTC(2026, 0, 1), 60, '1mo').text, '2026');
  assert.equal(S.tickText(Date.UTC(2026, 6, 1), 52, '1d').text, '7月');
  assert.equal(S.tickText(Date.UTC(2026, 6, 1), 52, '1d', true).text, '2026-07');
});

test('时间刻度：日线先放月，再用周一补空', () => {
  const bars = weekdays(260);
  const w = S.timeWeights(bars, '1d');
  const month = S.pickTicks(w, 15);
  const text = month.map((i) => S.tickText(bars[i].t, w[i], '1d').text);
  assert.ok(text.includes('2月') && text.includes('12月'));
  const week = S.pickTicks(w, 5).filter((i) => w[i] < 50);
  assert.ok(week.length > 10 && week.every((i) => new Date(bars[i].t).getUTCDay() === 1));
});

test('时间刻度：间隔至少 minGap；年份放不全时隔年显示，不拿月份凑数', () => {
  const months = Array.from({ length: 180 }, (_, i) => bar(Date.UTC(2012, i, 1), 1));
  const w = S.timeWeights(months, '1mo');
  const picked = S.pickTicks(w, 17);
  picked.slice(1).forEach((i, k) => assert.ok(i - picked[k] >= 17));
  const years = picked.map((i) => new Date(months[i].t)).map((d) => [d.getUTCMonth(), d.getUTCFullYear() % 2]);
  assert.ok(years.length >= 6 && years.every(([m, odd]) => m === 0 && odd === 0));
});

test('时间刻度：日内以换日为界', () => {
  const bars = sessions(3);
  const w = S.timeWeights(bars, '5m');
  const days = w.flatMap((x, i) => (x >= 40 ? [i] : []));
  assert.deepEqual(days, [48, 96]);
  assert.equal(S.tickText(bars[48].t, w[48], '5m').text, '12-22');
});

test('时间 ↔ 序号：取整、外推，互逆', () => {
  const bars = weekdays(30);
  const step = S.barStep(bars, '1d');
  assert.equal(S.timeToIndex(bars, bars[7].t, '1d', step), 7);
  assert.equal(S.timeToIndex(bars, bars[7].t + 5 * 3600000, '1d', step), 7);
  for (const i of [-3, 0, 12, 29, 34]) assert.equal(S.timeToIndex(bars, S.indexToTime(bars, i, step), '1d', step), i);
  // 日内画的锚点拿到日线上，落在北京时间的那一天
  const evening = Date.UTC(2024, 0, 8, 6, 55); // 北京 14:55
  assert.equal(S.timeToIndex(bars, evening, '1d', step), bars.findIndex((b) => b.t === Date.UTC(2024, 0, 8)));
});

/* ---------- 画线 ---------- */

// 测试用的画面：1 根 = 10 像素 = 1 天，1 元 = 10 像素
const v = {
  w: 1000, h: 400, full: 500,
  x: (t) => (t / DAY) * 10, y: (p) => 400 - p * 10, p: (y) => (400 - y) / 10,
  shift: (t, k) => t + k * DAY,
  price: (p) => p.toFixed(2), change: (a, b) => (b - a).toFixed(2), bars: (a, b) => Math.abs(b - a) / DAY, span: () => '',
  textWidth: (s, size) => s.length * size,
};
const pt = (day, p) => ({ t: day * DAY, p });
const SPOTS = [pt(20, 20), pt(40, 30), pt(50, 15)];
const make = (key) => T.createDrawing(key, SPOTS.slice(0, T.toolOf(key).points), { risk: 2, right: 60 * DAY, text: '标注' });

test('工具清单齐全，每种都能画出来、点得中', () => {
  assert.deepEqual(T.TOOLS.map((t) => t.key).sort(), [
    'arrow', 'channel', 'fib', 'fibext', 'hline', 'longpos', 'measure', 'pitchfork', 'ray', 'rect', 'shortpos', 'text', 'trend', 'vline',
  ]);
  for (const t of T.TOOLS) {
    assert.ok(t.name && t.icon && t.path && t.steps.length >= t.points, t.key);
    const d = make(t.key);
    const shape = T.shapeOf(d, v);
    assert.ok(shape.prims.length && shape.handles.length, t.key);
    const h = shape.handles[0];
    assert.deepEqual(T.hitShape(shape, h.x, h.y, { selected: true }), { part: 'handle', index: h.i }, t.key);
    assert.equal(T.hitShape(shape, -500, -500), null, t.key);
  }
  assert.equal(T.shapeOf({ type: '不存在', points: [pt(1, 1)] }, v), null);
});

test('命中：线段按距离，矩形选中后内部也能拖', () => {
  near(T.distToSegment(5, 3, 0, 0, 10, 0), 3);
  near(T.distToSegment(13, 4, 0, 0, 10, 0), 5);
  const line = T.shapeOf(make('trend'), v); // (200,200) → (400,100)
  assert.deepEqual(T.hitShape(line, 300, 152), { part: 'body' });
  assert.equal(T.hitShape(line, 300, 170), null);
  assert.equal(T.hitShape(line, 460, 70), null, '趋势线不延长');
  assert.deepEqual(T.hitShape(T.shapeOf(make('ray'), v), 460, 70), { part: 'body' }, '射线向右延长');
  const rect = T.shapeOf(make('rect'), v);
  assert.deepEqual(T.hitShape(rect, 300, 130, { selected: true }), { part: 'body' });
});

test('通道：第三个手柄始终在平行边上', () => {
  const d = T.createDrawing('channel', [pt(20, 20), pt(40, 30), pt(60, 25)]);
  const { x, y } = T.shapeOf(d, v).handles[2];
  assert.equal(x, 400);
  near(v.p(y), 15); // 平行边：60 日处 25，斜率 0.5，40 日处 15
});

test('移动与变形', () => {
  const d = make('trend');
  assert.deepEqual(T.translate(d, 3, -20, v).points, [pt(23, 22), pt(43, 32)]);
  assert.deepEqual(T.translate(d, 0, 0, v).points, d.points);
  assert.deepEqual(T.reshape(d, 1, pt(45, 10)).points, [pt(20, 20), pt(45, 10)]);
  assert.deepEqual(d.points, [pt(20, 20), pt(40, 30)], '不改动原对象');
  // 矩形的后两个手柄是另外两个角
  const rect = T.reshape(make('rect'), 2, pt(10, 35));
  assert.deepEqual(rect.points, [pt(10, 20), pt(40, 35)]);
});

test('多空仓位：默认盈亏比 2，止损与目标不会越过入场价', () => {
  const long = make('longpos'), short = make('shortpos');
  assert.deepEqual(long.points.map((q) => q.p), [20, 24, 18]);
  assert.deepEqual(short.points.map((q) => q.p), [20, 16, 22]);
  assert.equal(T.reshape(long, 1, pt(60, 5)).points[1].p, 20);
  assert.equal(T.reshape(long, 2, pt(60, 50)).points[2].p, 20);
  assert.equal(T.reshape(short, 1, pt(60, 50)).points[1].p, 20);
});

test('序列化：往返不变，坏数据剔除', () => {
  const list = T.TOOLS.map((t) => make(t.key));
  assert.deepEqual(T.normalizeDrawings(JSON.parse(JSON.stringify(list))), list);
  assert.deepEqual(Object.keys(list[0]).sort(), ['color', 'id', 'points', 'text', 'type', 'width']);
  const bad = [null, 3, { type: 'trend' }, { type: 'trend', points: [pt(1, 1)] }, { type: 'x', points: [pt(1, 1), pt(2, 2)] },
    { type: 'hline', points: [{ t: 1, p: '20' }] }, { ...list[0] }, { ...list[0] }];
  assert.deepEqual(T.normalizeDrawings(bad), [list[0]], '重复的编号只留一个');
  assert.deepEqual(T.normalizeDrawings('坏数据'), []);
  const odd = T.normalizeDrawing({ type: 'hline', points: [pt(1, 1)], color: 'red;}', width: 99 });
  assert.equal(odd.color, 'teal');
  assert.equal(odd.width, 4);
});
