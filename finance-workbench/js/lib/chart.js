// K 线图表页的纯计算：周期与区间、支撑压力、统计、形态表现、成交标记、指标设置与模板。
import { atr, indicator, volumeProfile } from './indicators.js';
import { barsPerYear, corr, cov, drawdown, logReturns, mean, returns, std, variance } from './stats.js';
import { clamp, fmt, uid } from '../core/format.js';

const DAY = 86400000;
const ok = Number.isFinite;

/* ---------- 周期与区间 ---------- */
export const MINUTES = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '60m': 60 };
export const INTERVAL_IDS = [...Object.keys(MINUTES), '1d', '1w', '1mo'];
export const RANGES = [
  { id: '1m', label: '1 月', days: 30 }, { id: '3m', label: '3 月', days: 91 }, { id: '6m', label: '6 月', days: 182 }, { id: 'ytd', label: '今年' },
  { id: '1y', label: '1 年', days: 365 }, { id: '3y', label: '3 年', days: 1096 }, { id: 'all', label: '全部' },
];

/** 区间起点，从最后一根 K 线往回数 */
export function rangeStart(id, last) {
  if (id === 'all') return -Infinity;
  if (id === 'ytd') return Date.UTC(new Date(last).getUTCFullYear(), 0, 1);
  return last - RANGES.find(r => r.id === id).days * DAY;
}
/** t >= from 的根数 */
export function countSince(bars, from) {
  let lo = 0, hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t < from) lo = mid + 1;
    else hi = mid;
  }
  return bars.length - lo;
}
/** 区间在当前周期下太疏（少于 20 根）或太密时换一个周期。n 是区间内的日线根数 */
export function rangeInterval(n, current, max = 1000) {
  const per = MINUTES[current] ? 1440 / MINUTES[current] : { '1w': 1 / 7, '1mo': 1 / 30 }[current] ?? 1;
  if (n * per >= 20 && n * per <= max) return current;
  return n <= max ? '1d' : n / 7 <= max ? '1w' : '1mo';
}

/** 把最新几根并进已有序列，没变化时返回原数组；中间断档（页面在后台太久）时返回 null，由调用方整体重读 */
export function mergeTail(bars, tail) {
  const last = bars[bars.length - 1];
  if (!tail.length) return bars;
  if (!last || tail[0].t > last.t) return null;
  const fresh = tail.filter(b => b.t >= last.t);
  if (!fresh.length) return bars;
  if (fresh.length === 1 && ['o', 'h', 'l', 'c', 'v'].every(k => Object.is(fresh[0][k], last[k]))) return bars;
  return [...bars.slice(0, -1), ...fresh];
}

/* ---------- 支撑与压力 ---------- */
export const PIVOT_KINDS = [{ id: 'classic', label: '经典' }, { id: 'fibonacci', label: '斐波那契' }, { id: 'camarilla', label: 'Camarilla' }];

/** 枢轴点，由上一周期的高低收算出，从高到低排列 */
export function pivots({ h, l, c }) {
  const r = h - l, p = (h + l + c) / 3, k = (r * 1.1) / 12;
  const rows = list => list.map(([name, price]) => ({ name, price }));
  return {
    classic: rows([['R3', h + 2 * (p - l)], ['R2', p + r], ['R1', 2 * p - l], ['P', p], ['S1', 2 * p - h], ['S2', p - r], ['S3', l - 2 * (h - p)]]),
    fibonacci: rows([['R3', p + r], ['R2', p + 0.618 * r], ['R1', p + 0.382 * r], ['P', p], ['S1', p - 0.382 * r], ['S2', p - 0.618 * r], ['S3', p - r]]),
    camarilla: rows([['R4', c + 6 * k], ['R3', c + 3 * k], ['R2', c + 2 * k], ['R1', c + k], ['S1', c - k], ['S2', c - 2 * k], ['S3', c - 3 * k], ['S4', c - 6 * k]]),
  };
}

/** 前高前低：左右各 k 根内的极值，相距不到 0.6 倍 ATR 的并成一档。above、below 都是由近到远 */
export function swingLevels(bars, { k = 5, count = 3 } = {}) {
  const n = bars.length;
  if (n < 2 * k + 2) return { above: [], below: [] };
  const price = bars[n - 1].c, points = [];
  for (let i = k; i < n - k; i++) {
    let top = true, bottom = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (bars[j].h >= bars[i].h) top = false;
      if (bars[j].l <= bars[i].l) bottom = false;
    }
    if (top) points.push({ price: bars[i].h, t: bars[i].t });
    if (bottom) points.push({ price: bars[i].l, t: bars[i].t });
  }
  const range = atr(bars, 14)[n - 1];
  const near = 0.6 * (range > 0 ? range : price * 0.01);
  const groups = [];
  for (const p of points.sort((a, b) => a.price - b.price)) {
    const g = groups[groups.length - 1];
    if (g && p.price - g.sum / g.touches <= near) {
      g.sum += p.price;
      g.touches++;
      g.t = Math.max(g.t, p.t);
    } else groups.push({ sum: p.price, touches: 1, t: p.t });
  }
  const levels = groups.map(g => ({ price: g.sum / g.touches, touches: g.touches, t: g.t }));
  return { above: levels.filter(l => l.price > price).slice(0, count), below: levels.filter(l => l.price <= price).slice(-count).reverse() };
}

/** 成交密集区：poc 是成交量最大的价位，low 到 high 从它向两侧扩展到占总量的 share。没有成交量时为 null */
export function valueArea(bars, bins = 30, share = 0.7) {
  const rows = volumeProfile(bars, bins);
  const total = rows.reduce((s, r) => s + r.v, 0);
  if (!(total > 0)) return null;
  let a = rows.reduce((m, r, i) => (r.v > rows[m].v ? i : m), 0), b = a, sum = rows[a].v;
  const poc = (rows[a].lo + rows[a].hi) / 2;
  while (sum < share * total && (a > 0 || b < rows.length - 1)) {
    const down = rows[a - 1]?.v ?? -1, up = rows[b + 1]?.v ?? -1;
    sum += up > down ? rows[++b].v : rows[--a].v;
  }
  return { poc, low: rows[a].lo, high: rows[b].hi };
}

/* ---------- 统计 ---------- */

/** 各周期涨幅 → [[名称, 涨幅]]。前几项按根数，今年和 1、3 年按日期 */
export function periodReturns(bars) {
  const n = bars.length, last = bars[n - 1];
  if (!n) return [];
  const back = k => (n > k ? last.c / bars[n - 1 - k].c - 1 : NaN);
  const since = t => {
    const i = n - countSince(bars, t + 1) - 1;
    return i >= 0 ? last.c / bars[i].c - 1 : NaN;
  };
  return [
    ['1 日', back(1)], ['5 日', back(5)], ['20 日', back(20)], ['60 日', back(60)], ['今年', since(rangeStart('ytd', last.t) - 1)],
    ['1 年', since(last.t - 365 * DAY)], ['3 年', since(last.t - 1096 * DAY)],
  ];
}

/** 波动、位置、与基准的关系，都看最近 365 天。bars、bench 是日线 */
export function riskStats(bars, bench = []) {
  const n = bars.length, last = bars[n - 1];
  if (n < 2) return {};
  const root = Math.sqrt(barsPerYear(bars));
  const year = bars.filter(b => b.t > last.t - 365 * DAY);
  const vol = k => (n > k && k > 1 ? std(logReturns(bars.slice(-k - 1).map(b => b.c))) * root : NaN);
  const range = atr(bars, 14)[n - 1];
  const high = Math.max(...year.map(b => b.h)), low = Math.min(...year.map(b => b.l));
  const peer = new Map(bench.map(b => [b.t, b.c]));
  const both = year.filter(b => peer.has(b.t));
  const x = returns(both.map(b => b.c)), y = returns(both.map(b => peer.get(b.t)));
  const enough = both.length > 60;
  return {
    vol20: vol(20), vol60: vol(60), vol1y: vol(year.length - 1), atr: range, atrPct: range / last.c, high, low,
    pos: high > low ? (last.c - low) / (high - low) : NaN, fromHigh: last.c / high - 1, maxDD: drawdown(year.map(b => b.c)).max,
    beta: enough ? cov(x, y) / variance(y) : NaN, corr: enough ? corr(x, y) : NaN,
  };
}

/** 每种形态出现次数、之后 hold 根的平均涨跌和上涨比例 */
export function patternStats(bars, list, hold = 5) {
  const groups = new Map();
  for (const { key, name, dir, i } of list) {
    if (!groups.has(key)) groups.set(key, { key, name, dir, n: 0, rets: [] });
    const g = groups.get(key);
    g.n++;
    if (i + hold < bars.length) g.rets.push(bars[i + hold].c / bars[i].c - 1);
  }
  return [...groups.values()].map(({ rets, ...g }) => ({ ...g, avg: mean(rets), up: rets.filter(r => r > 0).length / rets.length })).sort((a, b) => b.n - a.n);
}

/* ---------- 成交标记 ---------- */
export function tradeMarks(transactions, symbol, nameOf = () => '') {
  return transactions.filter(t => t.symbol === symbol && (t.type === 'buy' || t.type === 'sell'))
    .map(t => ({ t: Date.parse(`${t.date}T00:00:00Z`), price: t.price, kind: t.type, text: [fmt.trim(t.qty), nameOf(t.portfolioId)].filter(Boolean).join(' · ') }))
    .filter(m => ok(m.t)).sort((a, b) => a.t - b.t);
}
/** 模拟盘里已成交的单子 → [{id,t,side,qty,price}]，按时间升序 */
export function paperFills(source, symbol) {
  const rows = [source?.fills, source?.trades, source?.orders].find(x => Array.isArray(x) && x.length) ?? [];
  return rows.filter(o => o?.symbol === symbol && (o.status == null || /fill|done/.test(o.status))).map(o => {
    const t = o.filledAt ?? o.t ?? o.time ?? o.createdAt;
    return { id: o.id, t: typeof t === 'number' ? t : Date.parse(t), side: /^(buy|cover)$/.test(o.side) ? 'buy' : 'sell', qty: o.filledQty ?? o.qty, price: o.fillPrice ?? o.avgPrice ?? o.price };
  }).filter(o => ok(o.t) && ok(o.price)).sort((a, b) => a.t - b.t);
}

/* ---------- 指标与页面设置 ---------- */
export const TYPES = [
  { value: 'candle', label: '蜡烛图' }, { value: 'hollow', label: '空心蜡烛' }, { value: 'ohlc', label: '美国线' },
  { value: 'line', label: '折线' }, { value: 'area', label: '面积图' }, { value: 'ha', label: '平均 K 线' },
];
const COLOR = /^c[1-8]$/;

export function makeStudy(key, params, extra) {
  const def = indicator(key);
  const full = Object.fromEntries(def.params.map(p => [p.key, ok(params?.[p.key]) ? clamp(params[p.key], p.min, p.max) : p.def]));
  return { id: uid('s'), key, params: full, ...extra };
}
export const defaultStudies = () => ['ma', 'vol', 'macd'].map(key => makeStudy(key, null, { id: `d-${key}` }));

/** 例：MA 5/10/20/60；为 0 的周期不写 */
export function studyTitle({ key, params }) {
  const nums = Object.values(params).filter(v => v !== 0);
  return `${indicator(key).name.split(' ')[0]}${nums.length ? ` ${nums.map(v => fmt.trim(v)).join('/')}` : ''}`;
}

function cleanStudies(list) {
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  return list.filter(s => indicator(s?.key)).map(s => {
    const id = typeof s.id === 'string' && !seen.has(s.id) ? s.id : uid('s');
    seen.add(id);
    return makeStudy(s.key, s.params, { id, ...(COLOR.test(s.color) ? { color: s.color } : {}), ...(s.hidden ? { hidden: true } : {}) });
  });
}

/** 清洗存下来的页面设置：缺的补默认，认不出的丢掉 */
export function normalizeView(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const oneOf = (list, v, def) => (list.includes(v) ? v : def);
  const byInterval = {};
  for (const id of INTERVAL_IDS) {
    const list = cleanStudies(r.byInterval?.[id]);
    if (list) byInterval[id] = list;
  }
  return {
    type: oneOf(TYPES.map(t => t.value), r.type, 'candle'), log: !!r.log,
    studies: cleanStudies(r.studies) ?? defaultStudies(), split: !!r.split, byInterval,
    compare: [...new Set((Array.isArray(r.compare) ? r.compare : []).filter(s => typeof s === 'string'))].slice(0, 4),
    trades: r.trades !== false, alerts: r.alerts !== false,
    levels: { on: !!r.levels?.on, kind: oneOf(PIVOT_KINDS.map(k => k.id), r.levels?.kind, 'classic'), base: oneOf(['1d', '1w', '1mo'], r.levels?.base, '1d') },
    grid: oneOf([1, 2, 4], r.grid, 1), active: oneOf([0, 1, 2, 3], r.active, 0), syncCross: r.syncCross !== false, syncSymbol: !!r.syncSymbol,
    panes: ['1d', '60m', '1w', '15m'].map((def, i) => ({
      symbol: typeof r.panes?.[i]?.symbol === 'string' ? r.panes[i].symbol : null, interval: oneOf(INTERVAL_IDS, r.panes?.[i]?.interval, def),
    })),
  };
}
export const studiesFor = (view, interval) => (view.split && view.byInterval[interval]) || view.studies;

export const TEMPLATES = [
  { id: 'trend', name: '趋势', type: 'candle', studies: [['ma'], ['supertrend'], ['vol'], ['macd'], ['adx']] },
  { id: 'range', name: '震荡', type: 'candle', studies: [['boll'], ['vol'], ['rsi'], ['kdj']] },
  { id: 'volume', name: '量价', type: 'hollow', studies: [['vwap'], ['ma', { n1: 20, n2: 60, n3: 0, n4: 0 }], ['vol'], ['obv'], ['mfi']] },
  { id: 'ichimoku', name: '一目均衡', type: 'candle', studies: [['ichimoku'], ['vol']] },
  { id: 'plain', name: '极简', type: 'area', studies: [] },
];
export const templateStudies = t => t.studies.map(([key, params]) => makeStudy(key, params));
