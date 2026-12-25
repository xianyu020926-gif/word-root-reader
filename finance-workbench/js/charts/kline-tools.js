// 画线工具：定义、几何、命中测试、移动与变形、序列化。
// 图形锚在（时间, 价格）上，几何只依赖传入的投影 v，不碰 DOM，可在 Node 里测试：
// v = { w, h, x(t), y(p), p(y), shift(t, k), price(p), change(p1, p2), bars(t1, t2), span(t1, t2), textWidth(s, size) }
import { fmt, clamp, uid } from '../core/format.js';

/* ---------- 图元 ---------- */
const seg = (a, b, o) => ({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...o });
const area = (pts, o) => ({ k: 'area', pts, a: 0.08, ...o });
const box = (a, b) => [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 文字块。(x, y) 是锚点，ax/ay 指锚点落在块内的相对位置；keep 时不越出画面 */
function text(v, x, y, lines, { ax = 0, ay = 0, size = 12, px = 0, py = 0, keep, ...rest } = {}) {
  const lh = Math.round(size * 1.45);
  const w = Math.max(...lines.map((s) => v.textWidth(s, size))) + px * 2;
  const h = lines.length * lh + py * 2;
  let left = x - w * ax, top = y - h * ay;
  if (keep) {
    left = clamp(left, 4, Math.max(4, v.w - w - 4));
    top = clamp(top, 4, Math.max(4, v.h - h - 4));
  }
  return { k: 'text', x: left, y: top, w, h, lines, size, lh, px, py, ...rest };
}

/** 从 a 穿过 b 一直延伸到画面之外 */
function far(a, b, v) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: v.w, y: a.y };
  const reach = Math.hypot(v.w, v.h) + Math.hypot(a.x - v.w / 2, a.y - v.h / 2);
  return { x: a.x + (dx / len) * reach, y: a.y + (dy / len) * reach };
}

/** 带箭头的线段 */
function arrow(a, b, size, o) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 2) return [];
  const s = Math.min(size, len);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const wing = (d) => ({ x: b.x - s * Math.cos(ang + d), y: b.y - s * Math.sin(ang + d) });
  const neck = { x: b.x - s * 0.7 * Math.cos(ang), y: b.y - s * 0.7 * Math.sin(ang) };
  return [seg(a, neck, o), area([b, wing(0.45), wing(-0.45)], { ...o, a: 1, dash: undefined })];
}

/** 水平分档线，文字压在线的左端上方；挤在一起时只保留重要档位的文字 */
function levels(v, x, rows) {
  const left = Math.max(x, 0);
  const shown = [];
  for (const r of [...rows].sort((a, b) => a.rank - b.rank)) {
    if (shown.every((s) => Math.abs(s.y - r.y) >= 15)) shown.push(r);
  }
  return [
    ...rows.map((r) => seg({ x, y: r.y }, { x: Math.max(v.w, x), y: r.y }, { w: 1, a: r.rank < 2 ? 1 : 0.75 })),
    ...shown.map((r) => text(v, left + 5, r.y - 1, [`${fmt.num(r.r * 100, 1)}%  ${v.price(r.p)}`], { ay: 1, tone: 'ink-2', halo: true })),
  ];
}
const FIB = [[0, 0], [1, 1], [0.618, 2], [0.382, 3], [0.5, 4], [0.786, 5], [0.236, 6]];
const FIB_EXT = [[0, 0], [1, 1], [1.618, 2], [0.618, 3], [2.618, 4], [1.272, 5], [2, 6], [0.382, 7]];

/** 盈亏比：点依次是入场、目标、止损，后两点的时间是右边界 */
function position([e, t, s], v, side) {
  const [x1, x2] = [Math.min(e.x, t.x), Math.max(e.x, t.x)];
  const cx = (x1 + x2) / 2;
  const at = (y) => [{ x: x1, y }, { x: x2, y }];
  const tone = (q) => (q === t ? side > 0 : side < 0) ? 'rise' : 'fall'; // 颜色只表示价格往哪边走
  const risk = Math.abs(e.p - s.p);
  const ratio = risk > 0 ? fmt.num(Math.abs(t.p - e.p) / risk, 2) : '—';
  const label = (q, name) => text(v, cx, q.y + (q.y < e.y ? -4 : 4), [`${name} ${v.price(q.p)}  ${fmt.spct(q.p / e.p - 1)}`], {
    ax: 0.5, ay: q.y < e.y ? 1 : 0, px: 6, py: 1, tone: 'ink', bg: 'raised', border: tone(q),
  });
  return [
    ...[t, s].map((q) => area(box({ x: x1, y: e.y }, { x: x2, y: q.y }), { tone: tone(q), a: 0.13, hit: true })),
    ...[t, s].map((q) => seg(...at(q.y), { tone: tone(q), w: 1 })),
    seg(...at(e.y), { tone: 'ink-2', w: 1 }),
    label(t, '目标'),
    label(s, '止损'),
    text(v, cx, e.y, [`${side > 0 ? '做多' : '做空'} ${v.price(e.p)}  盈亏比 ${ratio}`], {
      ax: 0.5, ay: 0.5, px: 6, py: 1, tone: 'ink', bg: 'raised', border: 'ink-3', hit: true,
    }),
  ];
}

/* ---------- 工具表 ---------- */
const dot = (x, y, r = 1.8) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

// steps 的个数就是需要点几下；draw 收到的点可能还没点全
const DEFS = {
  trend: {
    name: '趋势线', steps: ['起点', '终点'],
    path: `${dot(5, 19)}${dot(19, 5)}M6.4 17.6L17.6 6.4`,
    draw: ([a, b]) => [seg(a, b)],
  },
  ray: {
    name: '射线', steps: ['起点', '方向'],
    path: `${dot(4.5, 19.5)}${dot(12, 12)}M5.9 18.1l4.7-4.7M13.4 10.6L20.5 3.5`,
    draw: ([a, b], v) => [seg(a, far(a, b, v))],
  },
  arrow: {
    name: '箭头', steps: ['起点', '终点'],
    path: 'M5 19L19 5M10.5 5H19v8.5',
    draw: ([a, b], v, d) => arrow(a, b, 9 + d.width * 2),
  },
  hline: {
    name: '水平线', steps: ['价位'],
    path: `M3 12h6.9M14.1 12H21${dot(12, 12, 2.1)}`,
    draw: ([a], v) => [seg({ x: 0, y: a.y }, { x: v.w, y: a.y })],
    handles: ([a], v) => [{ x: clamp(a.x, 12, v.w - 12), y: a.y, i: 0 }],
  },
  vline: {
    name: '垂直线', steps: ['时间'],
    path: `M12 3v6.9M12 14.1V21${dot(12, 12, 2.1)}`,
    draw: ([a], v) => [seg({ x: a.x, y: 0 }, { x: a.x, y: v.full ?? v.h }, { full: true })],
    handles: ([a], v) => [{ x: a.x, y: clamp(a.y, 12, v.h - 12), i: 0 }],
  },
  channel: {
    name: '平行通道', steps: ['起点', '终点', '另一条边'],
    path: `${dot(4.5, 13.5)}${dot(14.5, 3.5)}${dot(19.5, 11.5)}M5.9 12.1l7.2-7.2M9.5 21.5l8.6-8.6`,
    draw: ([a, b, c]) => {
      if (!c) return [seg(a, b)];
      const flat = Math.abs(b.x - a.x) >= 1;
      const off = flat
        ? { x: 0, y: c.y - (a.y + ((c.x - a.x) * (b.y - a.y)) / (b.x - a.x)) }
        : { x: c.x - a.x, y: 0 };
      const a2 = { x: a.x + off.x, y: a.y + off.y }, b2 = { x: b.x + off.x, y: b.y + off.y };
      return [area([a, b, b2, a2], { hit: 'selected' }), seg(a, b), seg(a2, b2), seg(mid(a, a2), mid(b, b2), { dash: [5, 4], w: 1, a: 0.7 })];
    },
    // 第三个手柄沿平行边收到两端之间，不悬在线外
    handles: ([a, b, c]) => {
      const list = [a, b].map((q, i) => ({ x: q.x, y: q.y, i }));
      if (!c) return list;
      const x = Math.abs(b.x - a.x) < 1 ? c.x : clamp(c.x, Math.min(a.x, b.x), Math.max(a.x, b.x));
      const y = x === c.x ? c.y : c.y + ((x - c.x) * (b.y - a.y)) / (b.x - a.x);
      return [...list, { x, y, i: 2 }];
    },
  },
  pitchfork: {
    name: '音叉线', steps: ['起点', '上沿', '下沿'],
    path: 'M3.5 20.5l17-17M6.5 9.5l6-6M14.5 17.5l6-6M6.5 9.5l8 8',
    draw: ([a, b, c], v) => {
      if (!c) return [seg(a, b)];
      const m = mid(b, c);
      const along = (q) => far(q, { x: q.x + m.x - a.x, y: q.y + m.y - a.y }, v);
      const [fb, fc] = [along(b), along(c)];
      return [area([b, fb, fc, c], { a: 0.06 }), seg(b, c, { w: 1 }), seg(a, far(a, m, v)), seg(b, fb), seg(c, fc)];
    },
  },
  rect: {
    name: '矩形', steps: ['一角', '对角'],
    path: `M6.8 6.5H19v9.2M17.2 17.5H5V8.3${dot(5, 6.5)}${dot(19, 17.5)}`,
    draw: ([a, b]) => {
      const q = box(a, b);
      return [area(q, { hit: 'selected' }), ...q.map((p, i) => seg(p, q[(i + 1) % 4]))];
    },
    handles: ([a, b]) => [
      { x: a.x, y: a.y, i: 0 }, { x: b.x, y: b.y, i: 1 }, { x: a.x, y: b.y, i: 2 }, { x: b.x, y: a.y, i: 3 },
    ],
  },
  fib: {
    name: '斐波那契回撤', steps: ['波段起点', '波段终点'],
    path: 'M4 4.5h16M4 9.8h16M4 14.2h16M4 19.5h16M7 19.5l10-15',
    draw: ([a, b], v) => {
      const x = Math.min(a.x, b.x);
      const rows = FIB.map(([r, rank]) => ({ r, rank, p: b.p + (a.p - b.p) * r })).map((o) => ({ ...o, y: v.y(o.p) }));
      const y = (r) => rows.find((o) => o.r === r).y;
      return [area(box({ x, y: y(0.382) }, { x: Math.max(v.w, x), y: y(0.618) }), { a: 0.06 }), seg(a, b, { dash: [4, 4], w: 1, a: 0.7 }), ...levels(v, x, rows)];
    },
  },
  fibext: {
    name: '斐波那契扩展', steps: ['波段起点', '波段终点', '回撤低点'],
    path: 'M3.5 19.5l5-8 4 5M12.5 4.5h8M12.5 9.5h8M15 14.5h5.5',
    draw: ([a, b, c], v) => {
      const legs = [seg(a, b, { dash: [4, 4], w: 1, a: 0.7 })];
      if (!c) return legs;
      const rows = FIB_EXT.map(([r, rank]) => ({ r, rank, p: c.p + (b.p - a.p) * r })).map((o) => ({ ...o, y: v.y(o.p) }));
      return [...legs, seg(b, c, { dash: [4, 4], w: 1, a: 0.7 }), ...levels(v, c.x, rows)];
    },
  },
  measure: {
    name: '测量', steps: ['起点', '终点'],
    path: 'M3.5 15.5l12-12 5 5-12 12zM7 12l2.2 2.2M10 9l3.2 3.2M13 6l2.2 2.2',
    draw: ([a, b], v) => {
      const m = mid(a, b);
      const tone = b.p >= a.p ? 'rise' : 'fall';
      const above = b.y <= a.y;
      return [
        area(box(a, b), { tone, a: 0.1, hit: true }),
        ...arrow({ x: m.x, y: a.y }, { x: m.x, y: b.y }, 8, { tone, w: 1 }),
        ...arrow({ x: a.x, y: m.y }, { x: b.x, y: m.y }, 8, { tone, w: 1 }),
        text(v, m.x, b.y + (above ? -8 : 8), [v.change(a.p, b.p), `${v.bars(a.t, b.t)} 根 · ${v.span(a.t, b.t)}`], {
          ax: 0.5, ay: above ? 1 : 0, px: 8, py: 4, tones: [tone, 'ink-2'], bg: 'raised', border: 'rule', center: true, keep: true, hit: true,
        }),
      ];
    },
  },
  text: {
    name: '文字', steps: ['位置'], color: 'ink',
    path: 'M5 7V4.5h14V7M12 4.5v15M9 19.5h6',
    draw: ([a], v, d) => [text(v, a.x + 7, a.y, (d.text || '…').split('\n'), { ay: 0.5, size: 14, px: 6, py: 2, bg: 'bg', hit: true })],
  },
  longpos: {
    name: '做多盈亏比', steps: ['入场价'], side: 1,
    path: 'M5 4h14v9.5H5zM5 13.5v6h14v-6M12 11V6.8M9.8 8.8L12 6.6l2.2 2.2',
    draw: (p, v) => (p.length < 3 ? [] : position(p, v, 1)),
  },
  shortpos: {
    name: '做空盈亏比', steps: ['入场价'], side: -1,
    path: 'M5 20h14v-9.5H5zM5 10.5v-6h14v6M12 13v4.2M9.8 15.2l2.2 2.2 2.2-2.2',
    draw: (p, v) => (p.length < 3 ? [] : position(p, v, -1)),
  },
};

/** 工具列表：points 是需要点几下，icon 是图标名（kline.js 会注册进 ICONS），path 是同一图标的 24 网格描边路径 */
export const TOOLS = Object.entries(DEFS).map(([key, d]) => ({
  key, name: d.name, points: d.steps.length, icon: `draw-${key}`, path: d.path, steps: d.steps,
}));
export const toolOf = (key) => TOOLS.find((t) => t.key === key) ?? null;

/** 画线可选的颜色（令牌名） */
export const DRAW_COLORS = [
  { key: 'teal', name: '深青' }, { key: 'c5', name: '蓝' }, { key: 'c3', name: '紫' },
  { key: 'c2', name: '橙' }, { key: 'c4', name: '金' }, { key: 'ink', name: '墨' },
];
const COLOR = /^(ink|ink-2|ink-3|teal|rise|fall|warn|danger|c[1-8])$/;

/* ---------- 几何与命中 ---------- */

/** 把图形投影成图元和手柄；点落在坐标外（如对数轴上的非正价格）时返回 null */
export function shapeOf(d, v) {
  const def = DEFS[d.type];
  const p = d.points.map((q) => ({ x: v.x(q.t), y: v.y(q.p), t: q.t, p: q.p }));
  if (!def || !p.length || p.some((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y))) return null;
  const ready = p.length >= Math.min(2, def.steps.length);
  return {
    prims: ready ? def.draw(p, v, d) : [],
    handles: def.handles ? def.handles(p, v) : p.map((q, i) => ({ x: q.x, y: q.y, i })),
  };
}

export function distToSegment(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const k = len ? clamp(((x - x1) * dx + (y - y1) * dy) / len, 0, 1) : 0;
  return Math.hypot(x - x1 - k * dx, y - y1 - k * dy);
}

export function insidePolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** 命中测试：先手柄后主体；hit 为 'selected' 的面只在选中后才响应，免得大块填充挡住平移 */
export function hitShape(shape, x, y, { tol = 5, selected = false } = {}) {
  if (!shape) return null;
  const near = shape.handles
    .map((h) => ({ i: h.i, d: Math.hypot(h.x - x, h.y - y) }))
    .sort((a, b) => a.d - b.d)[0];
  if (near && near.d <= tol + 4) return { part: 'handle', index: near.i };
  const body = shape.prims.some((q) => {
    if (q.k === 'seg') return distToSegment(x, y, q.x1, q.y1, q.x2, q.y2) <= tol;
    if (!(q.hit === true || (q.hit === 'selected' && selected))) return false;
    if (q.k === 'area') return insidePolygon(q.pts, x, y);
    return x >= q.x - 2 && x <= q.x + q.w + 2 && y >= q.y - 2 && y <= q.y + q.h + 2;
  });
  return body ? { part: 'body' } : null;
}

/* ---------- 编辑 ---------- */

/** 整体平移 k 根、dy 像素。对数轴上按像素移动，形状不变 */
export function translate(d, k, dy, v) {
  return { ...d, points: d.points.map((q) => ({ t: v.shift(q.t, k), p: dy ? v.p(v.y(q.p) + dy) : q.p })) };
}

/** 拖动第 i 个手柄到 q = {t, p} */
export function reshape(d, i, q) {
  const pts = d.points.map((x) => ({ ...x }));
  const side = DEFS[d.type]?.side;
  if (side) {
    const [e, t, s] = pts;
    const lift = (p, from) => (side > 0 ? Math.max(p, from) : Math.min(p, from));
    const drop = (p, from) => (side > 0 ? Math.min(p, from) : Math.max(p, from));
    if (i === 0) Object.assign(e, { t: Math.min(q.t, t.t), p: lift(drop(q.p, t.p), s.p) });
    else {
      if (i === 1) t.p = lift(q.p, e.p);
      else s.p = drop(q.p, e.p);
      t.t = s.t = Math.max(q.t, e.t);
    }
  } else if (d.type === 'rect' && i > 1) {
    pts[i === 2 ? 0 : 1].t = q.t;
    pts[i === 2 ? 1 : 0].p = q.p;
  } else pts[i] = { t: q.t, p: q.p };
  return { ...d, points: pts };
}

/** 点完后生成图形。盈亏比只点一下入场价，按 risk 给出 1R 止损和 2R 目标，right 是右边界时间 */
export function createDrawing(type, points, { risk = 1, right, ...style } = {}) {
  const side = DEFS[type]?.side;
  if (side && points.length === 1) {
    const [e] = points;
    points = [e, { t: right ?? e.t, p: e.p + side * risk * 2 }, { t: right ?? e.t, p: e.p - side * risk }];
  }
  return normalizeDrawing({ id: uid('d'), type, points, ...style });
}

/* ---------- 序列化 ---------- */

/** 清洗成固定结构的纯 JSON：{id, type, points:[{t,p}], color, width, text}；不认识或缺点的返回 null */
export function normalizeDrawing(raw) {
  const def = DEFS[raw?.type];
  if (!def || !Array.isArray(raw.points)) return null;
  const need = def.side ? 3 : def.steps.length;
  const points = raw.points.slice(0, need).map((q) => ({ t: q?.t, p: q?.p }));
  if (points.length < need || !points.every((q) => Number.isFinite(q.t) && Number.isFinite(q.p))) return null;
  const color = String(raw.color ?? '').replace(/^var\(--|\)$/g, '');
  return {
    id: String(raw.id || uid('d')),
    type: raw.type,
    points,
    color: COLOR.test(color) ? color : def.color ?? 'teal',
    width: clamp(Math.round(raw.width) || 2, 1, 4),
    text: typeof raw.text === 'string' ? raw.text.slice(0, 500) : '',
  };
}

export function normalizeDrawings(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(normalizeDrawing).filter((d) => {
    if (!d || seen.has(d.id)) return false;
    seen.add(d.id);
    return true;
  });
}
