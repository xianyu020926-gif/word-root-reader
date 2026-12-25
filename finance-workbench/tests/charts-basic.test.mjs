// 通用图表的纯函数：刻度、比例尺、标签排布、抽稀、分箱、树图布局、提示框位置、配色。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SERIES, autoNum, bandPath, colorAt, columnPath, dateText, ellipsis, estimateWidth, extent, fixed, honestLabels, linePath,
  logDomain, logTicks, makeBins, mentions, nearestIndex, neighbor, niceCeil, niceDomain, niceTicks, parseDay, placeLabels,
  pieces, placeTip, rampColor, scaleLinear, scaleLog, segments, squarify, thinLabels, tickFormat, tidyLabels, timeTicks, toNum,
  treemapLayout, withSign, wrapText, BEIJING,
} from '../js/charts/basic-math.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} 应接近 ${b}`);

/** 固定种子的随机数，失败时能重现 */
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/* ---------- 数字 ---------- */

test('缺失值不当成零', () => {
  for (const v of [null, undefined, '', true, false, 'abc']) assert.ok(Number.isNaN(toNum(v)), String(v));
  assert.equal(toNum('3.5'), 3.5);
  assert.equal(toNum(0), 0);
  assert.deepEqual(extent([null, 3, NaN], [-1, undefined, Infinity]), [-1, 3]);
  assert.equal(extent([null, NaN], []), null);
});

test('定点数带千分位和减号，四舍五入到零时不带负号', () => {
  assert.equal(fixed(1234567.891), '1,234,567.89');
  assert.equal(fixed(-1234.5, 1), '−1,234.5');
  assert.equal(fixed(-0.004), '0.00');
  assert.equal(fixed(NaN), '—');
});

test('默认写法按量级换单位', () => {
  assert.deepEqual([0, 12.5, 9999, 12500, -3.2e8, 2.5e12, 0.00123].map(autoNum), ['0', '12.5', '9,999', '1.25万', '−3.2亿', '2.5万亿', '0.00123']);
});

test('正负号不重复添加', () => {
  assert.equal(withSign('3.4%', 0.034), '+3.4%');
  assert.equal(withSign('+3.4%', 0.034), '+3.4%');
  assert.equal(withSign('−3.4%', -0.034), '−3.4%');
  assert.equal(withSign('3.4%', -0.034), '−3.4%');
  assert.equal(withSign('0.0%', 0), '0.0%');
});

test('参考线标签里已有的数不再重复写', () => {
  assert.ok(mentions('VaR 95% −2.1%', -0.0213));
  assert.ok(mentions('成本 1,234.50', 1234.5));
  assert.ok(mentions('目标 200 万', 2e6));
  assert.ok(!mentions('持仓成本', 92.4));
  assert.ok(!mentions('MA20', 92.4));
});

/* ---------- 刻度 ---------- */

test('整齐刻度：落在范围内、等距、没有浮点尾巴', () => {
  assert.deepEqual(niceTicks(0, 1, 5), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(niceTicks(0.1, 0.35, 5), [0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
  assert.deepEqual(niceTicks(-20, 20, 4), [-20, -10, 0, 10, 20]);
  assert.deepEqual(niceTicks(20, -20, 4), [-20, -10, 0, 10, 20]);
  assert.deepEqual(niceTicks(5, 5), [5]);
  assert.deepEqual(niceTicks(NaN, 5), []);
  assert.deepEqual(niceTicks(0, 3, 6, true), [0, 1, 2, 3]);
});

test('纵轴：任何范围都包住数据，刻度不少于 3 个也不过密，不浪费太多空间', () => {
  const rnd = random(7);
  for (let k = 0; k < 4000; k++) {
    const scale = 10 ** Math.floor(rnd() * 14 - 6);
    const a = (rnd() - 0.5) * scale;
    const b = a + rnd() * scale * 10 ** Math.floor(-rnd() * 4);
    if (!(b > a)) continue;
    const most = 3 + Math.floor(rnd() * 4);
    const { lo, hi, ticks } = niceDomain(a, b, most);
    const where = `${a} ~ ${b}，上限 ${most}：${lo} ~ ${hi} [${ticks}]`;
    assert.ok(lo <= a + 1e-9 * scale && hi >= b - 1e-9 * scale, `没包住数据 ${where}`);
    // 上限是 3 或 4 时，有些范围没有合适的整齐步长，允许到 5 个
    assert.ok(ticks.length >= 3 && ticks.length <= Math.max(most, 5), `刻度个数 ${where}`);
    assert.ok(ticks.every((t) => t >= lo - 1e-9 * scale && t <= hi + 1e-9 * scale), `刻度越界 ${where}`);
    assert.ok((b - a) / (hi - lo) >= 0.69, `浪费空间 ${where}`);
  }
});

test('纵轴：全部相等、全为零、只有负数', () => {
  assert.deepEqual(niceDomain(0, 0), { lo: -1, hi: 1, ticks: [0] });
  const flat = niceDomain(100, 100);
  assert.ok(flat.lo < 100 && flat.hi > 100);
  const loss = niceDomain(-0.2, 0);
  assert.equal(loss.hi, 0);
  assert.ok(loss.lo <= -0.2);
  assert.deepEqual(niceDomain(NaN, 1), { lo: 0, hi: 1, ticks: [0] });
});

test('对数刻度', () => {
  assert.deepEqual(logTicks(1, 1000, 5), [1, 10, 100, 1000]);
  assert.deepEqual(logTicks(900, 13000, 5), [1000, 2000, 5000, 10000]);
  assert.deepEqual(logTicks(0, 10), []);
  const d = logDomain(850, 13600);
  assert.ok(d.lo < 850 && d.hi > 13600 && d.ticks.length >= 3);
});

test('刻度文字：小数位跟着步长走，整根轴同一个单位，尾零一起去掉', () => {
  const t = (ticks) => ticks.map(tickFormat(ticks));
  assert.deepEqual(t([0, 0.25, 0.5]), ['0', '0.25', '0.50']);
  assert.deepEqual(t([0, 5e6, 1e7]), ['0', '500万', '1,000万']);
  assert.deepEqual(tidyLabels(['0.00%', '5.00%', '10.00%']), ['0%', '5%', '10%']);
  assert.deepEqual(tidyLabels(['1.50', '1.75', '2.00']), ['1.50', '1.75', '2.00']);
  assert.deepEqual(tidyLabels(['¥1.50', '¥2.00']), ['¥1.5', '¥2.0']);
});

test('刻度文字被四舍五入弄得忽大忽小时能看出来', () => {
  assert.ok(!honestLabels(['8%', '10%', '13%', '15%', '18%']));
  assert.ok(!honestLabels(['0', '1', '1', '2']));
  assert.ok(honestLabels(['5%', '10%', '15%']));
  assert.ok(honestLabels(['−20%', '−10%', '0%', '10%']));
  assert.ok(honestLabels(['0', '5,000', '1 万', '1.5 万']));
});

test('色阶两端往外取整', () => {
  assert.deepEqual([0.0423, 0.13, 3, 0].map(niceCeil), [0.05, 0.15, 3, 0]);
});

/* ---------- 比例尺 ---------- */

test('线性与对数比例尺可以来回换算', () => {
  const s = scaleLinear([0, 200], [300, 0]);
  assert.equal(s(50), 225);
  assert.equal(s.invert(225), 50);
  assert.ok(Number.isNaN(s(NaN)));
  assert.equal(scaleLinear([5, 5], [0, 100])(5), 50);
  const l = scaleLog([1, 1000], [0, 300]);
  near(l(10), 100);
  near(l.invert(200), 100, 1e-6);
  assert.ok(Number.isNaN(l(0)) && Number.isNaN(l(-3)));
});

test('找最近的点', () => {
  const xs = [0, 10, 20, 30];
  assert.deepEqual([-5, 4, 6, 14.9, 99].map((v) => nearestIndex(xs, v)), [0, 0, 1, 1, 3]);
  assert.equal(nearestIndex([], 3), -1);
  assert.equal(nearestIndex([7], 3), 0);
});

/* ---------- 时间轴 ---------- */

test('日期解析按天，不受时区影响', () => {
  assert.equal(parseDay('2026-12-25'), Date.UTC(2026, 11, 25));
  assert.equal(parseDay('2026-12'), Date.UTC(2026, 11, 1));
  assert.equal(dateText(parseDay('2024-02-29')), '2024-02-29');
  assert.ok(Number.isNaN(parseDay('昨天')));
});

test('时间刻度：粒度随跨度变，个数不超过上限，年份出现在年初', () => {
  const day = (s) => parseDay(s);
  const two = timeTicks(day('2024-01-02'), day('2025-12-20'), 8, { minUnit: 'day' });
  assert.equal(two.unit, 'month');
  assert.equal(two.ticks[0].label, '2024年');
  assert.equal(two.ticks[0].t, day('2024-01-02'), '数据从 1 月 2 日开始时，年份标在起点');
  assert.ok(two.ticks.some((t) => t.label === '2025年' && t.major));
  for (const [a, b] of [['2024-01-02', '2024-01-20'], ['2023-05-06', '2024-03-01'], ['1999-12-30', '2026-12-25'], ['2020-02-28', '2020-03-02']]) {
    for (const most of [2, 3, 5, 8]) {
      const { ticks } = timeTicks(day(a), day(b), most, { minUnit: 'day' });
      assert.ok(ticks.length <= most, `${a} ~ ${b}`);
      assert.ok(ticks.every((t, i) => t.t >= day(a) && t.t <= day(b) && (!i || t.t > ticks[i - 1].t)));
    }
  }
});

test('分时刻度按北京时间取整点', () => {
  const open = Date.UTC(2026, 11, 25, 1, 30); // 北京 09:30
  const { ticks } = timeTicks(open, open + 5.5 * 36e5, 6, { offset: BEIJING });
  assert.deepEqual(ticks.map((t) => t.label), ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00']);
});

/* ---------- 标签 ---------- */

test('居中标签收进边界，放不下时返回 null', () => {
  assert.deepEqual(placeLabels([{ x: 0, w: 40 }, { x: 100, w: 40 }], 0, 100, 10), [20, 80]);
  assert.equal(placeLabels([{ x: 0, w: 60 }, { x: 60, w: 60 }], 0, 120, 10), null);
});

test('抽稀后的标签不相碰，首个必留', () => {
  for (const n of [1, 2, 7, 24, 60, 250]) {
    for (const width of [280, 600, 1200]) {
      const pos = Array.from({ length: n }, (_, i) => ((i + 0.5) * width) / n);
      const w = pos.map((_, i) => (i % 3 ? 30 : 44));
      const keep = thinLabels(pos, w, 0, width, 10);
      assert.equal(keep[0], 0);
      assert.ok(placeLabels(keep.map((i) => ({ x: pos[i], w: w[i] })), 0, width, 10), `${n} 个标签，宽 ${width}`);
    }
  }
  assert.deepEqual(thinLabels([], []), []);
});

test('中文名任意字后折行，西文按词折', () => {
  const m = (t) => estimateWidth(t);
  assert.deepEqual(wrapText('信息技术', 26, 2, m), ['信息', '技术']);
  assert.deepEqual(wrapText('新能源', 26, 2, m), ['新能', '源']);
  assert.deepEqual(wrapText('公用事业', 14, 4, m), ['公', '用', '事', '业']);
  assert.deepEqual(wrapText('Total Return', 45, 2, m), ['Total', 'Return']);
  assert.equal(wrapText('Semiconductor', 40, 3, m), null);
  assert.deepEqual(wrapText('金融', 100, 2, m), ['金融']);
  assert.deepEqual(pieces('沪深300ETF'), ['沪', '深', '300ETF']);
  assert.deepEqual(pieces('10月'), ['10', '月']);
});

test('截短后不超宽', () => {
  const m = (t) => estimateWidth(t);
  const s = ellipsis('选股效应（信息技术与半导体设备）', 80, m);
  assert.ok(s.endsWith('…') && m(s) <= 80);
  assert.equal(ellipsis('费用', 80, m), '费用');
  assert.equal(ellipsis('费用', 3, m), '');
});

/* ---------- 折线 ---------- */

test('缺失值处断开，单独的点也画得出来', () => {
  const segs = segments([0, 1, 2, 3, 4], [5, 6, NaN, 7, NaN]);
  assert.deepEqual(segs, [[0, 5, 1, 6], [3, 7]]);
  assert.equal(linePath(segs), 'M0,5L1,6M3,7h.01');
  assert.equal(linePath([]), '');
});

test('点太多时抽稀，但每列的最高最低和首尾都保留', () => {
  const rnd = random(11);
  const n = 10000;
  const xs = Array.from({ length: n }, (_, i) => (i / (n - 1)) * 600);
  const ys = xs.map(() => rnd() * 100);
  ys[5000] = 900;
  ys[7001] = -900;
  const [seg] = segments(xs, ys);
  assert.ok(seg.length / 2 <= 4 * 601, `抽稀后还有 ${seg.length / 2} 点`);
  const kept = seg.filter((_, i) => i % 2);
  assert.equal(Math.max(...kept), 900);
  assert.equal(Math.min(...kept), -900);
  assert.deepEqual(seg.slice(0, 2), [xs[0], ys[0]]);
  assert.deepEqual(seg.slice(-2), [xs[n - 1], ys[n - 1]]);
  for (let i = 2; i < seg.length; i += 2) assert.ok(seg[i] >= seg[i - 2], '横坐标应保持先后');
});

test('带状区域在缺失处断开', () => {
  const d = bandPath([0, 1, 2, 3, 4], [1, 1, NaN, 1, 1], [2, 2, 2, 2, 2]);
  assert.equal(d.split('M').length - 1, 2);
});

test('柱子很矮时圆角跟着缩小', () => {
  assert.ok(!/NaN/.test(columnPath(0, 20, 100, 100)));
  assert.equal(columnPath(0, 20, 100, 98), 'M0,100V100Q0,98 2,98H18Q20,98 20,100V100Z');
});

/* ---------- 直方图 ---------- */

test('分箱：总数不变，箱边首尾相接，每个值都在自己的箱里', () => {
  const rnd = random(3);
  const values = Array.from({ length: 1500 }, () => (rnd() + rnd() + rnd() - 1.5) * 0.04);
  for (const opt of [{}, { bins: 10 }, { bins: 37 }, { split: 0 }, { split: -0.0213 }]) {
    const bins = makeBins(values, opt);
    assert.equal(bins.reduce((s, b) => s + b.n, 0), values.length);
    bins.slice(1).forEach((b, i) => near(b.lo, bins[i].hi));
    for (const b of bins.slice(1, -1)) near(b.n, values.filter((v) => v >= b.lo - 1e-12 && v < b.hi - 1e-12).length, 1);
    if (opt.split !== undefined) assert.ok(bins.some((b) => Math.abs(b.lo - opt.split) < 1e-9), `分界 ${opt.split} 应是箱边`);
  }
});

test('分箱：离群值并入末箱而不是把主体压扁', () => {
  const rnd = random(5);
  const values = [...Array.from({ length: 300 }, () => (rnd() + rnd() - 1) * 0.04), 0.9];
  const bins = makeBins(values);
  assert.ok(bins.at(-1).openHi && bins.at(-1).lo < 0.3);
  assert.equal(bins.reduce((s, b) => s + b.n, 0), 301);
  assert.ok(bins.filter((b) => b.n > 5).length >= 5, '主体仍有足够多的箱');
});

test('分箱：空数组、全相等', () => {
  assert.deepEqual(makeBins([]), []);
  assert.deepEqual(makeBins([null, NaN]), []);
  const one = makeBins([3, 3, 3]);
  assert.equal(one.length, 1);
  assert.equal(one[0].n, 3);
  assert.ok(one[0].lo < 3 && one[0].hi > 3);
});

/* ---------- 矩形树图 ---------- */

test('树图：面积与数值成正比，不越界，不重叠', () => {
  const rnd = random(9);
  const values = Array.from({ length: 40 }, () => Math.exp(rnd() * 6));
  const rects = squarify(values, 0, 0, 800, 400);
  const total = values.reduce((s, v) => s + v, 0);
  rects.forEach((r, i) => {
    near(r.w * r.h, (values[i] / total) * 320000, 1);
    assert.ok(r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= 800 + 1e-6 && r.y + r.h <= 400 + 1e-6);
    for (let j = 0; j < i; j++) {
      const o = rects[j];
      const wide = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x);
      const tall = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y);
      assert.ok(wide <= 1e-6 || tall <= 1e-6, `第 ${i} 与第 ${j} 块重叠`);
    }
  });
});

test('树图：零和负数不占地方，分组各自成块', () => {
  assert.deepEqual(squarify([0, -3], 0, 0, 100, 100).map((r) => r.w * r.h), [0, 0]);
  const items = [
    { label: 'a', group: '甲', value: 5 }, { label: 'b', group: '乙', value: 9 }, { label: 'c', group: '甲', value: 2 },
    { label: 'd', group: '乙', value: 0 }, { label: 'e', group: '乙', value: null },
  ];
  const { groups, tiles } = treemapLayout(items, 600, 300);
  assert.deepEqual(groups.map((g) => g.name).sort(), ['乙', '甲'].sort());
  assert.deepEqual(tiles.map((t) => t.i).sort(), [0, 1, 2]);
  for (const t of tiles) {
    const g = groups[t.g];
    assert.ok(t.x >= g.x - 0.01 && t.y >= g.y - 0.01 && t.x + t.w <= g.x + g.w + 0.01 && t.y + t.h <= g.y + g.h + 0.01);
  }
});

test('方向键在矩形之间移动，没有邻居就停住', () => {
  const p = [{ x: 0, y: 0 }, { x: 50, y: 5 }, { x: 0, y: 60 }];
  assert.equal(neighbor(p, 0, 'ArrowRight'), 1);
  assert.equal(neighbor(p, 0, 'ArrowDown'), 2);
  assert.equal(neighbor(p, 0, 'ArrowLeft'), 0);
});

/* ---------- 提示框与颜色 ---------- */

test('提示框总在视口里', () => {
  const size = { w: 160, h: 120, vw: 390, vh: 700 };
  for (const touch of [false, true]) {
    for (let ax = -20; ax <= 410; ax += 13) {
      for (let ay = -20; ay <= 720; ay += 37) {
        const p = placeTip({ ax, ay, ...size, touch });
        assert.ok(p.x >= 8 && p.x + 160 <= 382 && p.y >= 8 && p.y + 120 <= 692, `锚点 ${ax},${ay}`);
      }
    }
  }
});

test('触屏时提示框在手指上方，不挡住数据', () => {
  const p = placeTip({ ax: 100, ay: 400, w: 160, h: 120, vw: 390, vh: 700, touch: true });
  assert.ok(p.y + 120 < 400);
});

test('颜色只用变量；第九个起归灰', () => {
  assert.equal(SERIES.length, 8);
  assert.equal(colorAt(0), 'var(--c1)');
  assert.equal(colorAt(8), 'var(--c-rest)');
  for (const scale of ['seq', 'div', 'updown']) {
    for (const t of [-1, -0.4, 0, 0.3, 0.72, 1]) {
      const { fill, ink } = rampColor(scale, t);
      assert.ok(!/#|rgb/.test(fill + ink), `${scale} ${t}`);
    }
  }
  assert.match(rampColor('updown', 0.5).fill, /--ch-up/);
  assert.match(rampColor('updown', -0.5).fill, /--ch-down/);
  assert.equal(rampColor('div', NaN).fill, 'var(--sunken)');
});
