// K 线图的纯计算部分：视口、价格刻度、时间刻度、时间与序号换算。不碰 DOM，可在 Node 里测试。
import { fmt, clamp } from '../core/format.js';

export { fmt, clamp };
export const DAY = 86400000;
const BEIJING = 8 * 3600000;

/* ---------- 数据 ---------- */

/** 行情应按时间升序；遇到乱序、重复或缺时间的数据先整理一遍，正常数据原样返回 */
export function cleanBars(bars) {
  if (!Array.isArray(bars)) return [];
  const fine = bars.every((b, i) => Number.isFinite(b?.t) && (i === 0 || b.t > bars[i - 1].t));
  if (fine) return bars;
  const byTime = new Map(bars.filter((b) => Number.isFinite(b?.t)).map((b) => [b.t, b]));
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/** 序号最大的 i，使 list[i].t <= t；都比 t 晚时返回 -1 */
export function floorIndex(list, t) {
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t <= t) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

/** 旧数据的第 i 根对应新数据的第 i + shift 根；对不上返回 null */
export function alignShift(prev, next) {
  for (let i = prev.length - 1; i >= Math.max(0, prev.length - 3); i--) {
    const j = floorIndex(next, prev[i].t);
    if (j >= 0 && next[j].t === prev[i].t) return j - i;
  }
  return null;
}

/** 两份 K 线内容是否完全一样。从末尾比起，来了新价时第一步就能分出来 */
export function sameBars(a, b) {
  if (a.length !== b.length) return false;
  for (let i = a.length - 1; i >= 0; i--) {
    if (a[i] !== b[i] && !['t', 'c', 'o', 'h', 'l', 'v'].every((k) => Object.is(a[i][k], b[i][k]))) return false;
  }
  return true;
}

/** 抽查重合部分的收盘价，判断是同一标的的更新，还是换了标的 */
export function sameSeries(prev, next, shift) {
  const from = Math.max(0, -shift);
  const to = Math.min(prev.length - 2, next.length - 1 - shift); // 末根可能还在变，不比较
  if (to < from) return prev.length === 1 && next.length >= 1;
  return [from, (from + to) >> 1, to].every((i) => {
    const a = prev[i].c, b = next[i + shift].c;
    return a === b || (Number.isNaN(a) && Number.isNaN(b));
  });
}

/** 一段数值的 [最小, 最大]，忽略缺失；全缺返回 null */
export function extent(values, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, i0); i <= Math.min(values.length - 1, i1); i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo <= hi ? [lo, hi] : null;
}

/** 平均 K 线 */
export function heikin(bars) {
  let prev = null; // 最近一根有效的，缺失的跳过，不让 NaN 一路传下去
  return bars.map((b) => {
    const c = (b.o + b.h + b.l + b.c) / 4;
    if (!Number.isFinite(c)) return { ...b, o: NaN, h: NaN, l: NaN, c: NaN };
    const o = prev ? (prev.o + prev.c) / 2 : (b.o + b.c) / 2;
    prev = { ...b, o, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), c };
    return prev;
  });
}

/** 从数据里推断价格小数位 */
export function guessDp(bars) {
  let dp = 0, price = 0;
  for (const b of bars.slice(-60)) {
    if (!Number.isFinite(b.c)) continue;
    price = Math.abs(b.c);
    const s = String(+b.c.toFixed(8));
    dp = Math.max(dp, s.includes('.') ? s.length - s.indexOf('.') - 1 : 0);
  }
  if (dp <= 4) return Math.max(2, dp);
  return price >= 100 ? 2 : price >= 1 ? 4 : 6; // 复权或换算出来的长小数，按量级取
}

/* ---------- 视口 ---------- */

/** 横向视口。坐标以"根"为单位，第 i 根占 [i-0.5, i+0.5]，right 是绘图区右边缘的坐标 */
export class Viewport {
  constructor(pad = 5) {
    this.pad = pad; // 右侧默认留白
    this.w = 0;
    this.n = 0;
    this.spacing = 8; // 每根占用的像素
    this.right = 0;
  }

  get span() { return this.w / this.spacing; }
  get left() { return this.right - this.span; }
  get edge() { return this.n - 0.5 + this.pad; }
  /** 最后一根是否在画面内；在的话新数据到来时跟着走 */
  get pinned() { return this.right >= this.n - 1; }

  x(i) { return this.w - (this.right - i) * this.spacing; }
  index(x) { return this.right - (this.w - x) / this.spacing; }

  /** 至少露出一部分的 K 线序号范围 */
  range() {
    return [
      Math.max(0, Math.floor(this.left - 0.5 + 1e-6) + 1),
      Math.min(this.n - 1, Math.ceil(this.right + 0.5 - 1e-6) - 1),
    ];
  }

  /** 中心在画面内的 K 线序号范围 */
  inside() {
    return [Math.max(0, Math.ceil(this.left - 1e-6)), Math.min(this.n - 1, Math.floor(this.right + 1e-6))];
  }

  limits() {
    const all = this.w / (this.n + this.pad + 1);
    return [clamp(all, 0.01, 6), Math.max(24, this.w / 6)];
  }

  setCount(count, widest = Infinity) {
    if (!(this.w > 0)) return;
    this.spacing = Math.min(this.w / (Math.max(1, count) + this.pad), widest);
    this.right = this.edge;
    this.clamp();
  }

  clamp() {
    const [lo, hi] = this.limits();
    this.spacing = clamp(this.spacing, lo, hi);
    // 两头都不能把 K 线拖没：左侧最多空出 40%，右侧最多空出 70%
    const max = this.n - 0.5 + Math.max(this.pad, this.span * 0.7);
    const min = Math.min(this.edge, this.span * 0.6 - 0.5);
    this.right = clamp(this.right, min, max);
  }

  pan(px) {
    this.right -= px / this.spacing;
    this.clamp();
  }

  /** 以 x 处为锚点缩放，返回是否有变化 */
  zoomAt(x, factor) {
    const [lo, hi] = this.limits();
    const next = clamp(this.spacing * factor, lo, hi);
    if (!(next > 0) || Math.abs(next - this.spacing) < 1e-9) return false;
    const before = this.right;
    const anchor = this.index(x);
    this.spacing = next;
    this.right = anchor + (this.w - x) / next;
    if (factor < 1) {
      // 缩小时优先用 K 线填满画面，不扩大两侧空白
      this.right = Math.min(this.right, Math.max(before, this.edge));
      this.right = Math.max(this.right, Math.min(this.edge, this.span - 0.5));
    }
    this.clamp();
    return true;
  }

  /** 数据变成 n 根、旧序号整体平移 shift 后，保持画面不动；原本贴着右边的继续贴着 */
  update(n, shift) {
    const last = this.n - 1 + shift; // 旧末根在新数据里的位置
    const pinned = this.pinned;
    this.n = n;
    this.right += shift + (pinned ? n - 1 - last : 0);
    this.clamp();
  }
}

/* ---------- 价格刻度 ---------- */

/** 纵向刻度。lo/hi 存变换后的值：对数模式下是 ln(价格) */
export class PriceScale {
  constructor() {
    this.log = false;
    this.lo = 0;
    this.hi = 1;
    this.top = 0;
    this.bottom = 100;
    this.manual = false; // 用户拖过价格轴后不再自动适应
  }

  y(p) {
    const v = this.log ? Math.log(p) : p;
    return this.bottom - ((v - this.lo) / (this.hi - this.lo)) * (this.bottom - this.top);
  }

  p(y) {
    const v = this.lo + ((this.bottom - y) / (this.bottom - this.top)) * (this.hi - this.lo);
    return this.log ? Math.exp(v) : v;
  }

  fit(min, max) {
    if (!(min <= max)) [min, max] = [0, 1];
    const eps = Math.max(Math.abs(min), Math.abs(max)) * 1e-9;
    if (max - min <= eps) {
      const e = Math.abs(min) * 0.01 || 1; // 一字板或常数序列
      [min, max] = [min - e, max + e];
    }
    this.lo = this.log ? Math.log(min) : min;
    this.hi = this.log ? Math.log(max) : max;
  }

  /** 以中点为锚缩放，k > 1 时范围变大 */
  zoom(k) {
    const mid = (this.lo + this.hi) / 2;
    const half = ((this.hi - this.lo) / 2) * k;
    if (!(half > Math.abs(mid) * 1e-7) || half > (this.log ? 12 : 1e15)) return;
    this.lo = mid - half;
    this.hi = mid + half;
    this.manual = true;
  }

  shift(dy) {
    const d = (dy / (this.bottom - this.top)) * (this.hi - this.lo);
    this.lo += d;
    this.hi += d;
    this.manual = true;
  }
}

/** 写出这个数至少需要几位小数 */
export const decimals = (v) => {
  const s = String(+v.toPrecision(10));
  const e = /e-(\d+)$/.exec(s);
  return e ? +e[1] : s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
};

/** 不小于 raw 的整齐步长；dp 限制步长不能比显示精度更细 */
export function niceStep(raw, dp = 10) {
  const min = 10 ** -dp;
  if (!(raw > 0) || !Number.isFinite(raw)) return min;
  const e = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) {
    const step = +(m * e).toPrecision(6);
    if (step >= raw * (1 - 1e-9) && step >= min * (1 - 1e-9) && decimals(step) <= dp) return step;
  }
  return min;
}

/** 等差刻度 */
export function linearTicks(lo, hi, step) {
  const out = [];
  if (!(step > 0) || !(hi >= lo) || (hi - lo) / step > 500) return out;
  for (let k = Math.ceil(lo / step - 1e-9); k <= Math.floor(hi / step + 1e-9); k++) out.push(+(k * step).toPrecision(12));
  return out;
}

/** y0（下）到 y1（上）之间的价格刻度，相邻至少隔 gap 像素。对数坐标跨度不大时仍用等差刻度，跨度大时逐级放大步长 */
export function priceTicks(scale, gap, dp, y0 = scale.bottom, y1 = scale.top) {
  const lo = scale.p(y0), hi = scale.p(y1);
  const height = y0 - y1;
  if (!(height > 0) || !(hi > lo)) return [];
  if (!scale.log) return linearTicks(lo, hi, niceStep(((hi - lo) * gap) / height, dp));
  if (hi < lo * 2.5) return linearTicks(lo, hi, niceStep(hi - scale.p(y1 + gap), dp));
  const out = [];
  let p = lo;
  for (let guard = 0; guard < 100; guard++) {
    const step = niceStep(scale.p(scale.y(p) - gap) - p, dp);
    p = +((Math.floor(p / step + 1e-9) + 1) * step).toPrecision(12);
    if (p > hi) break;
    if (!out.length || scale.y(out[out.length - 1]) - scale.y(p) >= gap * 0.8) out.push(p);
  }
  return out;
}

/** 百分比坐标：base 为 0% 的价格，返回 [{p, r}] */
export function percentTicks(scale, gap, base, y0 = scale.bottom, y1 = scale.top) {
  const lo = scale.p(y0) / base - 1, hi = scale.p(y1) / base - 1;
  if (!(y0 > y1)) return [];
  const step = niceStep(((hi - lo) * gap) / (y0 - y1), 4);
  const out = [];
  for (const r of linearTicks(lo, hi, step)) {
    const p = base * (1 + r);
    if (!out.length || scale.y(out[out.length - 1].p) - scale.y(p) >= gap * 0.7) out.push({ p, r });
  }
  return out;
}

/** 轴上的标签去重叠：按 y 排序后把挤在一起的推开，整体留在 [lo, hi]。返回与 ys 对应的新位置 */
export function spreadLabels(ys, gap, lo, hi) {
  const order = ys.map((y, i) => i).sort((a, b) => ys[a] - ys[b]);
  const place = (c) => {
    const half = ((c.ids.length - 1) * gap) / 2;
    c.mid = clamp(c.sum / c.ids.length, lo + half, Math.max(lo + half, hi - half));
    c.from = c.mid - half;
    c.to = c.mid + half;
    return c;
  };
  const groups = [];
  for (const i of order) {
    let g = place({ ids: [i], sum: ys[i] });
    while (groups.length && groups[groups.length - 1].to + gap > g.from) {
      const p = groups.pop();
      g = place({ ids: [...p.ids, ...g.ids], sum: p.sum + g.sum });
    }
    groups.push(g);
  }
  const out = new Array(ys.length);
  for (const g of groups) g.ids.forEach((i, k) => { out[i] = g.from + k * gap; });
  return out;
}

/* ---------- 时间 ---------- */

// seq：不显示日期，只数第几天。第 n 天的 t 是 n × DAY，起点之前是 0 和负数（K 线训练用）
const STEP = { '1d': DAY, '1w': 7 * DAY, '1mo': 30.4375 * DAY, seq: DAY };
const NAMES = { '1d': '日 K', '1w': '周 K', '1mo': '月 K', seq: '日 K' };
const nth = (t) => Math.round(t / DAY);
const p2 = (v) => String(v).padStart(2, '0');

export function isIntraday(interval) {
  return /^\d+(m|min|h)$/.test(interval ?? '');
}
export function intervalName(interval) {
  const m = /^(\d+)(m|min|h)$/.exec(interval ?? '');
  return m ? `${m[1]} ${m[2] === 'h' ? '小时' : '分钟'}` : NAMES[interval] ?? '';
}

/** 相邻两根的典型间隔 */
export function barStep(bars, interval) {
  const m = /^(\d+)(m|min|h)$/.exec(interval ?? '');
  if (m) return +m[1] * (m[2] === 'h' ? 60 : 1) * 60000;
  if (STEP[interval]) return STEP[interval];
  const gaps = bars.slice(-60).map((b, i, a) => (i ? b.t - a[i - 1].t : 0)).filter((d) => d > 0).sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1] : DAY;
}

/** 日线及以上的 t 是 UTC 零点，按 UTC 取年月日；日内的 t 是真实时刻，按北京时间取 */
export function dateParts(t, intraday) {
  const d = new Date(intraday ? t + BEIJING : t);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay(),
    H: d.getUTCHours(), M: d.getUTCMinutes(),
  };
}

/** 十字光标和朗读用的完整时间 */
export function barText(t, interval) {
  if (!Number.isFinite(t)) return '—';
  if (interval === 'seq') return nth(t) > 0 ? `第 ${nth(t)} 天` : `开始前 ${1 - nth(t)} 天`;
  const intraday = isIntraday(interval);
  const p = dateParts(t, intraday);
  const month = `${p.y}-${p2(p.m)}`;
  if (interval === '1mo') return month;
  const day = `${month}-${p2(p.d)}`;
  if (intraday) return `${day} ${p2(p.H)}:${p2(p.M)}`;
  return interval === '1w' ? day : `${day} 周${'日一二三四五六'[p.w]}`;
}

/** 锚点时间 → 序号（整数，落在哪根就是哪根）；超出数据两端按 step 外推 */
export function timeToIndex(bars, t, interval, step) {
  const n = bars.length;
  if (!n || !Number.isFinite(t)) return NaN;
  if (!isIntraday(interval) && t % DAY !== 0) t = Math.floor((t + BEIJING) / DAY) * DAY; // 日内锚点归到所属的北京日期
  const last = bars[n - 1].t;
  if (t > last) return n - 1 + Math.floor((t - last) / step + 1e-6);
  if (t < bars[0].t) return -Math.ceil((bars[0].t - t) / step - 1e-6);
  return floorIndex(bars, t);
}

export function indexToTime(bars, i, step) {
  const n = bars.length;
  if (!n) return NaN;
  if (i < 0) return Math.round(bars[0].t + i * step);
  if (i > n - 1) return Math.round(bars[n - 1].t + (i - n + 1) * step);
  return bars[Math.round(i)].t;
}

const QUARTER = { 7: 2, 4: 1, 10: 1 };
const weekday = (p) => (p.w + 6) % 7; // 周一为 0

/** 每根相对前一根跨过了多大的时间边界：60+ 年，50+ 月，40+ 日（日内）或 30+ 周，再往下是时、分 */
export function timeWeights(bars, interval) {
  if (interval === 'seq') return bars.map((b) => { const n = nth(b.t); return n % 100 === 0 ? 60 : n % 20 === 0 ? 40 : n % 10 === 0 ? 30 : n % 5 === 0 ? 20 : 1; });
  const intraday = isIntraday(interval);
  const out = new Array(bars.length);
  let a = null;
  for (let i = 0; i < bars.length; i++) {
    const b = dateParts(bars[i].t, intraday);
    out[i] = a ? weigh(a, b, intraday) : 1;
    a = b;
  }
  return out;
}
function weigh(a, b, intraday) {
  if (a.y !== b.y) return b.y % 10 === 0 ? 63 : b.y % 5 === 0 ? 62 : b.y % 2 === 0 ? 61 : 60;
  if (a.m !== b.m) return 50 + (QUARTER[b.m] ?? 0);
  if (a.d !== b.d) {
    const newWeek = weekday(b) < weekday(a) || b.d - a.d > 6;
    return intraday ? (newWeek ? 42 : 40) : newWeek ? 30 : 10;
  }
  if (a.H !== b.H) return b.H % 12 === 0 ? 33 : b.H % 6 === 0 ? 32 : b.H % 3 === 0 ? 31 : 30;
  return b.M % 30 === 0 ? 22 : b.M % 15 === 0 ? 21 : b.M % 5 === 0 ? 20 : 10;
}

/**
 * 从大边界到小边界依次放刻度，和已放的不足 minGap 根就跳过。
 * 同一级（年、月、周……）自己都放不全时不再用更细的一级补空，间隔才整齐。结果只取决于数据，平移时不闪动
 */
export function pickTicks(weights, minGap) {
  const levels = new Map();
  weights.forEach((w, i) => {
    if (w < 2) return;
    if (!levels.has(w)) levels.set(w, []);
    levels.get(w).push(i);
  });
  // 隔年放得下就用双数年，逢五的年份不优先
  const years = weights.flatMap((w, i) => (w >= 60 ? [i] : []));
  if (levels.has(62) && ((years.at(-1) - years[0]) / (years.length - 1)) * 2 >= minGap) {
    levels.set(60, [...(levels.get(60) ?? []), ...levels.get(62)].sort((a, b) => a - b));
    levels.delete(62);
  }
  let placed = [];
  let family = 0, crowded = false;
  for (const w of [...levels.keys()].sort((a, b) => b - a)) {
    const kin = Math.floor(w / 10);
    if (kin !== family) {
      if (crowded) break;
      family = kin;
    }
    const merged = [];
    let k = 0;
    for (const i of levels.get(w)) {
      while (k < placed.length && placed[k] < i) merged.push(placed[k++]);
      const prev = merged.length ? merged[merged.length - 1] : -Infinity;
      const next = k < placed.length ? placed[k] : Infinity;
      if (i - prev >= minGap && next - i >= minGap) merged.push(i);
      else if ([prev, next].some((j) => Math.abs(i - j) < minGap && Math.floor(weights[j] / 10) === kin)) crowded = true;
    }
    while (k < placed.length) merged.push(placed[k++]);
    placed = merged;
  }
  return placed;
}

/** 刻度文字。first 是画面里的第一个刻度，补上年份或日期，免得看不出是哪一段 */
export function tickText(t, weight, interval, first) {
  if (interval === 'seq') return { text: String(nth(t)), major: nth(t) === 0 };
  const intraday = isIntraday(interval);
  const p = dateParts(t, intraday);
  const day = `${p2(p.m)}-${p2(p.d)}`;
  if (intraday) {
    const clock = `${p2(p.H)}:${p2(p.M)}`;
    if (weight < 40) return { text: first ? `${day} ${clock}` : clock, major: false };
    return { text: weight >= 60 ? `${p.y}-${day}` : day, major: true };
  }
  if (weight >= 60) return { text: String(p.y), major: true };
  if (weight >= 50 || interval === '1mo') return { text: first ? `${p.y}-${p2(p.m)}` : `${p.m}月`, major: false };
  return { text: first ? `${p.y}-${day}` : day, major: false };
}

/** 时间跨度的说法：日线说天数，日内说小时、分钟 */
export function spanText(ms, interval) {
  const a = Math.abs(ms);
  if (!isIntraday(interval) || a >= 2 * DAY) return `${Math.round(a / DAY)} 天`;
  const min = Math.round(a / 60000);
  if (min < 60) return `${min} 分钟`;
  return min % 60 ? `${Math.floor(min / 60)} 小时 ${min % 60} 分` : `${min / 60} 小时`;
}

/** 大数：1.23万、4.56亿；trim 时去掉末尾的 0，给刻度用 */
export function bigNumber(v, trim, dp = 2) {
  const s = fmt.compact(v, dp).replace(' ', '');
  return trim ? s.replace(/(\.\d*?)0+(?=\D|$)/, '$1').replace(/\.(?=\D|$)/, '') : s;
}

/** 指标数值的显示精度取决于画面里的变化幅度 */
export function valueFormat(lo, hi, tight) {
  const size = Math.max(Math.abs(lo), Math.abs(hi));
  if (size >= 1e5) return (v) => bigNumber(v, false, tight ? 1 : 2);
  const span = hi - lo;
  const dp = span > 0 ? clamp(2 - Math.floor(Math.log10(span)), 2, 6) : 2;
  return (v) => fmt.num(v, size >= 1000 ? 2 : dp);
}
