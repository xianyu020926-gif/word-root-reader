// 数字、日期、方向的统一格式。非有限数一律显示 —。
import { currencyMeta } from './currencies.js';

const DASH = '—';
const MINUS = '−';
const cache = new Map();

function nf(dp, min = dp) {
  const key = `${dp}/${min}`;
  if (!cache.has(key)) {
    cache.set(key, new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: dp }));
  }
  return cache.get(key);
}

const ok = x => typeof x === 'number' && Number.isFinite(x);
const abs = (x, dp) => nf(dp).format(Math.abs(x));
// 舍入后为 0 的数不带符号，避免出现 "−0.00%"
const signOf = (x, dp) => (Math.abs(x) < 0.5 * 10 ** -dp ? 0 : Math.sign(x));

function plain(x, dp) {
  return (signOf(x, dp) < 0 ? MINUS : '') + abs(x, dp);
}
function signed(x, dp) {
  const s = signOf(x, dp);
  return (s > 0 ? '+' : s < 0 ? MINUS : '') + abs(x, dp);
}

function scaled(x) {
  const a = Math.abs(x);
  if (a >= 1e12) return [x / 1e12, ' 万亿'];
  if (a >= 1e8) return [x / 1e8, ' 亿'];
  if (a >= 1e4) return [x / 1e4, ' 万'];
  return [x, ''];
}

const pad = n => String(n).padStart(2, '0');

/** 本地 Date → 'YYYY-MM-DD' */
export function toDateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const today = () => toDateStr(new Date());
/** 'YYYY-MM-DD' → 本地零点 Date */
export function parseDate(s) {
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(String(s ?? ''));
  return m ? new Date(+m[1], +m[2] - 1, +(m[3] ?? 1)) : new Date(NaN);
}
export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
/** 月末对齐：1 月 31 日加一个月是 2 月最后一天 */
export function addMonths(s, n) {
  const d = parseDate(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return toDateStr(d);
}
const utcDay = s => {
  const d = parseDate(s);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
};
export const daysBetween = (a, b) => utcDay(b) - utcDay(a);
export const ym = s => String(s ?? '').slice(0, 7);

export const dir = x => (!ok(x) || x === 0 ? 'flat' : x > 0 ? 'up' : 'down');
/** 涨跌幅的方向：四舍五入后是 0.00% 就算平盘 */
export const pctDir = x => dir(Math.round(x * 1e4));
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

let seq = 0;
export function uid(prefix = '') {
  seq = (seq + 1) % 46656;
  return prefix + Date.now().toString(36) + seq.toString(36).padStart(3, '0') + Math.random().toString(36).slice(2, 6);
}

export const fmt = {
  num: (x, dp = 2) => (ok(x) ? plain(x, dp) : DASH),
  int: x => (ok(x) ? plain(x, 0) : DASH),
  /** 最多 dp 位小数，去掉末尾的 0 */
  trim: (x, dp = 4) => (ok(x) ? (x < 0 ? MINUS : '') + nf(dp, 0).format(Math.abs(x)) : DASH),
  pct: (x, dp = 2) => (ok(x) ? `${plain(x * 100, dp)}%` : DASH),
  spct: (x, dp = 2) => (ok(x) ? `${signed(x * 100, dp)}%` : DASH),
  signed: (x, dp = 2) => (ok(x) ? signed(x, dp) : DASH),

  money(x, ccy = 'CNY', dp = currencyMeta(ccy).dp) {
    if (!ok(x)) return DASH;
    return (signOf(x, dp) < 0 ? MINUS : '') + currencyMeta(ccy).sign + abs(x, dp);
  },
  smoney(x, ccy = 'CNY', dp = currencyMeta(ccy).dp) {
    if (!ok(x)) return DASH;
    const s = signOf(x, dp);
    return (s > 0 ? '+' : s < 0 ? MINUS : '') + currencyMeta(ccy).sign + abs(x, dp);
  },
  compact(x, dp = 2) {
    if (!ok(x)) return DASH;
    const [v, unit] = scaled(x);
    return plain(v, unit ? dp : Math.abs(v) < 100 && !Number.isInteger(v) ? dp : 0) + unit;
  },
  cmoney(x, ccy = 'CNY', dp = 2) {
    if (!ok(x)) return DASH;
    const [v, unit] = scaled(x);
    const d = unit ? dp : currencyMeta(ccy).dp;
    return (signOf(v, d) < 0 ? MINUS : '') + currencyMeta(ccy).sign + abs(v, d) + unit;
  },
  price(inst, x) {
    const dp = inst && typeof inst === 'object' ? inst.dp ?? 2 : priceDp(inst);
    return ok(x) ? plain(x, dp) : DASH;
  },

  date(d) {
    if (typeof d === 'number') return toDateStr(new Date(d));
    return d ? String(d).slice(0, 10) : DASH;
  },
  time(ms) {
    if (!ok(ms)) return DASH;
    const d = new Date(ms);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  },
  dt(ms) {
    if (!ok(ms)) return DASH;
    const d = new Date(ms);
    return `${toDateStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },
  ago(ms) {
    if (!ok(ms)) return DASH;
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return '刚刚';
    if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
    if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
    if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
    return toDateStr(new Date(ms));
  },
  month(s) {
    const m = /^(\d{4})-(\d{2})/.exec(String(s ?? ''));
    return m ? `${m[1]} 年 ${+m[2]} 月` : DASH;
  },
};

// market.js 启动时注入，避免循环依赖
let priceDp = () => 2;
export function setPriceDp(fn) {
  priceDp = fn;
}
