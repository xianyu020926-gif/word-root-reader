// 通用图表的纯函数：数字格式、刻度、比例尺、标签排布、抽稀、布局、配色。
// 不碰 DOM，可在 Node 里直接测试。组件在 basic.js。

/* ---------- 颜色 ---------- */

export const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `var(--c${i})`);

/** 第 9 个起一律归灰，不循环取色 */
export const colorAt = (i) => SERIES[i] ?? 'var(--c-rest)';

const pctText = (x) => `${Math.round(x * 1000) / 10}%`;
const blend = (over, p, under) => `color-mix(in oklab, ${over} ${pctText(p)}, ${under})`;

/**
 * 热力图和矩形树图的底色与文字色。
 * scale='seq' 时 t∈[0,1]；'div' / 'updown' 时 t∈[-1,1]，0 为中性。
 * 极点颜色 --ch-hot / --ch-cool / --ch-up / --ch-down 在 charts.css 里按明暗分别定深浅，
 * 这里的翻转点（文字由墨色换成底色）与之配套，两套主题都算过对比度。
 */
export function rampColor(scale, t) {
  if (!Number.isFinite(t)) return { fill: 'var(--sunken)', ink: 'var(--ink-3)' };
  if (scale === 'seq') {
    const s = clamp(t, 0, 1) * 5;
    const i = Math.min(4, Math.floor(s));
    const fill = s - i < 0.005 ? `var(--q${i})` : blend(`var(--q${i + 1})`, s - i, `var(--q${i})`);
    return { fill, ink: inkOn(t >= 0.75, t >= 0.7) };
  }
  const v = clamp(t, -1, 1);
  const pole = scale === 'updown' ? (v < 0 ? '--ch-down' : '--ch-up') : (v < 0 ? '--ch-cool' : '--ch-hot');
  const flip = scale === 'updown' ? Math.abs(v) >= 0.84 : v <= -0.88;
  return { fill: blend(`var(${pole})`, Math.abs(v), 'var(--ch-mid)'), ink: inkOn(flip, false) };
}

function inkOn(flipLight, flipDark) {
  if (flipLight === flipDark) return flipLight ? 'var(--bg)' : 'var(--ink)';
  return flipLight ? 'light-dark(var(--bg), var(--ink))' : 'light-dark(var(--ink), var(--bg))';
}

/* ---------- 数字 ---------- */

const MINUS = '−';

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** null、空串、布尔都当缺失，不当 0 */
export function toNum(v) {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return NaN;
  return Number(v);
}

/** 有限值的 [最小, 最大]；没有有限值时返回 null */
export function extent(...lists) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const list of lists) {
    for (let i = 0; i < (list?.length ?? 0); i++) {
      const v = toNum(list[i]);
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** 已排序数组的分位数（线性插值） */
export function quantileSorted(a, p) {
  if (!a.length) return NaN;
  const k = (a.length - 1) * p;
  const i = Math.floor(k);
  return a[i] + ((a[i + 1] ?? a[i]) - a[i]) * (k - i);
}

/** 定点小数，带千分位和真正的减号 */
export function fixed(v, dp = 2) {
  if (!Number.isFinite(v)) return '—';
  const [int, frac] = Math.abs(v).toFixed(dp).split('.');
  const body = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
  return v < 0 && /[1-9]/.test(body) ? MINUS + body : body;
}

const dropZeros = (s) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

function unitFor(abs) {
  if (abs >= 1e12) return [1e12, '万亿'];
  if (abs >= 1e8) return [1e8, '亿'];
  if (abs >= 1e4) return [1e4, '万'];
  return [1, ''];
}

/** 没传格式函数时的默认写法：约三位有效数字，上万用万/亿 */
export function autoNum(v) {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const [div, unit] = unitFor(Math.abs(v));
  const x = v / div;
  const a = Math.abs(x);
  const dp = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : clamp(2 - Math.floor(Math.log10(a)), 2, 8);
  return dropZeros(fixed(x, dp)) + unit;
}

/** 给正数补加号、给负数补减号；格式函数自己带了就不重复 */
export function withSign(text, v) {
  if (!Number.isFinite(v) || v === 0) return text;
  if (v > 0) return /^[+＋]/.test(text) ? text : `+${text}`;
  return /[−-]/.test(text) ? text : MINUS + text;
}

/* ---------- 刻度 ---------- */

const clean = (v) => (v === 0 ? 0 : Number(v.toPrecision(12)));

function multiples(step, from, to) {
  const out = [];
  for (let k = from; k <= to && out.length < 1000; k++) out.push(clean(k * step));
  return out;
}

/** 不小于 raw 的最小整齐步长（1 / 2 / 2.5 / 5 × 10ⁿ） */
export function niceStep(raw, integer = false) {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  if (integer && raw <= 1) return 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const ok = (s) => s * mag >= raw * (1 - 1e-9) && (!integer || Number.isInteger(clean(s * mag)));
  return clean((([1, 2, 2.5, 5, 10].find(ok)) ?? 10) * mag);
}

/** [min, max] 之内约 n 个整齐刻度 */
export function niceTicks(min, max, n = 5, integer = false) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min > max) [min, max] = [max, min];
  if (min === max) return [min];
  const step = niceStep((max - min) / Math.max(1, n), integer);
  return multiples(step, Math.ceil(min / step - 1e-9), Math.floor(max / step + 1e-9));
}

/** [lo, hi] 之内的整齐刻度：3 到 most 个里取最多的；这个范围凑不出来时宁可略多，不少于 3 个 */
function ticksWithin(lo, hi, most, integer) {
  let best = null;
  const base = Math.floor(Math.log10((hi - lo) / most)) - 1;
  for (let e = base; e <= base + 3; e++) {
    for (const s of [1, 2, 2.5, 5]) {
      const step = clean(s * 10 ** e);
      if (!(step > 0) || (integer && !Number.isInteger(step))) continue;
      const ticks = multiples(step, Math.ceil(lo / step - 1e-9), Math.floor(hi / step + 1e-9));
      const n = ticks.length;
      let score = n - 1000;
      if (n > most) score = -n;
      else if (n >= 3) score = n - (s === 2.5 ? 0.5 : 0);
      if (!best || score > best.score) best = { score, ticks };
    }
  }
  return best?.ticks ?? [];
}

/**
 * 给数据挑一条纵轴：返回 {lo, hi, ticks}，刻度 3 到 maxTicks 个（个别范围最多 5 个）。
 * 优先让上下边正好落在刻度上；这样会浪费太多空间时，改成数据两端各留一点、刻度落在里面。
 */
export function niceDomain(min, max, maxTicks = 6, integer = false) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: 0, hi: 1, ticks: [0] };
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    if (min === 0) return { lo: -1, hi: 1, ticks: [0] };
    const d = niceStep(Math.abs(min) * 0.05, integer);
    const mid = Math.round(min / d);
    return { lo: clean((mid - 1) * d), hi: clean((mid + 1) * d), ticks: multiples(d, mid - 1, mid + 1) };
  }
  const span = max - min;
  const top = Math.max(3, maxTicks);
  const base = Math.floor(Math.log10(span / top));
  let best = null;
  for (let e = base; e <= base + 2; e++) {
    for (const s of [1, 2, 2.5, 5]) {
      const step = clean(s * 10 ** e);
      if (integer && !Number.isInteger(step)) continue;
      const a = Math.floor(min / step + 1e-9);
      const b = Math.ceil(max / step - 1e-9);
      const count = b - a + 1;
      if (count < 3 || count > top) continue;
      const cover = span / ((b - a) * step);
      const score = cover - (s === 2.5 ? 0.03 : 0) - (count === 3 && top > 4 ? 0.06 : 0);
      if (!best || score > best.score + 1e-9) best = { score, cover, step, a, b };
    }
  }
  if (best && best.cover >= 0.7) {
    return { lo: clean(best.a * best.step), hi: clean(best.b * best.step), ticks: multiples(best.step, best.a, best.b) };
  }
  let lo = min - span * 0.05;
  let hi = max + span * 0.05;
  if (min >= 0 && lo < 0) lo = 0;
  if (max <= 0 && hi > 0) hi = 0;
  return { lo, hi, ticks: ticksWithin(lo, hi, top, integer) };
}

/** 对数轴刻度：跨度够大用 1-2-5 或整十倍，跨度小退回等差 */
export function logTicks(min, max, n = 5) {
  if (!(min > 0) || !(max > 0)) return [];
  if (min > max) [min, max] = [max, min];
  if (min === max) return [min];
  const e0 = Math.floor(Math.log10(min) + 1e-9);
  const e1 = Math.ceil(Math.log10(max) - 1e-9);
  const pick = (units, every = 1) => {
    const out = [];
    for (let e = e0; e <= e1; e += every) {
      for (const u of units) {
        const v = clean(u * 10 ** e);
        if (v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)) out.push(v);
      }
    }
    return out;
  };
  for (const units of [[1, 2, 5], [1, 3], [1]]) {
    const t = pick(units);
    if (t.length >= 3 && t.length <= n + 1) return t;
  }
  if (e1 - e0 > n) return pick([1], Math.ceil((e1 - e0) / n));
  return niceTicks(min, max, n);
}

export function logDomain(min, max, maxTicks = 6) {
  if (!(min > 0) || !(max > 0)) return { lo: 1, hi: 10, ticks: [1, 10] };
  const pad = min === max ? 1.1 : (max / min) ** 0.04;
  const lo = min / pad;
  const hi = max * pad;
  return { lo, hi, ticks: logTicks(lo, hi, maxTicks - 1) };
}

/** 没传格式函数时的刻度文字：小数位跟着步长走，整根轴用同一个单位 */
export function tickFormat(ticks) {
  const [div, unit] = unitFor(Math.max(0, ...ticks.map(Math.abs)));
  let dp = 0;
  for (const t of ticks) {
    const frac = (String(clean(t / div)).split('.')[1] ?? '').replace(/e.*$/, '');
    if (String(t / div).includes('e-')) dp = 8;
    dp = Math.max(dp, Math.min(8, frac.length));
  }
  return (v) => (v === 0 ? '0' : fixed(v / div, dp) + unit);
}

/** 同一根轴上的刻度一起去掉多余尾零：5.00% 10.00% → 5% 10% */
export function tidyLabels(labels) {
  const parts = labels.map((s) => /^(.*?\d)\.(\d+)([^\d.]*)$/.exec(s));
  if (!parts.some(Boolean)) return labels;
  const keep = Math.max(...parts.map((p) => (p ? p[2].replace(/0+$/, '').length : 0)));
  return labels.map((s, i) => {
    const p = parts[i];
    if (!p) return s;
    return p[1] + (keep ? `.${p[2].slice(0, keep).padEnd(keep, '0')}` : '') + p[3];
  });
}

/**
 * 等距刻度的文字是否如实：格式函数小数位不够时，12.5% 会写成 13%，刻度读起来忽大忽小。
 * 重复或间隔不匀返回 false；单位不统一（5,000 与 1 万）时不判断。
 */
export function honestLabels(labels) {
  if (new Set(labels).size < labels.length) return false;
  if (labels.length < 3) return true;
  const shown = labels.filter((t) => /[1-9]/.test(t));
  if (new Set(shown.map((t) => t.replace(/[\d.,+−-]/g, ''))).size > 1) return true;
  const v = labels.map((t) => Number(t.replace(/−/g, '-').replace(/[^\d.-]/g, '')));
  if (!v.every(Number.isFinite)) return true;
  const gaps = v.slice(1).map((x, i) => x - v[i]);
  return Math.max(...gaps) - Math.min(...gaps) <= Math.abs(gaps[0]) * 0.02 + 1e-9;
}

/** 色阶两端往外取整，图例上好读 */
export function niceCeil(v) {
  if (!(v > 0)) return 0;
  const mag = 10 ** Math.floor(Math.log10(v));
  return clean([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * mag >= v * (1 - 1e-9)) * mag);
}

/* ---------- 比例尺 ---------- */

export function scaleLinear([d0, d1], [r0, r1]) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  const f = (v) => {
    if (!Number.isFinite(v)) return NaN;
    return k ? r0 + (v - d0) * k : (r0 + r1) / 2;
  };
  f.invert = (p) => (k ? d0 + (p - r0) / k : d0);
  f.ticks = (n) => niceTicks(d0, d1, n);
  f.domain = [d0, d1];
  f.range = [r0, r1];
  return f;
}

/** 对数比例尺；非正数返回 NaN */
export function scaleLog([d0, d1], range) {
  const s = scaleLinear([Math.log10(d0), Math.log10(d1)], range);
  const f = (v) => (v > 0 ? s(Math.log10(v)) : NaN);
  f.invert = (p) => 10 ** s.invert(p);
  f.ticks = (n) => logTicks(d0, d1, n);
  f.domain = [d0, d1];
  f.range = range;
  return f;
}

/** 升序数组里离 v 最近的下标 */
export function nearestIndex(sorted, v) {
  let a = 0;
  let b = sorted.length - 1;
  if (b < 0) return -1;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (sorted[m] < v) a = m;
    else b = m;
  }
  return v - sorted[a] <= sorted[b] - v ? a : b;
}

/* ---------- 时间轴 ---------- */

const MIN = 6e4;
const HOUR = 36e5;
const DAY = 864e5;
/** 分时数据按北京时间显示 */
export const BEIJING = 8 * HOUR;

const LADDER = [
  ...[1, 2, 5, 10, 15, 30].map((n) => ['min', n, n * MIN]),
  ...[1, 2, 3, 4, 6, 12].map((n) => ['hour', n, n * HOUR]),
  ['day', 1, DAY], ['day', 2, 2 * DAY], ['week', 1, 7 * DAY], ['week', 2, 14 * DAY],
  ...[1, 2, 3, 6].map((n) => ['month', n, n * 30.4 * DAY]),
  ...[1, 2, 5, 10, 20, 50, 100].map((n) => ['year', n, n * 365.25 * DAY]),
];

const two = (n) => String(n).padStart(2, '0');

function dateParts(t, offset = 0) {
  const d = new Date(t + offset);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}

export function dateText(t) {
  if (!Number.isFinite(t)) return '—';
  const p = dateParts(t);
  return `${p.y}-${two(p.m)}-${two(p.d)}`;
}

/** 北京时间的 12-25 14:35；有秒级数据时带上秒 */
export function timeText(t, seconds = false) {
  if (!Number.isFinite(t)) return '—';
  const p = dateParts(t, BEIJING);
  return `${two(p.m)}-${two(p.d)} ${two(p.h)}:${two(p.mi)}${seconds ? `:${two(p.s)}` : ''}`;
}

/** 'YYYY-MM-DD'、'YYYY-MM'、Date 或毫秒 → 毫秒（UTC 零点）；认不出返回 NaN */
export function parseDay(v) {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(String(v ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, m[3] ? +m[3] : 1) : NaN;
}

function ticksAt(min, max, unit, n, offset) {
  const out = [];
  if (unit === 'year' || unit === 'month') {
    const p = dateParts(min, offset);
    let y = unit === 'year' ? Math.floor(p.y / n) * n : p.y;
    let m = unit === 'year' ? 0 : Math.floor((p.m - 1) / n) * n;
    for (let guard = 0; guard < 2000; guard++) {
      const t = Date.UTC(y, m, 1) - offset;
      if (t > max) break;
      if (t >= min) out.push(t);
      if (unit === 'year') y += n;
      else m += n;
    }
    return out;
  }
  const size = n * { min: MIN, hour: HOUR, day: DAY, week: 7 * DAY }[unit];
  const origin = unit === 'week' ? 4 * DAY : 0; // 1970-01-05 是周一
  let t = Math.ceil((min + offset - origin) / size) * size + origin - offset;
  for (; t <= max && out.length < 2000; t += size) out.push(t);
  return out;
}

function tickText(t, unit, prev, offset) {
  const p = dateParts(t, offset);
  if (unit === 'year') return { label: String(p.y), major: false };
  const newYear = prev === undefined || dateParts(prev, offset).y !== p.y;
  if (unit === 'month') {
    if (!newYear) return { label: `${p.m}月`, major: false };
    return { label: p.m === 1 ? `${p.y}年` : `${p.y}年${p.m}月`, major: true };
  }
  const md = `${two(p.m)}-${two(p.d)}`;
  if (unit === 'week' || unit === 'day') {
    return newYear ? { label: `${p.y}-${md}`, major: true } : { label: md, major: false };
  }
  if (p.h === 0 && p.mi === 0) return { label: md, major: true };
  return { label: `${two(p.h)}:${two(p.mi)}`, major: false };
}

/**
 * 时间刻度：不超过 maxCount 个，粒度自动在 分钟/小时/日/周/月/年 之间选。
 * 返回 {unit, step, ticks:[{t,label,major}]}；major 表示带着年份（分时图是日期）的那个。
 * 数据从 1 月 2 日开始时，也在起点标出这一年：比起点早不超过跨度 1% 的刻度收到起点上。
 */
export function timeTicks(min, max, maxCount = 6, { offset = 0, minUnit = 'min' } = {}) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return { unit: 'day', step: 1, ticks: [] };
  const start = LADDER.findIndex(([u]) => u === minUnit);
  const early = min - (max - min) * 0.01;
  let chosen = LADDER.at(-1);
  for (let i = Math.max(0, start); i < LADDER.length; i++) {
    const [unit, n, size] = LADDER[i];
    if ((max - min) / size > maxCount + 1) continue;
    if (ticksAt(early, max, unit, n, offset).length <= maxCount) {
      chosen = LADDER[i];
      break;
    }
  }
  const [unit, n] = chosen;
  const at = ticksAt(early, max, unit, n, offset);
  return { unit, step: n, ticks: at.map((t, i) => ({ t: Math.max(t, min), ...tickText(t, unit, at[i - 1], offset) })) };
}

/* ---------- 标签 ---------- */

/** 没有画布时估算文字宽度（Node 测试、首帧） */
export function estimateWidth(text, size = 12) {
  let w = 0;
  for (const ch of String(text)) {
    if (ch.codePointAt(0) > 0x2e7f) w += 1;
    else if (/[0-9+=<>~−–—]/.test(ch)) w += 0.63;
    else if (/[.,:;|!'’ ijl]/.test(ch)) w += 0.3;
    else if (/[A-Z%&@mw]/.test(ch)) w += 0.76;
    else w += 0.57;
  }
  return w * size;
}

/**
 * 把居中标签收进 [lo, hi]，再检查相邻间距。
 * items: [{x, w}]，返回各标签中心 x；有碰撞返回 null。
 */
export function placeLabels(items, lo, hi, gap = 14) {
  const out = [];
  let edge = -Infinity;
  for (const { x, w } of items) {
    const c = clamp(x, lo + w / 2, Math.max(lo + w / 2, hi - w / 2));
    if (c - w / 2 < edge + gap) return null;
    edge = c + w / 2;
    out.push(c);
  }
  return out;
}

/** 等距抽稀：返回要显示的下标。首个必留，末个放得下才补上 */
export function thinLabels(pos, widths, lo = -Infinity, hi = Infinity, gap = 10) {
  const n = pos.length;
  if (n <= 1) return n ? [0] : [];
  const fits = (idx) => placeLabels(idx.map((i) => ({ x: pos[i], w: widths[i] })), lo, hi, gap);
  const every = (k) => Array.from({ length: Math.ceil(n / k) }, (_, j) => j * k);
  const slot = Math.abs(pos[n - 1] - pos[0]) / (n - 1);
  const mean = widths.reduce((s, w) => s + w, 0) / n;
  let k = slot > 0 ? Math.max(1, Math.floor((mean + gap) / slot) - 1) : 1;
  while (k < n && !fits(every(k))) k++;
  const idx = every(k);
  if (idx.at(-1) !== n - 1 && fits([...idx, n - 1])) idx.push(n - 1);
  return idx;
}

const CJK = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const PIECES = new RegExp(`[${CJK}]|[^\\s${CJK}]+|\\s+`, 'g');

/** 可断行的最小单位：汉字一个一个，数字和西文整段 */
export const pieces = (text) => String(text ?? '').match(PIECES) ?? [];

/**
 * 折成至多 maxLines 行、每行不超过 maxW，各行尽量等长（分不匀时上行长一些）；折不下返回 null。
 * 中文可在任意字后断行，西文按词断。
 */
export function wrapText(text, maxW, maxLines, measure) {
  const s = String(text ?? '').trim();
  if (measure(s) <= maxW) return [s];
  const parts = pieces(s);
  const line = (a, b) => parts.slice(a, b).join('').trim();
  const split = (a, n) => {
    if (n === 1) {
      const l = line(a, parts.length);
      return { max: measure(l), lines: [l] };
    }
    let best = null;
    for (let b = a + 1; b <= parts.length - n + 1; b++) {
      const head = line(a, b);
      const w = measure(head);
      if (w > maxW) break;
      const rest = split(b, n - 1);
      if (!rest) continue;
      const max = Math.max(w, rest.max);
      if (!best || max < best.max + 0.01) best = { max, lines: [head, ...rest.lines] };
    }
    return best;
  };
  for (let n = 2; n <= Math.min(maxLines, parts.length); n++) {
    const r = split(0, n);
    if (r && r.max <= maxW) return r.lines;
  }
  return null;
}

/** 放不下时截短加省略号 */
export function ellipsis(text, maxW, measure) {
  const s = String(text ?? '');
  if (measure(s) <= maxW) return s;
  const chars = [...s];
  let a = 0;
  let b = chars.length;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (measure(`${chars.slice(0, m).join('').trimEnd()}…`) <= maxW) a = m;
    else b = m - 1;
  }
  return a ? `${chars.slice(0, a).join('').trimEnd()}…` : '';
}

/** 标签文字里是否已经写了这个数（含百分数、万、亿的写法），避免参考线重复标数 */
export function mentions(label, v) {
  const found = String(label ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? [];
  const a = Math.abs(v);
  return found.some((t) => {
    const n = Number(t);
    const tol = 0.51 * 10 ** -((t.split('.')[1] ?? '').length);
    return [1, 100, 1e-4, 1e-8].some((k) => Math.abs(n - a * k) <= Math.min(tol, Math.max(a * k * 0.02, 1e-9)));
  });
}

/* ---------- 折线 ---------- */

/**
 * 像素坐标 → 若干连续段（NaN 处断开），每段是 [x0,y0,x1,y1,…]。
 * 点数过多时每个像素列只留首、最低、最高、末四点：形状不丢，路径变短。
 */
export function segments(xs, ys, maxPoints = 2000) {
  const out = [];
  const thin = xs.length > maxPoints;
  let seg = null;
  let col = NaN;
  let first = 0;
  let last = 0;
  let low = 0;
  let high = 0;
  const flush = () => {
    if (!seg || Number.isNaN(col)) return;
    const keep = [first, Math.min(low, high), Math.max(low, high), last];
    keep.forEach((i, k) => {
      if (k === 0 || i !== keep[k - 1]) seg.push(xs[i], ys[i]);
    });
  };
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) {
      if (thin) flush();
      seg = null;
      col = NaN;
      continue;
    }
    if (!seg) out.push(seg = []);
    if (!thin) {
      seg.push(xs[i], ys[i]);
      continue;
    }
    const c = Math.floor(xs[i]);
    if (c !== col) {
      flush();
      col = c;
      first = last = low = high = i;
    } else {
      last = i;
      if (ys[i] < ys[low]) low = i;
      if (ys[i] > ys[high]) high = i;
    }
  }
  if (thin) flush();
  return out;
}

const r1 = (v) => Math.round(v * 10) / 10;

export function linePath(segs) {
  let d = '';
  for (const s of segs) {
    d += `M${r1(s[0])},${r1(s[1])}`;
    if (s.length === 2) d += 'h.01';
    for (let i = 2; i < s.length; i += 2) d += `L${r1(s[i])},${r1(s[i + 1])}`;
  }
  return d;
}

export function areaPath(segs, y0) {
  let d = '';
  for (const s of segs) {
    if (s.length < 4) continue;
    d += `M${r1(s[0])},${r1(y0)}`;
    for (let i = 0; i < s.length; i += 2) d += `L${r1(s[i])},${r1(s[i + 1])}`;
    d += `L${r1(s[s.length - 2])},${r1(y0)}Z`;
  }
  return d;
}

/** 上下两条边之间的带状区域，任一边缺失处断开 */
export function bandPath(xs, los, his) {
  let d = '';
  let from = -1;
  const close = (to) => {
    if (from < 0 || to - from < 1) return;
    d += `M${r1(xs[from])},${r1(his[from])}`;
    for (let i = from + 1; i <= to; i++) d += `L${r1(xs[i])},${r1(his[i])}`;
    for (let i = to; i >= from; i--) d += `L${r1(xs[i])},${r1(los[i])}`;
    d += 'Z';
  };
  for (let i = 0; i <= xs.length; i++) {
    const ok = i < xs.length && Number.isFinite(xs[i]) && Number.isFinite(los[i]) && Number.isFinite(his[i]);
    if (ok && from < 0) from = i;
    if (!ok && from >= 0) {
      close(i - 1);
      from = -1;
    }
  }
  return d;
}

/** 柱形路径：数据端圆角，贴基线的一端方角。y0 是基线，y1 是数据端 */
export function columnPath(x, w, y0, y1, radius = 4) {
  const h = Math.abs(y1 - y0);
  const r = Math.min(radius, w / 2, h);
  const s = y1 <= y0 ? 1 : -1; // 1 向上，-1 向下
  const f = (v) => Math.round(v * 100) / 100;
  return `M${f(x)},${f(y0)}V${f(y1 + s * r)}Q${f(x)},${f(y1)} ${f(x + r)},${f(y1)}H${f(x + w - r)}Q${f(x + w)},${f(y1)} ${f(x + w)},${f(y1 + s * r)}V${f(y0)}Z`;
}

/** 横向条形：同上，x0 是基线 */
export function rowPath(y, h, x0, x1, radius = 4) {
  const w = Math.abs(x1 - x0);
  const r = Math.min(radius, h / 2, w);
  const s = x1 >= x0 ? -1 : 1;
  const f = (v) => Math.round(v * 100) / 100;
  return `M${f(x0)},${f(y)}H${f(x1 + s * r)}Q${f(x1)},${f(y)} ${f(x1)},${f(y + r)}V${f(y + h - r)}Q${f(x1)},${f(y + h)} ${f(x1 + s * r)},${f(y + h)}H${f(x0)}Z`;
}

/* ---------- 直方图分箱 ---------- */

/**
 * bins 不传时按 Freedman–Diaconis 估计并取整齐步长；传数字就用那么多箱。
 * split 落在范围内时保证它是箱边。极端离群值并入首尾两箱（openLo / openHi），主体不被压扁。
 */
export function makeBins(values, { bins, split } = {}) {
  const v = [];
  for (let i = 0; i < (values?.length ?? 0); i++) {
    const x = toNum(values[i]);
    if (Number.isFinite(x)) v.push(x);
  }
  if (!v.length) return [];
  v.sort((a, b) => a - b);
  const min = v[0];
  const max = v[v.length - 1];
  if (min === max) {
    const d = niceStep(Math.abs(min) * 0.05 || 1) / 2;
    return [{ lo: min - d, hi: min + d, n: v.length }];
  }
  const q1 = quantileSorted(v, 0.25);
  const q3 = quantileSorted(v, 0.75);
  const iqr = q3 - q1;
  const a = iqr > 0 ? Math.max(min, q1 - 6 * iqr) : min;
  const b = iqr > 0 ? Math.min(max, q3 + 6 * iqr) : max;
  const auto = iqr > 0 ? Math.ceil((b - a) / (2 * iqr * v.length ** (-1 / 3))) : Math.ceil(Math.sqrt(v.length));
  const want = bins > 0 ? Math.round(bins) : clamp(auto, 6, 48);
  const step = bins > 0 ? (b - a) / want : niceStep((b - a) / want);
  const inside = Number.isFinite(split) && split > a && split < b;
  const origin = inside ? split : bins > 0 ? a : 0;
  const k0 = Math.floor((a - origin) / step + 1e-9);
  const k1 = Math.max(k0 + 1, Math.ceil((b - origin) / step - 1e-9));
  const out = Array.from({ length: k1 - k0 }, (_, i) => ({
    lo: clean(origin + (k0 + i) * step), hi: clean(origin + (k0 + i + 1) * step), n: 0,
  }));
  for (const x of v) out[clamp(Math.floor((x - origin) / step + 1e-9) - k0, 0, out.length - 1)].n++;
  if (a > min) out[0].openLo = true;
  if (b < max) out[out.length - 1].openHi = true;
  return out;
}

/* ---------- 矩形树图 ---------- */

/** 正方化布局：values 与返回的矩形按下标对应，面积与数值成正比 */
export function squarify(values, x, y, w, h) {
  const out = values.map(() => ({ x, y, w: 0, h: 0 }));
  const order = values.map((v, i) => i).filter((i) => values[i] > 0).sort((a, b) => values[b] - values[a]);
  const total = order.reduce((s, i) => s + values[i], 0);
  if (!(total > 0) || !(w > 0) || !(h > 0)) return out;
  const k = (w * h) / total;
  const worst = (row, sum, side) => {
    const t = sum / side;
    return Math.max(...[row[0], row[row.length - 1]].map((i) => {
      const len = (values[i] * k) / t;
      return Math.max(t / len, len / t);
    }));
  };
  const box = { x, y, w, h };
  let at = 0;
  while (at < order.length) {
    const side = Math.min(box.w, box.h);
    const row = [order[at++]];
    let sum = values[row[0]] * k;
    while (at < order.length) {
      const next = order[at];
      const grown = sum + values[next] * k;
      if (worst([...row, next], grown, side) > worst(row, sum, side)) break;
      row.push(next);
      sum = grown;
      at++;
    }
    const thick = at >= order.length ? (box.w >= box.h ? box.w : box.h) : sum / side;
    let pos = 0;
    for (const i of row) {
      const len = (values[i] * k) / (sum / side);
      out[i] = box.w >= box.h
        ? { x: box.x, y: box.y + pos, w: thick, h: len }
        : { x: box.x + pos, y: box.y, w: len, h: thick };
      pos += len;
    }
    if (box.w >= box.h) {
      box.x += thick;
      box.w = Math.max(0, box.w - thick);
    } else {
      box.y += thick;
      box.h = Math.max(0, box.h - thick);
    }
  }
  return out;
}

/** 两级布局：先按组分大块，组内留标题条，再排各项。返回 {groups, tiles}（tiles 带原下标 i） */
export function treemapLayout(items, w, h, { strip = 20, gap = 2, groupGap = 6 } = {}) {
  const val = items.map((d) => Math.max(0, toNum(d.value) || 0));
  const names = [];
  const byGroup = new Map();
  items.forEach((d, i) => {
    if (!(val[i] > 0)) return;
    const g = d.group ?? '';
    if (!byGroup.has(g)) {
      byGroup.set(g, []);
      names.push(g);
    }
    byGroup.get(g).push(i);
  });
  const grouped = names.some((g) => g !== '');
  const sums = names.map((g) => byGroup.get(g).reduce((s, i) => s + val[i], 0));
  const pad = grouped ? groupGap / 2 : 0;
  const boxes = grouped ? squarify(sums, -pad, -pad, w + 2 * pad, h + 2 * pad) : [{ x: 0, y: 0, w, h }];
  const groups = [];
  const tiles = [];
  names.forEach((name, g) => {
    const b = boxes[g] ?? boxes[0];
    const box = { x: b.x + pad, y: b.y + pad, w: Math.max(0, b.w - 2 * pad), h: Math.max(0, b.h - 2 * pad) };
    const label = grouped && name !== '' && box.w >= 40 && box.h >= strip + 26;
    groups.push({ name, ...box, label, total: sums[g] });
    const top = label ? strip : 0;
    const ids = byGroup.get(name);
    const half = gap / 2;
    squarify(ids.map((i) => val[i]), box.x - half, box.y + top - half, box.w + gap, box.h - top + gap).forEach((r, j) => {
      tiles.push({ i: ids[j], g, x: r.x + half, y: r.y + half, w: Math.max(0, r.w - gap), h: Math.max(0, r.h - gap) });
    });
  });
  return { groups, tiles };
}

/** 方向键：从第 i 个矩形或点出发，找该方向上最近的一个；没有就停在原地 */
export function neighbor(points, i, key) {
  const from = points[i];
  if (!from) return points.length ? 0 : -1;
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  let best = i;
  let score = Infinity;
  points.forEach((p, j) => {
    if (j === i) return;
    const along = sign * (horizontal ? p.x - from.x : p.y - from.y);
    const across = Math.abs(horizontal ? p.y - from.y : p.x - from.x);
    if (along <= 0.5) return;
    const s = along + across * 2;
    if (s < score) {
      score = s;
      best = j;
    }
  });
  return best;
}

/* ---------- 提示框 ---------- */

/**
 * 提示框左上角（视口坐标）。优先放锚点右侧，放不下换左侧，再不行贴边；
 * 触屏时抬到手指上方，免得被挡住。
 */
export function placeTip({ ax, ay, w, h, vw, vh, touch = false, gap = 14, pad = 8 }) {
  let x = ax + gap;
  if (x + w > vw - pad) x = ax - gap - w;
  if (x < pad) x = ax - w / 2;
  x = clamp(x, pad, Math.max(pad, vw - pad - w));
  let y = touch ? ay - h - 28 : ay - h / 2;
  y = clamp(y, pad, Math.max(pad, vh - pad - h));
  return { x, y };
}
