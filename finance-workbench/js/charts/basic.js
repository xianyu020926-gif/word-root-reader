// 通用图表（SVG）。接口见 ARCHITECTURE.md 第 6 节。
// 纯函数在 basic-math.js，外框、提示框、坐标轴在 basic-parts.js。
// 约定：数值一律原样传入（收益率是小数），格式函数只会收到一个参数；颜色只用 CSS 变量，换主题不用重绘。

import { html, useRef } from '../vendor/preact.js';
import {
  BEIJING, areaPath, autoNum, bandPath, clamp, colorAt, columnPath, dateText, ellipsis, extent, honestLabels, linePath,
  logDomain, makeBins, mentions, nearestIndex, neighbor, niceCeil, niceDomain, niceTicks, parseDay, pieces, placeLabels,
  quantileSorted, rampColor, rowPath, scaleLinear, scaleLog, segments, thinLabels, timeText, timeTicks, toNum,
  treemapLayout, withSign, wrapText,
} from './basic-math.js';
import {
  Frame, Key, Legend, Plot, ScaleLegend, axisLabels, crisp, measure, pickRows, useWidth, xAxis, yAxis,
} from './basic-parts.js';

export { SERIES, colorAt, niceTicks, scaleLinear, scaleLog } from './basic-math.js';
export { useWidth } from './basic-parts.js';

const show = (v, fmt) => (Number.isFinite(v) ? String(fmt ? fmt(v) : autoNum(v)) : '—');
const cjk = /[\u2e80-\u9fff]/;

const TONES = { up: 'var(--rise)', buy: 'var(--rise)', down: 'var(--fall)', sell: 'var(--fall)', warn: 'var(--warn)', teal: 'var(--teal)' };
const toneColor = (t) => TONES[t] ?? 'var(--ink-2)';

const overlaps = (a, b, gap = 2) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

/** 数值轴：刻度个数随像素长度变；格式函数会把刻度写重复或写走样时，换更疏的步长 */
function valueAxis(lo, hi, px, { log, fmt, integer } = {}) {
  for (let most = clamp(Math.floor(px / 42) + 1, 3, 6); ; most--) {
    const dom = log ? logDomain(lo, hi, most) : niceDomain(lo, hi, most, integer);
    const labels = axisLabels(dom.ticks, fmt ?? (log ? autoNum : undefined));
    if (most > 3 && !(log ? new Set(labels).size === labels.length : honestLabels(labels))) continue;
    const seen = new Set();
    const unique = labels.map((t) => (seen.has(t) ? '' : (seen.add(t), t)));
    return { ...dom, labels: unique, width: Math.ceil(Math.max(0, ...unique.map((t) => measure(t)))) };
  }
}

/**
 * 竖线和区间的标签：排在绘图区上方的条里，最多三行。
 * 在"左侧/右侧 × 第几行"里找用行最少的一组；文字之间不能相碰，也不能被别的竖线穿过，实在放不下的不写。
 */
function topLabels(items, lo, hi) {
  const order = items.map((_, i) => i).sort((a, b) => items[a].x - items[b].x);
  const options = items.map((d) => {
    const w = measure(d.text);
    const wide = d.x2 !== undefined && d.x2 - d.x >= w + 8;
    const line = d.x2 === undefined ? d.x : NaN;
    const starts = wide ? [(d.x + d.x2 - w) / 2] : [d.x + 5, d.x - 5 - w];
    return starts.flatMap((x, side) => (x < lo || x + w > hi ? [] : [0, 1, 2].map((row) => ({ x, w, row, line, cost: row * 3 + side * 0.5 }))))
      .sort((a, b) => a.cost - b.cost);
  });
  const cuts = (l, t) => l.row <= t.row && l.line > t.x - 3 && l.line < t.x + t.w + 3;
  const clash = (a, b) => (a.row === b.row && a.x < b.x + b.w + 10 && b.x < a.x + a.w + 10) || cuts(a, b) || cuts(b, a);
  let best = null;
  let budget = 3000;
  const walk = (k, picked, cost) => {
    if ((best && cost >= best.cost) || budget-- < 0) return;
    if (k === order.length) {
      best = { cost, picked };
      return;
    }
    for (const o of options[order[k]]) {
      if (!picked.some((p) => p && clash(p, o))) walk(k + 1, [...picked, o], cost + o.cost);
    }
    walk(k + 1, [...picked, null], cost + 50);
  };
  walk(0, [], 0);
  const spots = items.map(() => null);
  best?.picked.forEach((o, k) => {
    if (o) spots[order[k]] = { x: o.x, row: o.row, text: items[order[k]].text };
  });
  return { spots, rows: Math.max(0, ...spots.map((t) => (t ? t.row + 1 : 0))) };
}

/* ================= 折线图 / 扇形图 ================= */

function guessType(x) {
  const v = x.find((d) => d !== null && d !== undefined);
  if (typeof v === 'number') {
    if (v < 1e11) return 'num';
    return x.every((t) => t % 864e5 === 0) ? 'date' : 'time';
  }
  return Number.isFinite(parseDay(v)) ? 'date' : 'cat';
}

/** 整理成按 x 升序的列：pos 是横轴位置，raw 是原始值，缺失一律 NaN */
function readXY({ x, xType, xFmt, series, bands, mid }) {
  const given = (series ?? []).filter((s) => s?.values);
  const fanIn = (bands ?? []).filter((b) => b?.lo && b?.hi);
  const n = x?.length || Math.max(0, mid?.length ?? 0, ...given.map((s) => s.values.length));
  let raw = x?.length ? Array.from(x) : Array.from({ length: n }, (_, i) => i + 1);
  let type = ['date', 'time', 'num', 'cat'].includes(xType) ? xType : guessType(raw);
  const read = (t) => raw.map((v, i) => (t === 'cat' ? i : t === 'num' ? toNum(v) : parseDay(v)));
  let pos = read(type);
  if (type !== 'cat' && !pos.some(Number.isFinite)) {
    type = guessType(raw) === type ? 'cat' : guessType(raw);
    pos = read(type);
  }
  let order = null;
  if (type !== 'cat' && pos.some((p, i) => !Number.isFinite(p) || p < pos[i - 1])) {
    order = pos.map((_, i) => i).filter((i) => Number.isFinite(pos[i])).sort((a, b) => pos[a] - pos[b]);
    raw = order.map((i) => raw[i]);
    pos = order.map((i) => pos[i]);
  }
  const column = (values) => Float64Array.from(pos, (_, i) => toNum(values[order ? order[i] : i]));
  const list = given.map((s, i) => ({
    ...s, name: s.name ?? (given.length > 1 ? `系列 ${i + 1}` : '数值'), color: s.color ?? colorAt(i), v: column(s.values),
  }));
  const mean = (b) => {
    let sum = 0;
    let k = 0;
    b.lo.forEach((lo, i) => {
      if (Number.isFinite(b.hi[i] - lo)) {
        sum += b.hi[i] - lo;
        k++;
      }
    });
    return k ? sum / k : 0;
  };
  const fan = fanIn.map((b, i) => ({ name: b.name ?? `区间 ${i + 1}`, lo: column(b.lo), hi: column(b.hi) })).sort((a, b) => mean(b) - mean(a));
  const seconds = type === 'time' && pos.some((t) => t % 6e4 !== 0);
  const text = typeof raw[0] === 'string';
  const full = (i) => {
    if (xFmt) return String(xFmt(raw[i]));
    if (type === 'cat' || (type === 'date' && text)) return String(raw[i] ?? '');
    if (type === 'date') return dateText(pos[i]);
    if (type === 'time') return timeText(pos[i], seconds);
    return plainNum(pos[i], pos);
  };
  // 刻度位置不一定有数据点：原始 x 是字符串时，也按同样写法的字符串交给 xFmt
  const onTick = (v) => String(xFmt(type === 'date' && text ? dateText(v).slice(0, raw[0].length) : v));
  return { n: pos.length, type, raw, pos, list, fan, full, onTick, custom: !!xFmt };
}

/** 年份这类整数不加千分位 */
const likeYears = (pos) => pos.every((v) => Number.isInteger(v) && v >= 1900 && v <= 2200);
const plainNum = (v, pos) => (likeYears(pos) ? String(v) : autoNum(v));

/** 横轴标签：从密到疏试，直到互不相碰；都不行就只标两端 */
function xMarks(d, sx, x0, x1, w) {
  const { pos, n, type } = d;
  if (type === 'cat') {
    const texts = pos.map((_, i) => d.full(i));
    const at = pos.map((p) => sx(p));
    const keep = thinLabels(at, texts.map((t) => measure(t)), 0, w, 14);
    const centers = placeLabels(keep.map((i) => ({ x: at[i], w: measure(texts[i]) })), 0, w, 0) ?? keep.map((i) => at[i]);
    return keep.map((i, k) => ({ x: centers[k], at: at[i], text: texts[i] }));
  }
  const [a, b] = [pos[0], pos[n - 1]];
  const whole = type === 'num' && pos.every(Number.isInteger);
  // 首尾标签与绘图区两端对齐，不伸到纵轴刻度下面
  const lo = x0 - 4;
  for (let most = clamp(Math.floor((x1 - x0) / 56), 2, 10); most >= 2; most--) {
    let ticks;
    if (type === 'num') {
      const at = niceTicks(a, b, most, whole);
      const labels = d.custom ? axisLabels(at, d.onTick) : likeYears(pos) ? at.map(String) : axisLabels(at);
      if (most > 3 && !honestLabels(labels)) continue;
      ticks = at.map((t, i) => ({ t, label: labels[i], major: false }));
    } else {
      ticks = timeTicks(a, b, most, type === 'time' ? { offset: BEIJING } : { minUnit: 'day' }).ticks;
      if (d.custom) ticks = ticks.map((t) => ({ t: t.t, label: d.onTick(t.t), major: false }));
    }
    ticks = ticks.filter((t, i) => i === 0 || t.label !== ticks[i - 1].label);
    if (ticks.length < 2) break;
    const centers = placeLabels(ticks.map((t) => ({ x: sx(t.t), w: measure(t.label) })), lo, w, 16);
    if (centers) return ticks.map((t, i) => ({ x: centers[i], at: sx(t.t), text: t.label, major: t.major }));
  }
  const ends = n > 1 ? [0, n - 1] : [0];
  const items = ends.map((i) => ({ x: sx(pos[i]), w: measure(d.full(i)), i }));
  const centers = placeLabels(items, n > 1 ? lo : 0, w, 16);
  const used = centers ? items : items.slice(-1);
  return used.map((m, k) => ({ x: centers ? centers[k] : clamp(m.x, m.w / 2, w - m.w / 2), at: m.x, text: d.full(m.i) }));
}

/** 参考线、区间、标注点：把 x 换算成轴上的位置，去掉无效项 */
function readNotes(d, p) {
  const at = (v) => {
    if (d.type === 'cat') {
      const i = d.raw.findIndex((r) => String(r) === String(v));
      return i >= 0 ? i : NaN;
    }
    return d.type === 'num' ? toNum(v) : parseDay(v);
  };
  const [a, b] = [d.pos[0], d.pos[d.n - 1]];
  const refs = (p.refs ?? []).filter(Boolean);
  const yRefs = refs.map((r) => ({ ...r, y: toNum(r.y) })).filter((r) => Number.isFinite(r.y));
  const xRefs = refs.map((r) => ({ ...r, at: at(r.x) })).filter((r) => r.x !== undefined && r.at >= a && r.at <= b);
  const xBands = [];
  const yBands = [];
  for (const band of (p.ranges ?? []).filter(Boolean)) {
    const [s, e] = [at(band.from), at(band.to)];
    const inX = Number.isFinite(s) && Number.isFinite(e) && Math.min(s, e) <= b && Math.max(s, e) >= a;
    // from/to 落不进横轴范围的数字（如 RSI 的 30~70）按纵向区间处理
    if (band.axis === 'y' || (band.axis !== 'x' && !inX && typeof band.from === 'number')) {
      yBands.push({ ...band, lo: Math.min(band.from, band.to), hi: Math.max(band.from, band.to) });
    } else if (inX) {
      xBands.push({ ...band, lo: clamp(Math.min(s, e), a, b), hi: clamp(Math.max(s, e), a, b) });
    }
  }
  const marks = (p.marks ?? []).filter(Boolean).map((m) => {
    const t = at(m.x);
    const i = nearestIndex(d.pos, t);
    const y = m.y === undefined || m.y === null ? d.list[0]?.v[i] : toNum(m.y);
    return { ...m, at: t, i, y };
  }).filter((m) => m.at >= a && m.at <= b && Number.isFinite(m.y));
  return { yRefs, xRefs, xBands, yBands, marks };
}

/** 参考线文字：名称加数值；名称里已经写了数就不重复 */
const refText = (r, v, fmt) => {
  if (!r.label) return show(v, fmt);
  return r.label && mentions(r.label, v) ? r.label : `${r.label} ${show(v, fmt)}`;
};

function xyLayout(d, p, w, h) {
  const { log, zero, yFmt } = p;
  const notes = readNotes(d, p);
  const usable = (list) => (log ? list.map((v) => (v > 0 ? v : NaN)) : list);
  let [lo, hi] = extent(
    ...d.list.map((s) => usable(s.v)), ...d.fan.flatMap((b) => [usable(b.lo), usable(b.hi)]),
    usable(notes.yRefs.map((r) => r.y)), usable(notes.marks.map((m) => m.y)),
  ) ?? [1, 10];
  if (zero && !log) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }

  const heads = [
    ...notes.xBands.filter((b) => b.label).map((b) => ({ a: b.lo, b: b.hi, text: b.label })),
    ...notes.xRefs.filter((r) => r.label).map((r) => ({ a: r.at, text: d.type === 'num' ? refText(r, r.at, d.custom ? d.onTick : (v) => plainNum(v, d.pos)) : r.label })),
  ];
  const y1 = h - 26 - (p.xLabel ? 16 : 0);

  const pass = (rows) => {
    const y0 = 8 + (p.yLabel ? 18 : 0) + rows * 16;
    const axis = valueAxis(lo, hi, y1 - y0, { log, fmt: yFmt });
    const sy = (log ? scaleLog : scaleLinear)([axis.lo, axis.hi], [y1, y0]);
    const ends = endLabels(d, sy, w);
    const x0 = axis.width + 8;
    const x1 = w - (ends ? ends.width + 14 : 10);
    const pad = d.type === 'cat' && d.n > 1 ? Math.min(24, (x1 - x0) / d.n / 2) : 0;
    const sx = scaleLinear([d.pos[0], d.pos[d.n - 1]], [x0 + pad, x1 - pad]);
    const top = topLabels(heads.map((t) => ({ x: sx(t.a), x2: t.b === undefined ? undefined : sx(t.b), text: t.text })), x0, w);
    return { y0, y1, x0, x1, axis, sy, sx, ends, top };
  };
  let box = pass(heads.length ? 1 : 0);
  if (box.top.rows > 1) box = pass(box.top.rows);
  const px = Float64Array.from(d.pos, (v) => box.sx(v));
  const lines = d.list.map((s) => ({ ...s, y: Float64Array.from(s.v, (v) => box.sy(v)) }));
  return { ...box, ...notes, px, lines, x: xMarks(d, box.sx, box.x0, box.x1, w) };
}

/** 线尾直接标名字：2 到 6 条、宽度够、末值都在且互不相挤时才用 */
function endLabels(d, sy, w) {
  const k = d.list.length;
  if (k < 2 || k > 6 || w < 520 || d.n < 2) return null;
  const items = d.list.map((s) => ({ name: s.name, color: s.color, y: sy(s.v[d.n - 1]), w: measure(s.name) }));
  if (items.some((t) => !Number.isFinite(t.y))) return null;
  const ys = items.map((t) => t.y).sort((a, b) => a - b);
  if (ys.some((y, i) => i && y - ys[i - 1] < 15)) return null;
  const width = Math.ceil(Math.max(...items.map((t) => t.w)));
  return width > Math.min(120, w * 0.2) ? null : { items, width };
}

/** 横向参考线和纵向区间的标签：在左右、上下几个位置里挑压住数据最少的 */
function sideLabels(g, fmt) {
  const placed = [];
  const crowd = (b) => {
    let hits = 0;
    for (const s of g.lines) {
      const from = Math.max(0, nearestIndex(g.px, b.x0) - 1);
      const to = Math.min(g.px.length - 1, nearestIndex(g.px, b.x1) + 1);
      for (let i = from; i < to; i++) {
        const [a, c] = [s.y[i], s.y[i + 1]];
        if (Math.min(a, c) <= b.y1 + 2 && Math.max(a, c) >= b.y0 - 2) hits++;
      }
    }
    return hits / Math.max(1, g.lines.length);
  };
  const place = (text, spots) => {
    const w = measure(text);
    const best = spots(w).map(([x, y], k) => {
      const b = { x0: x, x1: x + w, y0: y, y1: y + 13 };
      const out = b.y0 < g.y0 - 8 || b.y1 > g.y1;
      return { ...b, cost: Math.min(crowd(b), 8) + (placed.some((o) => overlaps(o, b)) ? 100 : 0) + (out ? 50 : 0) + k * 0.4 };
    }).reduce((a, b) => (b.cost < a.cost ? b : a));
    placed.push(best);
    return { text, x: best.x0, y: best.y0 + 10.5 };
  };
  const bands = g.yBands.map((b) => {
    const [top, bottom] = [g.sy(Math.min(b.hi, g.axis.hi)), g.sy(Math.max(b.lo, g.axis.lo))];
    if (!(bottom > top)) return null;
    const at = (w) => [[g.x0 + 6, top + 3], [g.x1 - w - 6, top + 3], [g.x0 + 6, bottom - 16], [g.x1 - w - 6, bottom - 16]];
    return { top, bottom, label: b.label && place(b.label, at) };
  });
  const refs = g.yRefs.map((r) => {
    const y = g.sy(r.y);
    if (!Number.isFinite(y)) return null;
    const at = (w) => [[g.x1 - w, y - 17], [g.x1 - w, y + 4], [g.x0 + 6, y - 17], [g.x0 + 6, y + 4]];
    return { y, label: place(refText(r, r.y, fmt), at) };
  });
  return { bands, refs };
}

/** 买卖等标注：up/buy 在点下方画正三角，down/sell 在点上方画倒三角，其余画圆点 */
function markShape(m, x, y, small) {
  const s = small ? 4.5 : 6.5;
  const fill = `fill:${toneColor(m.tone)}`;
  if (m.tone === 'up' || m.tone === 'buy') return html`<path class="ch-dot" style=${fill} d=${`M${x},${y + 4}l${s},${s * 1.7}h${-2 * s}z`} />`;
  if (m.tone === 'down' || m.tone === 'sell') return html`<path class="ch-dot" style=${fill} d=${`M${x},${y - 4}l${s},${-s * 1.7}h${-2 * s}z`} />`;
  return html`<circle class="ch-dot" style=${fill} cx=${x} cy=${y} r=${small ? 3 : 4} />`;
}

const FAN_STEPS = { 1: [2], 2: [1, 2], 3: [1, 2, 3], 4: [0, 1, 2, 3] };
const fanFill = (i, n) => `var(--q${(FAN_STEPS[n] ?? FAN_STEPS[4])[Math.min(i, 3)]})`;

function XYPlot({ d, p, w, h, label }) {
  const g = xyLayout(d, p, w, h);
  const { px, x0, x1, y0, y1, sx, sy } = g;
  const side = sideLabels(g, p.yFmt);
  const floor = !p.log && g.axis.lo <= 0 && g.axis.hi >= 0 ? sy(0) : y1;
  const paths = g.lines.map((s) => segments(px, s.y));
  const stripTop = y0 - g.top.rows * 16;
  const nBands = g.xBands.filter((b) => b.label).length;
  const topText = (s, k) => s && html`<text key=${`h${k}`} class="ch-t" x=${s.x} y=${stripTop + s.row * 16 + 9}>${s.text}</text>`;

  const labelled = [];
  const marks = g.marks.map((m, k) => {
    const x = sx(m.at);
    const y = sy(m.y);
    const text = m.label ?? '';
    const wide = measure(text);
    const above = m.tone !== 'up' && m.tone !== 'buy';
    const cx = clamp(x, x0 + wide / 2, w - wide / 2);
    const off = m.tone === 'down' || m.tone === 'sell' ? 20 : 10;
    const b = { x0: cx - wide / 2, x1: cx + wide / 2, y0: above ? y - off - 11 : y + 18, y1: above ? y - off + 2 : y + 31 };
    const free = text && g.marks.length <= 40 && b.y0 >= y0 - 10 && b.y1 <= y1 && !labelled.some((o) => overlaps(o, b, 6));
    if (free) labelled.push(b);
    return html`
      <g key=${`m${k}`}>
        ${markShape(m, x, y, g.marks.length > 40)}
        ${free && html`<text class="ch-t ch-t-2 ch-halo" x=${cx} y=${b.y1 - 2} text-anchor="middle">${text}</text>`}
      </g>`;
  });

  const drawing = html`
    <g>
      ${g.xBands.map((b, k) => html`<rect key=${`xb${k}`} class="ch-band" x=${sx(b.lo)} y=${y0} width=${Math.max(1, sx(b.hi) - sx(b.lo))} height=${y1 - y0} />`)}
      ${side.bands.map((b, k) => b && html`<rect key=${`yb${k}`} class="ch-band" x=${x0} y=${b.top} width=${x1 - x0} height=${b.bottom - b.top} />`)}
      ${yAxis({ ticks: g.axis.ticks, labels: g.axis.labels, sy, x0, x1, strong: p.log ? null : 0 })}
      <line class="ch-base" x1=${x0} x2=${x1} y1=${crisp(y1)} y2=${crisp(y1)} />
      ${xAxis({ marks: g.x, y: crisp(y1), tick: d.type !== 'cat' })}
      ${d.fan.map((b, k) => html`<path key=${`f${k}`} style=${`fill:${fanFill(k, d.fan.length)}`} d=${bandPath(px, Array.from(b.lo, (v) => sy(v)), Array.from(b.hi, (v) => sy(v)))} />`)}
      ${g.lines.map((s, k) => s.area && html`<path key=${`a${k}`} class="ch-wash" style=${`fill:${s.color}`} d=${areaPath(paths[k], floor)} />`)}
      ${side.refs.map((r, k) => r && html`<line key=${`r${k}`} class="ch-ref" x1=${x0} x2=${x1} y1=${r.y} y2=${r.y} />`)}
      ${g.xRefs.map((r, k) => {
        const row = r.label ? g.top.spots[nBands + g.xRefs.filter((o) => o.label).indexOf(r)]?.row ?? g.top.rows : g.top.rows;
        return html`<line key=${`v${k}`} class="ch-ref" x1=${sx(r.at)} x2=${sx(r.at)} y1=${stripTop + row * 16} y2=${y1} />`;
      })}
      ${g.lines.map((s, k) => html`<path key=${`l${k}`} class="ch-line" d=${linePath(paths[k])}
        style=${`stroke:${s.color};stroke-width:${s.width ?? 2}`} stroke-dasharray=${s.dash ? '6 4' : undefined} />`)}
      ${g.lines.map((s, k) => paths[k].length === 1 && paths[k][0].length === 2
        && html`<circle key=${`o${k}`} class="ch-dot" style=${`fill:${s.color}`} cx=${paths[k][0][0]} cy=${paths[k][0][1]} r="4" />`)}
      ${marks}
      ${[...side.refs, ...side.bands].map((r, k) => r?.label && html`<text key=${`t${k}`} class="ch-t ch-t-2 ch-halo" x=${r.label.x} y=${r.label.y}>${r.label.text}</text>`)}
      ${g.top.spots.map(topText)}
      ${g.ends?.items.map((t, k) => html`
        <g key=${`e${k}`}>
          <circle class="ch-dot" style=${`fill:${t.color}`} cx=${px[d.n - 1]} cy=${t.y} r="4" />
          <text class="ch-t ch-t-2" x=${px[d.n - 1] + 10} y=${t.y} dy=".35em">${t.name}</text>
        </g>`)}
      ${p.yLabel && html`<text class="ch-t" x="0" y="11">${p.yLabel}</text>`}
      ${p.xLabel && html`<text class="ch-t" x=${x1} y=${h - 3} text-anchor="end">${p.xLabel}</text>`}
    </g>`;

  const mid = d.fan.length ? d.list[0] : null;
  const tip = (i) => {
    const rows = d.list.map((s) => ({ kind: s.dash ? 'dash' : 'line', color: s.color, value: show(s.v[i], p.yFmt), name: s.name }));
    const fan = d.fan.map((b, k) => ({ kind: 'rect', color: fanFill(k, d.fan.length), value: `${show(b.lo[i], p.yFmt)} ~ ${show(b.hi[i], p.yFmt)}`, name: b.name }));
    rows.splice(mid ? 1 : rows.length, 0, ...fan.reverse());
    if (g.yRefs.length <= 3) rows.push(...g.yRefs.filter((r) => r.label).map((r) => ({ kind: 'dash', color: 'var(--ink-3)', value: show(r.y, p.yFmt), name: r.label })));
    const here = [
      ...g.marks.filter((m) => m.i === i).map((m) => m.label),
      ...g.xRefs.filter((r) => nearestIndex(d.pos, r.at) === i).map((r) => r.label),
      ...g.xBands.filter((b) => d.pos[i] >= b.lo && d.pos[i] <= b.hi).map((b) => b.label),
    ].filter(Boolean);
    return { title: d.full(i), rows, note: [...new Set(here)].slice(0, 3).join('、') };
  };

  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${d.n} start=${d.n - 1} snap="x"
      hit=${(x, y) => (y > h ? -1 : nearestIndex(px, x))}
      spot=${(i) => {
        const ys = g.lines.map((s) => s.y[i]).filter(Number.isFinite);
        return { x: px[i], y: ys.length ? Math.min(...ys) : (y0 + y1) / 2 };
      }}
      tip=${tip}
      over=${(i) => html`
        <g>
          <line class="ch-cross" x1=${crisp(px[i])} x2=${crisp(px[i])} y1=${y0} y2=${y1} />
          ${g.lines.map((s, k) => Number.isFinite(s.y[i]) && html`<circle key=${k} class="ch-dot" style=${`fill:${s.color}`} cx=${px[i]} cy=${s.y[i]} r="4" />`)}
        </g>`}>
      ${drawing}
    <//>`;
}

function XYChart({ kind, p, d }) {
  const { height = 260, legend, table, ariaLabel } = p;
  const drawable = (v) => v.some((x) => Number.isFinite(x) && (!p.log || x > 0));
  const empty = !d.n || !(d.list.some((s) => drawable(s.v)) || d.fan.some((b) => drawable(b.lo) && drawable(b.hi)));
  const keys = [
    ...d.list.map((s) => ({ name: s.name, color: s.color, kind: s.dash ? 'dash' : 'line' })),
    ...d.fan.map((b, k) => ({ name: b.name, color: fanFill(k, d.fan.length), kind: 'rect' })).reverse(),
  ];
  const showLegend = !empty && (legend ?? keys.length > 1);

  const tableOf = () => {
    const newest = d.type === 'date' || d.type === 'time';
    const { rows, note } = pickRows(d.n, newest, (i) => [
      d.full(i),
      ...d.list.map((s) => show(s.v[i], p.yFmt)),
      ...d.fan.flatMap((b) => [show(b.lo[i], p.yFmt), show(b.hi[i], p.yFmt)]),
    ]);
    const lines = (p.refs ?? []).filter((r) => r?.label && Number.isFinite(toNum(r.y))).map((r) => refText(r, toNum(r.y), p.yFmt));
    const first = p.xLabel ?? { date: '日期', time: '时间', num: '横轴', cat: '项目' }[d.type];
    return {
      head: [first, ...d.list.map((s) => s.name), ...d.fan.flatMap((b) => [`${b.name} 下沿`, `${b.name} 上沿`])],
      rows,
      note: [lines.length ? `参考线：${lines.join('、')}` : '', note].filter(Boolean).join('。'),
    };
  };

  const label = empty ? '' : [
    ariaLabel, d.fan.length ? '扇形图' : '折线图',
    `${d.full(0)} 至 ${d.full(d.n - 1)}，共 ${d.n} 个点`,
    d.list.map((s) => `${s.name} 末值 ${show(s.v[d.n - 1], p.yFmt)}`).join('，'),
    '左右方向键逐点查看',
  ].filter(Boolean).join('。');

  return html`
    <${Frame} kind=${kind} height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${showLegend && html`<${Legend} items=${keys} />`}>
      ${(w, h) => html`<${XYPlot} d=${d} p=${p} w=${w} h=${h} label=${label} />`}
    <//>`;
}

/**
 * series:[{name,values,color,area,dash,width}]  x:[]  xType:'date'|'time'|'num'|'cat'（不传时按数据判断）
 * refs:[{y,label}|{x,label}]  bands:[{from,to,label,axis:'x'|'y'}]  marks:[{x,y,label,tone}]
 * 其他：yFmt xFmt height=260 log zero legend table xLabel yLabel ariaLabel
 */
export function LineChart(props) {
  const { x, xType, xFmt, series, bands, ...rest } = props;
  const d = readXY({ x, xType, xFmt, series });
  return html`<${XYChart} kind="line" d=${d} p=${{ ...rest, ranges: bands }} />`;
}

/**
 * bands:[{name,lo,hi}] 由宽到窄叠放，同一色相逐级加深；mid 是中位线。
 * series 可再叠加几条普通线（例如累计投入），其余参数同 LineChart。
 */
export function FanChart(props) {
  const { x, xType, xFmt, bands, mid, midName = '中位数', series = [], ...rest } = props;
  const lines = mid?.length ? [{ name: midName, values: mid, color: 'var(--teal)' }, ...series.map((s, i) => ({ ...s, color: s.color ?? colorAt(i + 1) }))] : series;
  const d = readXY({ x, xType, xFmt, series: lines, bands, mid });
  return html`<${XYChart} kind="fan" d=${d} p=${rest} />`;
}

/* ================= 柱形 ================= */

/** 分类标签：单行放得下就单行，中文名折成两到四行，再不行抽稀。日期、序号类只抽稀不折行 */
function catMarks(labels, centers, slot, w) {
  const room = slot - 6;
  const sizes = labels.map((t) => measure(t));
  const as = (i, lines) => ({ i, x: centers[i], at: centers[i], lines });
  const fit = (list) => {
    const wide = list.map((m) => Math.max(...m.lines.map((t) => measure(t))));
    const c = placeLabels(list.map((m, k) => ({ x: m.x, w: wide[k] })), 0, w, 0) ?? list.map((m) => m.x);
    return list.map((m, k) => ({ ...m, x: c[k] }));
  };
  if (Math.max(...sizes) <= room) return { marks: labels.map((t, i) => as(i, [t])), rows: 1 };
  const ordered = labels.filter((t) => /^(第|q|fy|[<>≤≥+−-])?\s*\d/i.test(t)).length >= labels.length * 0.8;
  for (const rows of ordered || labels.length > 40 ? [] : [2, 3, 4]) {
    const wrapped = labels.map((t) => wrapText(t, slot - 3.5, rows, measure));
    if (wrapped.every(Boolean)) return { marks: fit(wrapped.map((l, i) => as(i, l))), rows };
  }
  const longest = Math.min(120, w * 0.3);
  const short = labels.map((t) => ellipsis(t, longest, measure));
  const keep = thinLabels(centers, short.map((t) => measure(t)), 0, w, 14);
  return { marks: fit(keep.map((i) => as(i, [short[i]]))), rows: 1 };
}

/**
 * 竖柱类图的公共排布。每根柱都标得下数值时直接标数、不画纵轴刻度，否则画纵轴。
 * texts 传 null 表示一定用纵轴。
 */
function columnFrame({ labels, lo, hi, texts, fmt, integer, w, h }) {
  const n = labels.length;
  const widest = texts ? Math.max(...texts.map((t) => measure(t, 12, 500))) : Infinity;
  const direct = !!texts && n <= 24 && widest + 6 <= w / n;
  const headroom = 18;
  const build = (rows) => {
    const y1 = h - 12 - rows * 14;
    const axis = direct ? { lo, hi, ticks: [], labels: [], width: 0 } : valueAxis(lo, hi, y1 - 8, { fmt, integer });
    const x0 = direct ? 0 : axis.width + 8;
    const x1 = direct ? w : w - 4;
    const slot = (x1 - x0) / n;
    const centers = labels.map((_, i) => x0 + (i + 0.5) * slot);
    const range = direct ? [y1 - (lo < 0 ? headroom : 0), headroom] : [y1, 8];
    return { x0, x1, y0: 8, y1, slot, centers, axis, sy: scaleLinear([axis.lo, axis.hi], range), cats: catMarks(labels, centers, slot, w), direct };
  };
  const f = build(1);
  return f.cats.rows > 1 ? build(f.cats.rows) : f;
}

const columnAxes = (f, zero) => html`
  <g>
    ${yAxis({ ticks: f.axis.ticks, labels: f.axis.labels, sy: f.sy, x0: f.x0, x1: f.x1, strong: 0 })}
    <line class="ch-base" x1=${f.x0} x2=${f.x1} y1=${crisp(zero)} y2=${crisp(zero)} />
    ${xAxis({ marks: f.cats.marks, y: f.y1, tick: false })}
  </g>`;

const slotAt = (f, n) => (x) => {
  const i = Math.floor((x - f.x0) / f.slot);
  return i >= 0 && i < n ? i : -1;
};

const slotWash = (f) => (i) => html`<rect class="ch-hot" x=${f.x0 + i * f.slot} y=${f.y0 - 6} width=${f.slot} height=${f.y1 - f.y0 + 6} />`;

const thickness = (slot) => Math.max(1, Math.min(24, slot > 12 ? slot * 0.62 : slot - (slot > 4 ? 2 : slot > 2 ? 1 : 0)));

/** 非空且含零的数值范围；全零时给出 [0, 1] */
function withZero(values) {
  const [lo, hi] = extent(values, [0]);
  return lo === hi ? [0, 1] : [lo, hi];
}

/**
 * items:[{label,value,color,hint}]  signed：正负用涨跌色并带 +/−  max：数值轴上限（便于多图同尺度）
 * horizontal 时按行排列，行数多会自动增高。
 */
export function BarChart({ items, horizontal, fmt, height, signed, max, table, ariaLabel }) {
  const rows = (items ?? []).filter(Boolean).map((d) => ({ ...d, label: String(d.label ?? ''), v: toNum(d.value) }));
  const n = rows.length;
  const empty = !rows.some((d) => Number.isFinite(d.v));
  const text = (v) => (signed ? withSign(show(v, fmt), v) : show(v, fmt));
  const fill = (d) => d.color ?? (signed ? (d.v < 0 ? 'var(--fall)' : 'var(--rise)') : 'var(--c1)');
  const tip = (i) => ({ title: rows[i].label, rows: [{ value: text(rows[i].v), name: '', kind: 'rect', color: fill(rows[i]) }], note: rows[i].hint });
  const tableOf = () => {
    const hints = rows.some((d) => d.hint);
    const { rows: body, note } = pickRows(n, false, (i) => [rows[i].label, text(rows[i].v), ...(hints ? [rows[i].hint ?? ''] : [])]);
    return { head: ['项目', '数值', ...(hints ? ['说明'] : [])], rows: body, note };
  };
  const label = [ariaLabel, `${horizontal ? '条形图' : '柱形图'}，${n} 项`, rows.slice(0, 12).map((d) => `${d.label} ${text(d.v)}`).join('，')].filter(Boolean).join('。');
  const strip = table === false ? 0 : 22;
  const total = horizontal ? Math.max(n * 26 + strip, height ?? Math.min(n, 1e3) * 30 + strip) : height ?? 260;
  const Inner = horizontal ? BarRows : BarColumns;
  return html`
    <${Frame} kind=${horizontal ? 'rows' : 'bar'} height=${empty ? height ?? 200 : total} toggle=${table} empty=${empty} tableOf=${tableOf}>
      ${(w, h) => html`<${Inner} ...${{ rows, n, w, h, text, fill, tip, fmt, max: toNum(max), label }} />`}
    <//>`;
}

function BarColumns({ rows, n, w, h, text, fill, tip, fmt, max, label }) {
  let [lo, hi] = withZero(rows.map((d) => d.v));
  if (max > hi) hi = max;
  const texts = rows.map((d) => text(d.v));
  const f = columnFrame({ labels: rows.map((d) => d.label), lo, hi, texts, fmt, w, h });
  const zero = f.sy(0);
  const bw = thickness(f.slot);
  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${n} hit=${slotAt(f, n)} tip=${tip} under=${slotWash(f)}
      spot=${(i) => ({ x: f.centers[i] + bw / 2, y: Number.isFinite(rows[i].v) ? f.sy(rows[i].v) : zero })}>
      <g>
        ${columnAxes(f, zero)}
        ${rows.map((d, i) => {
          if (!Number.isFinite(d.v)) return null;
          const y = f.sy(d.v);
          return html`
            <g key=${i}>
              ${d.v !== 0 && html`<path style=${`fill:${fill(d)}`} d=${columnPath(f.centers[i] - bw / 2, bw, zero, y)} />`}
              ${f.direct && html`<text class="ch-v" x=${f.centers[i]} y=${d.v < 0 ? y + 15 : y - 6} text-anchor="middle">${texts[i]}</text>`}
            </g>`;
        })}
      </g>
    <//>`;
}

function BarRows({ rows, n, w, h, text, fill, tip, max, label }) {
  const texts = rows.map((d) => text(d.v));
  const sizes = texts.map((t) => measure(t, 12, 500));
  const side = (test) => Math.max(0, ...sizes.filter((_, i) => test(rows[i].v)));
  const negative = rows.some((d) => d.v < 0);
  const right = Math.ceil(side((v) => !(v < 0))) + 8;
  const left = negative ? Math.ceil(side((v) => v < 0)) + 8 : 0;
  const wanted = Math.max(...rows.map((d) => measure(d.label, 13)));
  const col = Math.min(Math.ceil(wanted), Math.max(w * 0.3, w - left - right - 150));
  let [lo, hi] = withZero(rows.map((d) => d.v));
  if (max > hi) hi = max;
  const x0 = col + (col ? 12 : 0) + left;
  const x1 = Math.max(x0 + 20, w - right);
  const sx = scaleLinear([lo, hi], [x0, x1]);
  const zero = sx(0);
  const rowH = clamp(h / n, 24, 44);
  const thick = Math.min(18, rowH - 12);
  const mid = (i) => (i + 0.5) * rowH;
  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${n} keys="y" tip=${tip}
      hit=${(x, y) => (y >= 0 && y < n * rowH ? Math.floor(y / rowH) : -1)}
      spot=${(i) => ({ x: Number.isFinite(rows[i].v) ? sx(rows[i].v) : zero, y: mid(i) })}
      under=${(i) => html`<rect class="ch-hot" x="0" y=${i * rowH} width=${w} height=${rowH} />`}>
      <g>
        ${rows.map((d, i) => {
          const x = Number.isFinite(d.v) ? sx(d.v) : zero;
          const y = mid(i);
          return html`
            <g key=${i}>
              <text class="ch-t ch-t-row" x="0" y=${y} dy=".35em">${ellipsis(d.label, col, (t) => measure(t, 13))}</text>
              ${d.v !== 0 && x !== zero && html`<path style=${`fill:${fill(d)}`} d=${rowPath(y - thick / 2, thick, zero, x)} />`}
              <text class="ch-v" x=${d.v < 0 ? x - 6 : x + 6} y=${y} dy=".35em" text-anchor=${d.v < 0 ? 'end' : 'start'}>${texts[i]}</text>
            </g>`;
        })}
        <line class="ch-base" x1=${crisp(zero)} x2=${crisp(zero)} y1="0" y2=${n * rowH} />
      </g>
    <//>`;
}

/** labels:[]  series:[{name,values,color}]  stacked：堆叠，正负分别向两侧累加 */
export function GroupedBars({ labels, series, stacked, fmt, height = 260, legend, table, ariaLabel }) {
  const names = Array.from(labels ?? [], (t) => String(t ?? ''));
  const n = names.length;
  const list = (series ?? []).filter((s) => s?.values).map((s, i) => ({
    name: s.name ?? `系列 ${i + 1}`, color: s.color ?? colorAt(i), v: names.map((_, j) => toNum(s.values[j])),
  }));
  const empty = !n || !list.some((s) => s.v.some(Number.isFinite));
  const sum = (j) => {
    const have = list.map((s) => s.v[j]).filter(Number.isFinite);
    return have.length ? have.reduce((a, b) => a + b, 0) : NaN;
  };
  const totals = stacked && list.length > 1;
  const tip = (j) => ({
    title: names[j],
    rows: [
      ...list.map((s) => ({ kind: 'rect', color: s.color, value: show(s.v[j], fmt), name: s.name })),
      ...(totals ? [{ value: show(sum(j), fmt), name: '合计' }] : []),
    ],
  });
  const tableOf = () => {
    const { rows, note } = pickRows(n, false, (j) => [names[j], ...list.map((s) => show(s.v[j], fmt)), ...(totals ? [show(sum(j), fmt)] : [])]);
    return { head: ['项目', ...list.map((s) => s.name), ...(totals ? ['合计'] : [])], rows, note };
  };
  const label = [ariaLabel, `${stacked ? '堆叠' : '分组'}柱形图，${n} 组：${list.map((s) => s.name).join('、')}`, n ? `最后一组 ${names[n - 1]}：${list.map((s) => `${s.name} ${show(s.v[n - 1], fmt)}`).join('，')}` : ''].filter(Boolean).join('。');
  return html`
    <${Frame} kind="bars" height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && (legend ?? list.length > 1) && html`<${Legend} items=${list.map((s) => ({ name: s.name, color: s.color, kind: 'rect' }))} />`}>
      ${(w, h) => html`<${GroupedPlot} ...${{ names, n, list, stacked, fmt, w, h, tip, label }} />`}
    <//>`;
}

function GroupedPlot({ names, n, list, stacked, fmt, w, h, tip, label }) {
  // 堆叠图先算出每段的起止值
  const piles = names.map((_, j) => {
    let up = 0;
    let down = 0;
    const parts = list.map((s) => {
      const v = s.v[j];
      if (!Number.isFinite(v) || v === 0) return null;
      if (!stacked) return { a: 0, b: v };
      const a = v > 0 ? up : down;
      if (v > 0) up += v;
      else down += v;
      return { a, b: a + v };
    });
    return { parts, up, down };
  });
  const [lo, hi] = withZero(piles.flatMap((p) => p.parts.flatMap((q) => (q ? [q.a, q.b] : []))));
  const f = columnFrame({ labels: names, lo, hi, texts: null, fmt, w, h });
  const zero = f.sy(0);
  const k = stacked ? 1 : list.length;
  const gap = f.slot / k > 6 ? 2 : f.slot / k > 3 ? 1 : 0;
  const bw = k === 1 ? thickness(f.slot) : clamp((f.slot * 0.76 - gap * (k - 1)) / k, 1, 24);
  const span = bw * k + gap * (k - 1);

  const bars = piles.map((p, j) => {
    const left = f.centers[j] - span / 2;
    if (!stacked) return p.parts.map((q, i) => q && html`<path key=${i} style=${`fill:${list[i].color}`} d=${columnPath(left + i * (bw + gap), bw, zero, f.sy(q.b))} />`);
    return p.parts.map((q, i) => {
      if (!q) return null;
      const last = q.b === (q.b > 0 ? p.up : p.down);
      const y = f.sy(q.b);
      const base = f.sy(q.a);
      if (last) return html`<path key=${i} style=${`fill:${list[i].color}`} d=${columnPath(left, bw, base, y)} />`;
      // 段与段之间留 2px 底色；段太薄时保住至少 1px
      const cut = Math.min(2, Math.max(0, Math.abs(base - y) - 1));
      return html`<path key=${i} style=${`fill:${list[i].color}`} d=${columnPath(left, bw, base, q.b > 0 ? y + cut : y - cut, 0)} />`;
    });
  });

  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${n} hit=${slotAt(f, n)} tip=${tip} under=${slotWash(f)}
      spot=${(j) => ({ x: f.centers[j] + span / 2, y: Math.min(zero, ...piles[j].parts.map((q) => (q ? f.sy(q.b) : zero))) })}>
      <g>${columnAxes(f, zero)}${bars}</g>
    <//>`;
}

/**
 * items:[{label,value,total}]  total 项从零画起；它没有 value 时取累计值。
 * 增减默认用两种分类色；signed=true 时改用涨跌色（仅限真正的涨跌归因）。
 */
export function Waterfall({ items, fmt, height = 280, signed, table, ariaLabel }) {
  let acc = 0;
  const rows = (items ?? []).filter(Boolean).map((d) => {
    const v = toNum(d.value);
    const from = d.total ? 0 : acc;
    if (d.total) acc = Number.isFinite(v) ? v : acc;
    else if (Number.isFinite(v)) acc += v;
    return { label: String(d.label ?? ''), hint: d.hint, total: !!d.total, color: d.color, from, to: acc, v: d.total ? acc : v };
  });
  const n = rows.length;
  const empty = !rows.some((d) => Number.isFinite(d.v));
  const text = (d) => (d.total ? show(d.v, fmt) : withSign(show(d.v, fmt), d.v));
  const [plus, minus] = signed ? ['var(--rise)', 'var(--fall)'] : ['var(--c1)', 'var(--c2)'];
  const fill = (d) => d.color ?? (d.total ? 'var(--ink-3)' : d.v < 0 ? minus : plus);
  const tip = (i) => {
    const d = rows[i];
    const out = [{ kind: 'rect', color: fill(d), value: text(d), name: d.total ? '合计' : d.v < 0 ? '减少' : '增加' }];
    if (!d.total) out.push({ value: show(d.to, fmt), name: '累计' });
    return { title: d.label, rows: out, note: d.hint };
  };
  const tableOf = () => {
    const { rows: body, note } = pickRows(n, false, (i) => [rows[i].label, text(rows[i]), show(rows[i].to, fmt)]);
    return { head: ['项目', '变动', '累计'], rows: body, note };
  };
  const keys = [{ name: '增加', color: plus, kind: 'rect' }, { name: '减少', color: minus, kind: 'rect' }, { name: '合计', color: 'var(--ink-3)', kind: 'rect' }];
  const has = [rows.some((d) => !d.total && d.v > 0), rows.some((d) => !d.total && d.v < 0), rows.some((d) => d.total)];
  const label = [ariaLabel, `瀑布图，${n} 项`, rows.map((d) => `${d.label} ${text(d)}`).join('，')].filter(Boolean).join('。');
  return html`
    <${Frame} kind="waterfall" height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && html`<${Legend} items=${keys.filter((_, i) => has[i])} />`}>
      ${(w, h) => html`<${WaterfallPlot} ...${{ rows, n, w, h, text, fill, tip, fmt, label }} />`}
    <//>`;
}

function WaterfallPlot({ rows, n, w, h, text, fill, tip, fmt, label }) {
  const [lo, hi] = withZero(rows.flatMap((d) => [d.from, d.to]));
  const texts = rows.map(text);
  const f = columnFrame({ labels: rows.map((d) => d.label), lo, hi, texts, fmt, w, h });
  const zero = f.sy(0);
  const bw = thickness(f.slot);
  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${n} hit=${slotAt(f, n)} tip=${tip} under=${slotWash(f)}
      spot=${(i) => ({ x: f.centers[i] + bw / 2, y: f.sy(Math.max(rows[i].from, rows[i].to)) })}>
      <g>
        ${columnAxes(f, zero)}
        ${rows.slice(0, -1).map((d, i) => {
          const y = crisp(f.sy(d.to));
          return html`<line key=${`c${i}`} class="ch-link" x1=${f.centers[i] + bw / 2} x2=${f.centers[i + 1] - bw / 2} y1=${y} y2=${y} />`;
        })}
        ${rows.map((d, i) => {
          if (!Number.isFinite(d.v)) return null;
          const [a, b] = [f.sy(d.from), f.sy(d.to)];
          const down = d.to < d.from;
          return html`
            <g key=${i}>
              ${d.from !== d.to && html`<path style=${`fill:${fill(d)}`} d=${columnPath(f.centers[i] - bw / 2, bw, a, b)} />`}
              ${f.direct && html`<text class="ch-v" x=${f.centers[i]} y=${down ? Math.max(a, b) + 15 : Math.min(a, b) - 6} text-anchor="middle">${texts[i]}</text>`}
            </g>`;
        })}
      </g>
    <//>`;
}

/**
 * values:[]  bins：箱数，或现成的 [{lo,hi,n}]  refs:[{x,label}]
 * split：在该值处分成左右两色；colors:[左,右] 可改（默认橙、青）。
 */
export function Histogram({ values, bins, fmt, height = 240, refs, split, colors = ['var(--c2)', 'var(--c1)'], legend, splitNames, table, ariaLabel }) {
  const list = Array.isArray(bins) ? bins : makeBins(values, { bins: toNum(bins), split: toNum(split) });
  const total = list.reduce((s, b) => s + b.n, 0);
  const empty = !list.length || !total;
  const cut = toNum(split);
  const range = (b) => (b.openLo ? `≤ ${show(b.hi, fmt)}` : b.openHi ? `≥ ${show(b.lo, fmt)}` : `${show(b.lo, fmt)} ~ ${show(b.hi, fmt)}`);
  const share = (b) => `${((b.n / total) * 100).toFixed(1)}%`;
  const fill = (b) => (Number.isFinite(cut) && (b.lo + b.hi) / 2 < cut ? colors[0] : colors[1]);
  const tip = (i) => ({ title: range(list[i]), rows: [{ kind: 'rect', color: fill(list[i]), value: String(list[i].n), name: `个，占 ${share(list[i])}`, say: `${list[i].n} 个，占 ${share(list[i])}` }] });
  const tableOf = () => {
    const { rows, note } = pickRows(list.length, false, (i) => [range(list[i]), String(list[i].n), share(list[i])]);
    return { head: ['区间', '个数', '占比'], rows, note };
  };
  const keys = splitNames?.length === 2 ? splitNames.map((name, i) => ({ name, color: colors[i], kind: 'rect' })) : null;
  const label = empty ? '' : [ariaLabel, `直方图，${total} 个值，${range(list[0])} 到 ${range(list.at(-1))}`, `最多的区间是 ${range(list.reduce((a, b) => (b.n > a.n ? b : a)))}`].filter(Boolean).join('。');
  return html`
    <${Frame} kind="hist" height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && keys && legend !== false && html`<${Legend} items=${keys} />`}>
      ${(w, h) => html`<${HistogramPlot} ...${{ list, refs, fmt, w, h, fill, tip, label }} />`}
    <//>`;
}

function HistogramPlot({ list, refs, fmt, w, h, fill, tip, label }) {
  const n = list.length;
  const lo = list[0].lo;
  const hi = list[n - 1].hi;
  const lines = (refs ?? []).filter(Boolean).map((r) => ({ ...r, at: clamp(toNum(r.x), lo, hi) })).filter((r) => Number.isFinite(r.at));
  const y1 = h - 26;
  const pass = (rows) => {
    const y0 = 8 + rows * 16;
    const axis = valueAxis(0, Math.max(...list.map((b) => b.n)), y1 - y0, { integer: true });
    const x0 = axis.width + 8;
    const x1 = w - 10;
    const sx = scaleLinear([lo, hi], [x0, x1]);
    return { y0, x0, x1, sx, axis, sy: scaleLinear([axis.lo, axis.hi], [y1, y0]), top: topLabels(lines.map((r) => ({ x: sx(r.at), text: refText(r, toNum(r.x), fmt) })), x0, w) };
  };
  let g = pass(lines.length ? 1 : 0);
  if (g.top.rows > 1) g = pass(g.top.rows);
  const { sx, sy, x0, x1, y0 } = g;
  const strip = y0 - g.top.rows * 16;

  let marks = [];
  for (let most = clamp(Math.floor((x1 - x0) / 64), 2, 10); most >= 1 && !marks.length; most--) {
    const ticks = niceTicks(lo, hi, most);
    const labels = axisLabels(ticks, fmt);
    const centers = (most < 3 || honestLabels(labels)) && placeLabels(ticks.map((t, i) => ({ x: sx(t), w: measure(labels[i]) })), 0, w, 14);
    if (centers) marks = ticks.map((t, i) => ({ x: centers[i], at: sx(t), text: labels[i] }));
  }
  const edge = (b) => {
    const [a, c] = [sx(b.lo), sx(b.hi)];
    const gap = c - a > 6 ? 2 : c - a > 3 ? 1 : 0;
    return [a + gap / 2, Math.max(1, c - a - gap)];
  };
  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${n} tip=${tip}
      hit=${(x) => (x < x0 || x > x1 ? -1 : clamp(Math.floor(((x - x0) / (x1 - x0)) * n), 0, n - 1))}
      spot=${(i) => ({ x: sx(list[i].hi), y: sy(list[i].n) })}
      under=${(i) => html`<rect class="ch-hot" x=${sx(list[i].lo)} y=${y0} width=${sx(list[i].hi) - sx(list[i].lo)} height=${y1 - y0} />`}>
      <g>
        ${yAxis({ ticks: g.axis.ticks, labels: g.axis.labels, sy, x0, x1, strong: 0 })}
        ${list.map((b, i) => b.n > 0 && html`<path key=${i} style=${`fill:${fill(b)}`} d=${columnPath(edge(b)[0], edge(b)[1], y1, Math.min(y1 - 1, sy(b.n)), 3)} />`)}
        ${list.map((b, i) => (b.openLo || b.openHi) && html`
          <text key=${`o${i}`} class="ch-t ch-t-2 ch-halo" x=${b.openLo ? x0 + 2 : x1 - 1} y=${Math.min(y1 - 1, sy(b.n)) - 6} text-anchor=${b.openLo ? 'start' : 'end'}>
            ${b.openLo ? `≤ ${show(b.hi, fmt)}` : `≥ ${show(b.lo, fmt)}`}
          </text>`)}
        <line class="ch-base" x1=${x0} x2=${x1} y1=${crisp(y1)} y2=${crisp(y1)} />
        ${xAxis({ marks, y: crisp(y1) })}
        ${lines.map((r, k) => html`<line key=${`r${k}`} class="ch-ref" x1=${sx(r.at)} x2=${sx(r.at)} y1=${strip + (g.top.spots[k]?.row ?? g.top.rows) * 16} y2=${y1} />`)}
        ${g.top.spots.map((s, k) => s && html`<text key=${`t${k}`} class="ch-t ch-t-2" x=${s.x} y=${strip + s.row * 16 + 9}>${s.text}</text>`)}
      </g>
    <//>`;
}

/* ================= 占比条 ================= */

/** 超过 7 项时保留最大的 6 项（原顺序不变），其余并成"其他" */
function foldTail(rows) {
  if (rows.length <= 7) return rows;
  const keep = new Set([...rows].sort((a, b) => b.v - a.v).slice(0, 6));
  const rest = rows.filter((d) => !keep.has(d));
  return [
    ...rows.filter((d) => keep.has(d)),
    { label: '其他', v: rest.reduce((s, d) => s + Math.max(0, d.v || 0), 0), color: 'var(--c-rest)', count: rest.length },
  ];
}

const onFill = (color) => {
  const m = /--(c[1-8]|c-rest)\b/.exec(color);
  return m ? `var(--ch-on-${m[1]}, var(--ch-on-fill))` : 'var(--ch-on-fill)';
};

/** items:[{label,value,color,hint}]  块里印占比，图例列出数值；负数和零不占宽度，但仍列在图例和表格里 */
export function ShareBar({ items, fmt, table, ariaLabel }) {
  const all = (items ?? []).filter(Boolean).map((d) => ({ ...d, label: String(d.label ?? ''), v: toNum(d.value) }));
  const rows = foldTail(all).map((d, i) => ({ ...d, color: d.color ?? colorAt(i) }));
  const total = all.reduce((s, d) => s + Math.max(0, d.v || 0), 0);
  const empty = !(total > 0);
  const share = (d) => Math.max(0, d.v || 0) / total;
  const pct = (d, dp = 1) => (d.v > 0 ? `${(share(d) * 100).toFixed(dp)}%` : '0%');
  const tableOf = () => {
    const { rows: body, note } = pickRows(all.length, false, (i) => [all[i].label, show(all[i].v, fmt), pct(all[i], 2)]);
    return { head: ['项目', '数值', '占比'], rows: body, note };
  };
  const label = [ariaLabel, `占比条，${rows.length} 部分`, rows.map((d) => `${d.label} ${pct(d)}`).join('，')].filter(Boolean).join('。');
  const foot = !empty && html`
    <ul class="ch-share-legend">
      ${rows.map((d, i) => html`<li key=${i}><${Key} color=${d.color} /><span>${d.label}</span><b>${fmt ? show(d.v, fmt) : pct(d)}</b></li>`)}
    </ul>`;
  return html`
    <${Frame} kind="share" auto=${() => 28} foot=${foot} toggle=${table} empty=${empty} tableOf=${tableOf}>
      ${(w) => html`<${SharePlot} ...${{ parts: rows.filter((d) => d.v > 0), share, pct, fmt, w, label }} />`}
    <//>`;
}

function SharePlot({ parts, share, pct, fmt, w, label }) {
  // 每块至少 3px，剩下的宽度按比例分
  const room = Math.max(0, w - 2 * (parts.length - 1));
  const tiny = (d) => share(d) * room < 3;
  const rest = room - parts.filter(tiny).length * 3;
  const sum = parts.reduce((s, d) => s + (tiny(d) ? 0 : share(d)), 0);
  let x = 0;
  const blocks = parts.map((d) => {
    const b = { ...d, x, w: tiny(d) ? 3 : (share(d) / sum) * rest };
    x += b.w + 2;
    return b;
  });
  const tip = (i) => {
    const b = blocks[i];
    return {
      title: b.label, note: b.count ? `${b.count} 项合并` : b.hint,
      rows: [{ kind: 'rect', color: b.color, value: pct(b), name: fmt ? show(b.v, fmt) : '' }],
    };
  };
  return html`
    <${Plot} w=${w} h=${28} label=${label} count=${blocks.length} tip=${tip}
      hit=${(px) => blocks.findIndex((b) => px >= b.x - 1 && px < b.x + b.w + 1)}
      spot=${(i) => ({ x: blocks[i].x + blocks[i].w / 2, y: 14 })}
      over=${(i) => html`<rect class="ch-outline" x=${blocks[i].x + 1} y="1" width=${Math.max(1, blocks[i].w - 2)} height="26" rx="3" />`}>
      <g>
        ${blocks.map((b, i) => {
          const text = `${Math.round(share(b) * 100)}%`;
          return html`
            <g key=${i}>
              <rect x=${b.x} width=${b.w} height="28" rx=${Math.min(4, b.w / 2)} style=${`fill:${b.color}`} />
              ${b.w >= measure(text, 13, 600) + 16 && html`<text class="ch-on" x=${b.x + 8} y="14" dy=".36em" style=${`fill:${onFill(b.color)}`}>${text}</text>`}
            </g>`;
        })}
      </g>
    <//>`;
}

/* ================= 热力图 ================= */

/** 色阶范围。没给 min/max 时：div 以零对称；updown 和 seq 遇到极端值收到 1.5 倍 90 分位，免得其余格子全发白 */
function heatRange(all, scale, min, max) {
  const [lo, hi] = extent(all) ?? [0, 1];
  const [a, b] = [toNum(min), toNum(max)];
  if (scale === 'seq') {
    const sorted = all.filter(Number.isFinite).sort((p, q) => p - q);
    const q = quantileSorted(sorted, 0.9);
    const far = !Number.isFinite(b) && lo >= 0 && q > 0 && hi > 4 * q;
    return { lo: Number.isFinite(a) ? a : lo, hi: Number.isFinite(b) ? b : far ? 1.5 * q : hi, cutHi: far };
  }
  if (Number.isFinite(a) && Number.isFinite(b) && a * b > 0) return { lo: a, hi: b, mid: (a + b) / 2 };
  const given = Math.max(Number.isFinite(a) ? Math.abs(a) : 0, Number.isFinite(b) ? Math.abs(b) : 0);
  let m = given || Math.max(Math.abs(lo), Math.abs(hi));
  if (!given && scale === 'updown') {
    const q = quantileSorted(all.filter(Number.isFinite).map(Math.abs).sort((p, r) => p - r), 0.9);
    m = niceCeil(q > 0 && m > 2.5 * q ? 1.5 * q : m);
  }
  return { lo: -m, hi: m, mid: 0, cutLo: lo < -m, cutHi: hi > m };
}

const heatPos = (v, r, scale) => {
  if (!Number.isFinite(v)) return NaN;
  if (scale === 'seq') return r.hi > r.lo ? (v - r.lo) / (r.hi - r.lo) : 0.5;
  const half = (r.hi - r.lo) / 2;
  return half > 0 ? (v - r.mid) / half : 0;
};

function heatLegend(scale, r, text) {
  const steps = scale === 'seq' ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [-1, -0.66, -0.33, 0, 0.33, 0.66, 1];
  return html`<${ScaleLegend} fills=${steps.map((t) => rampColor(scale, t).fill)}
    lo=${`${r.cutLo ? '≤ ' : ''}${text(r.lo)}`} hi=${`${r.cutHi ? '≥ ' : ''}${text(r.hi)}`} />`;
}

/**
 * rows:[] cols:[] values:[[]]  scale:'seq' 单色深浅 | 'div' 青—灰—橙 | 'updown' 跌—灰—涨
 * 格子放得下时才印数值（showValues=false 强制不印）；onCell(r,c) 点格子或回车触发。
 */
export function Heatmap({ rows, cols, values, fmt, scale, min, max, onCell, cellH, showValues, legend, table, ariaLabel }) {
  const R = Array.from(rows ?? [], (t) => String(t ?? ''));
  const C = Array.from(cols ?? [], (t) => String(t ?? ''));
  const cells = R.map((_, r) => C.map((__, c) => toNum(values?.[r]?.[c])));
  const flat = cells.flat();
  const empty = !flat.some(Number.isFinite);
  const kind = scale ?? (flat.some((v) => v < 0) ? 'div' : 'seq');
  const range = heatRange(flat, kind, min, max);
  const text = (v) => (kind === 'updown' ? withSign(show(v, fmt), v) : show(v, fmt));
  const layout = (w) => heatLayout(R, C, flat, text, w, cellH, showValues);
  const tableOf = () => {
    const { rows: body, note } = pickRows(R.length, false, (r) => [R[r], ...cells[r].map(text)]);
    return { head: ['', ...C], rows: body, note };
  };
  const label = [ariaLabel, `热力图，${R.length} 行 ${C.length} 列`, `色阶 ${text(range.lo)} 到 ${text(range.hi)}`, `方向键移动${onCell ? '，回车选中' : ''}`].join('。').replace(/^。/, '');
  return html`
    <${Frame} kind="heat" height=${140} auto=${empty ? undefined : (w) => layout(w).height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && legend !== false && heatLegend(kind, range, text)}>
      ${(w) => html`<${HeatPlot} ...${{ R, C, cells, kind, range, text, w, g: layout(w), onCell, label }} />`}
    <//>`;
}

function heatLayout(R, C, flat, text, w, cellH, showValues) {
  const rowW = R.length ? Math.min(Math.ceil(Math.max(...R.map((t) => measure(t)))), w * 0.32) : 0;
  const x0 = rowW ? rowW + 10 : 0;
  const cw = Math.max(1, Math.min(128, (w - x0) / Math.max(1, C.length)));
  const ch = cellH ?? clamp(Math.round(cw * 0.66), 24, 32);
  const gap = Math.min(cw, ch) >= 14 ? 2 : Math.min(cw, ch) >= 5 ? 1 : 0;

  // 列名依次尝试：一行横排 → 抽稀（日期、序号）→ 折两行 → 竖排（中文直排，西文旋转）
  const sizes = C.map((t) => measure(t));
  const widest = Math.max(0, ...sizes);
  const centers = C.map((_, c) => x0 + (c + 0.5) * cw);
  let head = { mode: 'flat', h: 20, items: C.map((t, c) => ({ c, lines: [t] })) };
  if (widest > cw - 4) {
    const wrapped = C.map((t) => wrapText(t, cw - 4, 2, measure));
    // 竖排时数字不能拆开（10 月拆成 1、0），放不下就抽稀
    const splits = C.some((t) => pieces(t).some((q) => /^\d+$/.test(q) && measure(q) > cw - 2));
    if (splits || C.every((t) => /\d/.test(t))) {
      const keep = thinLabels(centers, sizes, 0, w, 6);
      const at = placeLabels(keep.map((c) => ({ x: centers[c], w: sizes[c] })), 0, w, 0);
      head.items = keep.map((c, k) => ({ c, x: at?.[k], lines: [C[c]] }));
    } else if (wrapped.every(Boolean)) {
      head = { mode: 'flat', h: 34, items: wrapped.map((lines, c) => ({ c, lines })) };
    } else if (cw >= 12) {
      const items = C.map((t, c) => {
        const name = ellipsis(t, 78, measure);
        const lines = pieces(name).flatMap((q) => (measure(q) <= cw - 2 ? [q] : [...q])).filter((q) => q.trim());
        return { c, text: name, lines: cjk.test(name) ? lines : null };
      });
      const tall = Math.max(...items.map((m) => (m.lines ? m.lines.length * 13 : measure(m.text))));
      head = { mode: 'tall', h: Math.ceil(tall) + 8, items };
    } else {
      head = { mode: 'flat', h: 0, items: [] };
    }
  }
  const shown = showValues !== false && ch >= 18 && Math.max(0, ...flat.filter(Number.isFinite).map((v) => measure(text(v), 12, 500))) + 8 <= cw;
  return { rowW, x0, cw, ch, gap, centers, head, shown, height: Math.ceil(head.h + R.length * ch + 2) };
}

function HeatPlot({ R, C, cells, kind, range, text, w, g, onCell, label }) {
  const nc = C.length;
  const { x0, cw, ch, gap, head } = g;
  const xOf = (c) => x0 + c * cw;
  const yOf = (r) => head.h + r * ch;
  const headText = (m, cls) => {
    const x = m.x ?? g.centers[m.c];
    if (head.mode === 'flat') return m.lines.map((t, k) => html`<text key=${k} class=${cls} x=${x} y=${head.h - 7 - (m.lines.length - 1 - k) * 14} text-anchor="middle">${t}</text>`);
    if (!m.lines) return html`<text class=${cls} transform=${`translate(${x + 4},${head.h - 6}) rotate(-90)`}>${m.text}</text>`;
    return m.lines.map((t, k) => html`<text key=${k} class=${cls} x=${x} y=${head.h - 7 - (m.lines.length - 1 - k) * 13} text-anchor="middle">${t}</text>`);
  };
  const rowText = (r, cls) => html`<text class=${cls} x=${g.rowW} y=${yOf(r) + ch / 2} dy=".35em" text-anchor="end">${ellipsis(R[r], g.rowW, measure)}</text>`;
  const size = [Math.max(0.5, cw - gap), Math.max(0.5, ch - gap)];

  const drawing = html`
    <g>
      ${head.items.map((m) => html`<g key=${`c${m.c}`}>${headText(m, 'ch-t')}</g>`)}
      ${R.map((_, r) => html`
        <g key=${r}>
          ${g.rowW > 0 && rowText(r, 'ch-t')}
          ${cells[r].map((v, c) => {
            const k = rampColor(kind, heatPos(v, range, kind));
            return html`<rect key=${c} x=${xOf(c) + gap / 2} y=${yOf(r) + gap / 2} width=${size[0]} height=${size[1]} rx=${gap === 2 ? 2 : 0} style=${`fill:${k.fill}`} />`;
          })}
          ${g.shown && cells[r].map((v, c) => Number.isFinite(v) && html`
            <text key=${c} class="ch-cell" x=${xOf(c) + cw / 2} y=${yOf(r) + ch / 2} dy=".35em" text-anchor="middle"
              style=${`fill:${rampColor(kind, heatPos(v, range, kind)).ink}`}>${text(v)}</text>`)}
        </g>`)}
    </g>`;

  return html`
    <${Plot} w=${w} h=${g.height} label=${label} count=${R.length * nc} keys="xy"
      hit=${(x, y) => {
        const c = Math.floor((x - x0) / cw);
        const r = Math.floor((y - head.h) / ch);
        return c >= 0 && c < nc && r >= 0 && r < R.length ? r * nc + c : -1;
      }}
      step=${(i, key) => {
        const [r, c] = [Math.floor(i / nc), i % nc];
        if (key === 'ArrowLeft') return r * nc + Math.max(0, c - 1);
        if (key === 'ArrowRight') return r * nc + Math.min(nc - 1, c + 1);
        return clamp(r + (key === 'ArrowDown' ? 1 : -1), 0, R.length - 1) * nc + c;
      }}
      spot=${(i) => ({ x: xOf((i % nc) + 1), y: yOf(Math.floor(i / nc)) + ch / 2 })}
      tip=${(i) => {
        const [r, c] = [Math.floor(i / nc), i % nc];
        const k = rampColor(kind, heatPos(cells[r][c], range, kind));
        return { title: `${R[r]} × ${C[c]}`, rows: [{ kind: 'rect', color: k.fill, value: text(cells[r][c]), name: '' }] };
      }}
      onPick=${onCell && ((i) => onCell(Math.floor(i / nc), i % nc))}
      over=${(i) => {
        const [r, c] = [Math.floor(i / nc), i % nc];
        const m = head.items.find((q) => q.c === c);
        return html`
          <g>
            <rect class="ch-outline" x=${xOf(c) + gap / 2 + 1} y=${yOf(r) + gap / 2 + 1} width=${Math.max(1, size[0] - 2)} height=${Math.max(1, size[1] - 2)} rx="1" />
            ${m && headText(m, 'ch-t ch-t-on')}
            ${g.rowW > 0 && rowText(r, 'ch-t ch-t-on')}
          </g>`;
      }}>
      ${drawing}
    <//>`;
}

/* ================= 矩形树图 ================= */

const signedPct = (v) => (Number.isFinite(v) ? withSign(`${(Math.abs(v) * 100).toFixed(2)}%`, v) : '—');

/**
 * items:[{id,label,value,change,group,hint}]  面积 = value，颜色 = change（小数）按涨跌色阶。
 * range 可固定色阶两端（如 0.03）；onClick(item) 点击或回车触发。
 */
export function Treemap({ items, height = 360, fmt, onClick, range, legend, table, ariaLabel }) {
  const all = (items ?? []).filter(Boolean);
  const change = all.map((d) => toNum(d.change));
  const coloured = change.some(Number.isFinite);
  const empty = !all.some((d) => toNum(d.value) > 0);
  const r = heatRange(change, 'updown', NaN, toNum(range));
  const tableOf = () => {
    const order = all.map((_, i) => i).sort((a, b) => (toNum(all[b].value) || 0) - (toNum(all[a].value) || 0));
    const grouped = all.some((d) => d.group);
    const { rows, note } = pickRows(all.length, false, (k) => {
      const d = all[order[k]];
      return [d.label ?? '', ...(grouped ? [d.group ?? ''] : []), show(toNum(d.value), fmt), ...(coloured ? [signedPct(toNum(d.change))] : [])];
    });
    return { head: ['名称', ...(grouped ? ['分组'] : []), '数值', ...(coloured ? ['涨跌'] : [])], rows, note };
  };
  const label = [ariaLabel, `矩形树图，${all.length} 项，面积表示大小${coloured ? '，颜色表示涨跌' : ''}`, `方向键移动${onClick ? '，回车打开' : ''}`].filter(Boolean).join('。');
  const short = (v) => signedPct(v).replace(/\.?0+%$/, '%');
  return html`
    <${Frame} kind="tree" height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && coloured && legend !== false && heatLegend('updown', r, short)}>
      ${(w, h) => html`<${TreePlot} ...${{ all, change, coloured, range: r, w, h, fmt, onClick, label }} />`}
    <//>`;
}

/** 块内文字：名称随块放大，放不下先折行，再不行就不写 */
function tileText(name, sub, w, h) {
  const pad = 6;
  const base = measure(name, 12, 600);
  if (w < 26 || h < 18 || !name) return null;
  const size = Math.floor(clamp(Math.min((12 * (w - 2 * pad)) / base, (h - 6) * 0.26), 12, 22));
  if (base <= w - 2 * pad) {
    const small = clamp(Math.round(size * 0.78), 12, 15);
    const both = sub && h >= size + small + 14 && measure(sub, small) <= w - 2 * pad;
    return { size, small, lines: [name], sub: both ? sub : '' };
  }
  if (h < 36) return null;
  const lines = wrapText(name, w - 8, 2, (t) => measure(t, 12, 600));
  if (!lines) return null;
  return { size: 12, small: 12, lines, sub: sub && h >= 56 && measure(sub) <= w - 6 ? sub : '' };
}

function TreePlot({ all, change, coloured, range, w, h, fmt, onClick, label }) {
  const { groups, tiles } = treemapLayout(all, w, h);
  const centers = tiles.map((t) => ({ x: t.x + t.w / 2, y: t.y + t.h / 2 }));
  const order = tiles.map((_, k) => k).sort((a, b) => tiles[b].w * tiles[b].h - tiles[a].w * tiles[a].h);
  const paint = (i) => (coloured ? rampColor('updown', heatPos(change[i], range, 'updown')) : { fill: 'var(--q1)', ink: 'var(--ink)' });
  const drawing = html`
    <g>
      ${groups.map((g, k) => g.label && html`<text key=${`g${k}`} class="ch-t ch-t-2" x=${g.x + 1} y=${g.y + 13}>${ellipsis(g.name, g.w - 4, measure)}</text>`)}
      ${tiles.map((t, k) => {
        const d = all[t.i];
        const c = paint(t.i);
        const sub = coloured ? signedPct(change[t.i]).replace('—', '') : show(toNum(d.value), fmt);
        const s = tileText(String(d.label ?? ''), sub, t.w, t.h);
        const lead = s ? s.size * 1.18 : 0;
        const block = s ? s.lines.length * lead + (s.sub ? s.small * 1.3 : 0) : 0;
        const cx = t.x + t.w / 2;
        const top = t.y + (t.h - block) / 2;
        return html`
          <g key=${k}>
            <rect x=${t.x} y=${t.y} width=${t.w} height=${t.h} rx=${Math.min(2, t.w / 4, t.h / 4)} style=${`fill:${c.fill}`} />
            ${s && s.lines.map((l, j) => html`<text key=${j} class="ch-tile" x=${cx} y=${top + (j + 0.78) * lead} text-anchor="middle" style=${`fill:${c.ink};font-size:${s.size}px`}>${l}</text>`)}
            ${s?.sub && html`<text x=${cx} y=${top + s.lines.length * lead + s.small} text-anchor="middle" style=${`fill:${c.ink};font-size:${s.small}px`}>${s.sub}</text>`}
          </g>`;
      })}
    </g>`;
  const total = groups.reduce((s, g) => s + g.total, 0);
  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${tiles.length} start=${order[0] ?? 0} keys="xy"
      hit=${(x, y) => tiles.findIndex((t) => x >= t.x - 1 && x <= t.x + t.w + 1 && y >= t.y - 1 && y <= t.y + t.h + 1)}
      step=${(i, key) => neighbor(centers, i, key)}
      spot=${(k) => centers[k]}
      tip=${(k) => {
        const i = tiles[k].i;
        const d = all[i];
        const v = toNum(d.value);
        return {
          title: [d.label, d.group].filter(Boolean).join(' · '),
          rows: [
            ...(coloured ? [{ kind: 'rect', color: paint(i).fill, value: signedPct(change[i]), name: '涨跌' }] : []),
            { value: show(v, fmt), name: `占 ${((v / total) * 100).toFixed(1)}%`, say: `${show(v, fmt)}，占 ${((v / total) * 100).toFixed(1)}%` },
          ],
          note: d.hint,
        };
      }}
      onPick=${onClick && ((k) => onClick(all[tiles[k].i]))}
      over=${(k) => html`<rect class="ch-outline" x=${tiles[k].x + 1} y=${tiles[k].y + 1} width=${Math.max(1, tiles[k].w - 2)} height=${Math.max(1, tiles[k].h - 2)} rx="1" />`}>
      ${drawing}
    <//>`;
}

/* ================= 散点图 ================= */

/** size 的含义：都不超过 48 时当像素直径；更大时当数值，按面积折算成 8~40px */
function dotRadius(sizes) {
  const top = Math.max(0, ...sizes.filter(Number.isFinite));
  if (!(top > 0)) return () => 0;
  if (top <= 48 && top >= 3) return (s) => (Number.isFinite(s) ? Math.max(2, s / 2) : 0);
  return (s) => (s > 0 ? 4 + 16 * Math.sqrt(s / top) : 0);
}

/**
 * points:[{x,y,label,size,color,hint,group}]  line:[{x,y}] 叠加一条线（如有效前沿），lineName 是它的名称
 * labels：是否把名字标在点旁（默认 30 个以内自动标、放不下的不标）；onPoint(point, i)
 */
export function Scatter({ points, line, lineName = '曲线', lineColor = 'var(--ink-2)', xFmt, yFmt, xLabel, yLabel, height = 320, onPoint, labels, legend, table, ariaLabel }) {
  const all = (points ?? []).filter(Boolean);
  const names = [...new Set(all.map((d) => d.group).filter(Boolean))];
  const list = all.map((d, i) => ({
    d, i, x: toNum(d.x), y: toNum(d.y), s: toNum(d.size), color: d.color ?? (d.group ? colorAt(names.indexOf(d.group)) : 'var(--c1)'),
  })).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  const curve = (line ?? []).map((q) => ({ x: toNum(q?.x), y: toNum(q?.y) })).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  const empty = !list.length && !curve.length;
  const tableOf = () => {
    const named = list.some((q) => q.d.label);
    const { rows, note } = pickRows(list.length, false, (k) => [
      named ? String(list[k].d.label ?? '') : String(k + 1), show(list[k].x, xFmt), show(list[k].y, yFmt), ...(names.length ? [list[k].d.group ?? ''] : []),
    ]);
    return { head: [named ? '名称' : '序号', xLabel ?? '横轴', yLabel ?? '纵轴', ...(names.length ? ['分组'] : [])], rows, note };
  };
  const keys = [
    ...names.map((name) => ({ name, kind: 'dot', color: list.find((q) => q.d.group === name)?.color ?? 'var(--c1)' })),
    ...(curve.length && names.length ? [{ name: lineName, kind: 'line', color: lineColor }] : []),
  ];
  const label = [ariaLabel, `散点图，${list.length} 个点${curve.length ? `，另有一条${lineName}` : ''}`, xLabel && `横轴${xLabel}`, yLabel && `纵轴${yLabel}`, `方向键在点之间移动${onPoint ? '，回车选中' : ''}`].filter(Boolean).join('。');
  return html`
    <${Frame} kind="scatter" height=${height} toggle=${table} empty=${empty} tableOf=${tableOf}
      legend=${!empty && keys.length > 0 && legend !== false && html`<${Legend} items=${keys} />`}>
      ${(w, h) => html`<${ScatterPlot} ...${{ list, curve, lineColor, xFmt, yFmt, xLabel, yLabel, onPoint, labels, w, h, label }} />`}
    <//>`;
}

function ScatterPlot({ list, curve, lineColor, xFmt, yFmt, xLabel, yLabel, onPoint, labels, w, h, label }) {
  const crowd = list.length > 150;
  const sized = dotRadius(list.map((q) => q.s));
  const radius = (q) => sized(q.s) || (crowd ? 2.5 : 4.5);
  const big = Math.max(0, ...list.map(radius));
  const y0 = yLabel ? 26 : 8;
  const y1 = h - 26 - (xLabel ? 16 : 0);
  const [xa, xb] = extent(list.map((q) => q.x), curve.map((q) => q.x));
  const [ya, yb] = extent(list.map((q) => q.y), curve.map((q) => q.y));
  const inset = Math.min(big + 2, 22);
  const vertical = valueAxis(ya, yb, y1 - y0, { fmt: yFmt });
  const x0 = vertical.width + 8;
  const x1 = w - 10;
  const sy = scaleLinear([vertical.lo, vertical.hi], [y1 - inset, y0 + inset]);

  let across;
  let marks;
  for (let most = clamp(Math.floor((x1 - x0) / 72) + 1, 3, 9); ; most--) {
    across = niceDomain(xa, xb, most);
    const sx = scaleLinear([across.lo, across.hi], [x0 + inset, x1 - inset]);
    const texts = axisLabels(across.ticks, xFmt);
    const centers = honestLabels(texts) && placeLabels(across.ticks.map((t, i) => ({ x: sx(t), w: measure(texts[i]) })), 0, w, 14);
    if (centers || most <= 3) {
      marks = across.ticks.map((t, i) => ({ x: centers ? centers[i] : sx(t), at: sx(t), text: centers || i % 2 === 0 ? texts[i] : '' }));
      break;
    }
  }
  const sx = scaleLinear([across.lo, across.hi], [x0 + inset, x1 - inset]);
  const at = list.map((q) => ({ x: sx(q.x), y: sy(q.y), r: radius(q) }));

  // 名字只标在放得下、不压点也不压其他名字的位置
  const wantNames = labels ?? list.filter((q) => q.d.label).length <= 30;
  const boxes = at.map((p, i) => (!crowd || list[i].d.label) && { x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r });
  const taken = [];
  const names = wantNames && at.map((p, i) => {
    const text = String(list[i].d.label ?? '');
    if (!text) return null;
    const tw = measure(text);
    const gap = p.r + 5;
    const spots = [[p.x + gap, p.y - 6.5], [p.x - gap - tw, p.y - 6.5], [p.x - tw / 2, p.y - gap - 13], [p.x - tw / 2, p.y + gap]];
    for (const [x, y] of spots) {
      const b = { x0: x, x1: x + tw, y0: y, y1: y + 13 };
      if (b.x0 < x0 || b.x1 > w || b.y0 < 0 || b.y1 > y1) continue;
      if (taken.some((o) => overlaps(o, b, 3)) || boxes.some((o, j) => o && j !== i && overlaps(o, b, 1))) continue;
      taken.push(b);
      return { x, y: y + 10.5, text };
    }
    return null;
  });

  // 点很多时，同色同大小的点并成一条路径画，省掉上千个节点
  const batches = new Map();
  if (crowd) {
    list.forEach((q, i) => {
      if (q.d.label && wantNames) return;
      const key = `${q.color}|${at[i].r}`;
      batches.set(key, `${batches.get(key) ?? ''}M${at[i].x.toFixed(1)},${at[i].y.toFixed(1)}h.01`);
    });
  }
  const segs = curve.length ? [curve.flatMap((q) => [sx(q.x), sy(q.y)])] : [];

  return html`
    <${Plot} w=${w} h=${h} label=${label} count=${list.length} keys="xy" snap="both"
      hit=${(x, y) => {
        let best = -1;
        let near = 40 * 40;
        at.forEach((p, i) => {
          const dist = Math.max(0, Math.hypot(p.x - x, p.y - y) - p.r) ** 2;
          if (dist < near) {
            near = dist;
            best = i;
          }
        });
        return best;
      }}
      step=${(i, key) => neighbor(at, i, key)}
      spot=${(i) => ({ x: at[i].x + at[i].r, y: at[i].y })}
      tip=${(i) => {
        const { d, x, y } = list[i];
        return { title: d.label, rows: [{ value: show(y, yFmt), name: yLabel ?? '纵轴' }, { value: show(x, xFmt), name: xLabel ?? '横轴' }], note: [d.group, d.hint].filter(Boolean).join('，') };
      }}
      onPick=${onPoint && ((i) => onPoint(list[i].d, list[i].i))}
      over=${(i) => html`<circle class="ch-dot" style=${`fill:${list[i].color}`} cx=${at[i].x} cy=${at[i].y} r=${Math.max(5, at[i].r + 1)} />`}>
      <g>
        ${yAxis({ ticks: vertical.ticks, labels: vertical.labels, sy, x0, x1, strong: vertical.lo < 0 ? 0 : null })}
        ${across.ticks.map((t) => html`<line key=${`gx${t}`} class=${t === 0 && across.lo < 0 ? 'ch-base' : 'ch-grid'} x1=${crisp(sx(t))} x2=${crisp(sx(t))} y1=${y0} y2=${y1} />`)}
        <line class="ch-base" x1=${x0} x2=${x1} y1=${crisp(y1)} y2=${crisp(y1)} />
        ${xAxis({ marks, y: crisp(y1) })}
        ${[...batches].map(([key, path]) => {
          const [color, r] = key.split('|');
          return html`<path key=${key} class="ch-cloud" style=${`stroke:${color};stroke-width:${r * 2}`} d=${path} />`;
        })}
        ${segs.length > 0 && html`<path class="ch-line" style=${`stroke:${lineColor}`} d=${linePath(segs)} />`}
        ${list.map((q, i) => (!crowd || (q.d.label && wantNames)) && html`<circle key=${i} class="ch-dot" style=${`fill:${q.color}`} cx=${at[i].x} cy=${at[i].y} r=${at[i].r} />`)}
        ${names && names.map((t, i) => t && html`<text key=${`n${i}`} class="ch-t ch-t-2 ch-halo" x=${t.x} y=${t.y}>${t.text}</text>`)}
        ${yLabel && html`<text class="ch-t" x="0" y="11">${yLabel}</text>`}
        ${xLabel && html`<text class="ch-t" x=${x1} y=${h - 3} text-anchor="end">${xLabel}</text>`}
      </g>
    <//>`;
}

/* ================= 迷你走势 ================= */

/** dir:'up'|'down'|'flat' 决定涨跌色，不传用青色；fill 加浅底；dot 标出末点。width 可传 '100%' */
export function Sparkline({ values, width = 96, height = 28, dir, fill, dot, color, ariaLabel }) {
  const host = useRef(null);
  const fluid = typeof width !== 'number';
  const measured = useWidth(host);
  const w = fluid ? measured : width;
  const v = Array.from(values ?? [], toNum);
  const range = extent(v);
  const way = typeof dir === 'number' ? (dir > 0 ? 'up' : dir < 0 ? 'down' : 'flat') : dir;
  const stroke = color ?? { up: 'var(--rise)', down: 'var(--fall)', flat: 'var(--ink-3)' }[way] ?? 'var(--teal)';
  const style = `width:${fluid ? width : `${width}px`};height:${height}px`;
  let drawing = null;
  if (range && w > 0) {
    const pad = dot ? 4 : 2;
    const sx = scaleLinear([0, v.length - 1], [pad, w - pad]);
    const sy = scaleLinear(range, [height - pad, pad]);
    const segs = segments(v.map((_, i) => sx(i)), v.map((y) => sy(y)), 400);
    const last = v.findLastIndex(Number.isFinite);
    drawing = html`
      <svg width=${w} height=${height} viewBox=${`0 0 ${w} ${height}`} aria-hidden="true">
        ${fill && html`<path class="ch-wash" style=${`fill:${stroke}`} d=${areaPath(segs, height)} />`}
        <path class="ch-line" style=${`stroke:${stroke};stroke-width:1.5`} d=${linePath(segs)} />
        ${(dot || segs.flat().length === 2) && html`<circle style=${`fill:${stroke}`} cx=${sx(last)} cy=${sy(v[last])} r="2.5" />`}
      </svg>`;
  }
  const label = ariaLabel ?? (range ? `走势，${v.length} 个点${way === 'up' ? '，上涨' : way === 'down' ? '，下跌' : ''}` : '暂无走势');
  return html`<span class="ch-spark" ref=${host} style=${style} role="img" aria-label=${label}>${drawing}</span>`;
}
