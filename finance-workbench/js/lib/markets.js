// 行情中心的统计口径：区间涨幅、市场宽度、板块、轮动、市场温度。输入是升序日线或收盘价，末根是当天。
import { mean, median, std } from './stats.js';

const ok = Number.isFinite;
const YEAR = 365; // 模拟市场每天交易，"52 周"即最近 365 根日线
const cents = x => Math.round(x * 1e4); // 和界面上的 0.01% 一致，算涨跌家数用
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const PERIODS = [
  { id: 'day', label: '今日' }, { id: 'd5', label: '5 日' }, { id: 'd20', label: '20 日' }, { id: 'd60', label: '60 日' }, { id: 'ytd', label: '今年' },
];
export const REGION = { CNY: 'A 股', HKD: '港股', USD: '美股', JPY: '日股' };

/** 到昨天为止就定下来的数。盘中只要再给现价，就能得到区间涨幅、均线关系和新高新低 */
export function baseline(bars) {
  const prev = bars.slice(0, -1);
  if (!prev.length) return null;
  const ago = k => prev[prev.length - k]?.c ?? NaN;
  const sum = k => (prev.length >= k ? prev.slice(-k).reduce((a, b) => a + b.c, 0) : NaN);
  const year = new Date(bars[bars.length - 1].t).getUTCFullYear();
  const win = prev.slice(-(YEAR - 1)), c = prev.slice(-21).map(b => b.c);
  return {
    from: { day: ago(1), d5: ago(5), d20: ago(20), d60: ago(60), ytd: prev.findLast(b => new Date(b.t).getUTCFullYear() < year)?.c ?? NaN },
    sum19: sum(19), sum59: sum(59), high: Math.max(...win.map(b => b.h)), low: Math.min(...win.map(b => b.l)),
    vol20: std(c.slice(1).map((x, i) => Math.log(x / c[i]))) * Math.sqrt(YEAR),
  };
}
export function snapshot(b, { price, high = price, low = price }) {
  return {
    chg: Object.fromEntries(Object.entries(b.from).map(([k, v]) => [k, price / v - 1])),
    above20: price > (b.sum19 + price) / 20, above60: price > (b.sum59 + price) / 60,
    newHigh: high > b.high, newLow: low < b.low, vol20: b.vol20,
  };
}

/* ---------- 宽度 ---------- */
export function breadth(rows) {
  const day = rows.map(r => r.chg.day).filter(ok);
  const share = key => (rows.length ? rows.filter(r => r[key]).length / rows.length : NaN);
  return {
    n: rows.length, up: day.filter(x => cents(x) > 0).length, flat: day.filter(x => cents(x) === 0).length, down: day.filter(x => cents(x) < 0).length,
    median: median(day), above20: share('above20'), above60: share('above60'), highs: rows.filter(r => r.newHigh), lows: rows.filter(r => r.newLow),
  };
}
/** 固定分档的涨跌分布，两端开口 */
export function distribution(values, edge = 0.05, step = 0.01) {
  const k = Math.round(edge / step), at = i => +((i - k - 1) * step).toFixed(6);
  const bins = Array.from({ length: 2 * k + 2 }, (_, i) => ({ lo: at(i), hi: at(i + 1), n: 0 }));
  bins[0].openLo = true;
  bins[2 * k + 1].openHi = true;
  for (const x of values) if (ok(x)) bins[clamp(Math.floor(x / step + 1e-9) + k + 1, 0, 2 * k + 1)].n++;
  return bins;
}

/* ---------- 板块 ---------- */
/** rows 要有 sector cap earn chg。市值加权涨幅按期初市值算；平均市盈率 = 总市值 ÷ 总利润 */
export function sectorStats(rows, period = 'day') {
  const by = new Map();
  for (const r of rows) by.set(r.sector, [...(by.get(r.sector) ?? []), r]);
  const total = (list, f) => list.reduce((a, r) => a + (f(r) || 0), 0);
  return [...by].map(([sector, all]) => {
    const list = all.filter(r => ok(r.chg[period])).sort((a, b) => b.chg[period] - a.chg[period]);
    const cap = total(all, r => r.cap), earn = total(all, r => r.earn);
    return {
      sector, list, n: all.length, cap, pe: earn > 0 ? cap / earn : NaN,
      avg: mean(list.map(r => r.chg[period])), capAvg: total(list, r => r.cap) / total(list, r => r.cap / (1 + r.chg[period])) - 1,
      up: list.filter(r => cents(r.chg[period]) > 0).length / list.length, leader: list[0],
    };
  }).sort((a, b) => b.avg - a.avg);
}

export const quadrant = (x, y) => (x >= 0 ? (y >= 0 ? '领先' : '转弱') : y >= 0 ? '改善' : '落后');
/**
 * 板块轮动。groups: [{name, closes:[收盘价数组…]}]，各数组末根同一天。
 * x 是近 n 日平均涨幅减全市场平均，y 是 x 比 lag 天前高多少；trail 是每隔 step 天的轨迹，末点是现在。
 */
export function rotation(groups, { n = 20, lag = 10, trail = 5, step = 5 } = {}) {
  const all = groups.flatMap(g => g.closes);
  const mom = (list, k) => mean(list.map(c => c[c.length - 1 - k] / c[c.length - 1 - k - n] - 1));
  return groups.map(g => {
    const rel = k => mom(g.closes, k) - mom(all, k);
    const at = k => ({ x: rel(k), y: rel(k) - rel(k + lag) });
    const now = at(0);
    return { name: g.name, ...now, quadrant: quadrant(now.x, now.y), trail: Array.from({ length: trail + 1 }, (_, i) => at((trail - i) * step)) };
  });
}

/* ---------- 市场温度 ---------- */
/** v 在 list 里的百分位（0–1），相等的算一半 */
export function rankIn(list, v) {
  let less = 0, same = 0, n = 0;
  for (const x of list) if (ok(x)) { n++; if (x < v) less++; else if (x === v) same++; }
  return n && ok(v) ? (less + same / 2) / n : NaN;
}
export const TEMP_WORD = s => (s < 20 ? '很冷' : s < 40 ? '偏冷' : s < 60 ? '中性' : s < 80 ? '偏热' : '很热');
/**
 * closes: 各股票的收盘价数组。四项各 0–100 分，等权平均：
 * 广度（站上 20 日和 60 日均线占比的平均）、动量（等权指数 20 日涨幅的一年百分位）、
 * 平稳（20 日波动率一年百分位的反面）、离高点（到一年最高收盘的中位距离，0 为 100 分，跌 30% 为 0 分）。
 */
export function temperature(closes, { days = 120, win = YEAR } = {}) {
  const len = Math.min(...closes.map(c => c.length));
  if (!closes.length || len < 90) return null;
  const rows = closes.map(c => c.slice(-len)), last = len - 1;
  const index = [1], ret = [NaN];
  for (let i = 1; i < len; i++) {
    ret.push(mean(rows.map(c => c[i] / c[i - 1] - 1)));
    index.push(index[i - 1] * (1 + ret[i]));
  }
  const mom = index.map((x, i) => (i >= 20 ? x / index[i - 20] - 1 : NaN));
  const vol = ret.map((_, i) => (i >= 20 ? std(ret.slice(i - 19, i + 1)) * Math.sqrt(YEAR) : NaN));
  const sums = rows.map(c => c.reduce((p, x) => (p.push(p[p.length - 1] + x), p), [0]));
  const above = (i, w) => rows.filter((c, k) => c[i] > (sums[k][i + 1] - sums[k][i + 1 - w]) / w).length / rows.length;
  const at = i => {
    const from = Math.max(0, i - win + 1);
    const a20 = above(i, 20), a60 = above(i, 60);
    const gap = median(rows.map(c => { let top = 0; for (let j = from; j <= i; j++) if (c[j] > top) top = c[j]; return c[i] / top - 1; }));
    const parts = [
      { key: 'breadth', name: '上涨广度', value: (a20 + a60) / 2, score: 50 * (a20 + a60) },
      { key: 'momentum', name: '20 日动量', value: mom[i], score: 100 * rankIn(mom.slice(from, i + 1), mom[i]) },
      { key: 'calm', name: '20 日波动率', value: vol[i], score: 100 - 100 * rankIn(vol.slice(from, i + 1), vol[i]) },
      { key: 'high', name: '离一年高点', value: gap, score: 100 * (1 - clamp(-gap / 0.3, 0, 1)) },
    ];
    return { score: mean(parts.map(p => p.score)), parts };
  };
  const history = [];
  for (let i = Math.max(60, len - days); i < last; i++) history.push(at(i).score);
  const now = at(last);
  return { ...now, history: [...history, now.score] };
}
