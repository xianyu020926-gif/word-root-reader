// 交易日志的计算：单笔结果、汇总、分组、差异、最大浮亏浮盈、日历与复盘区间。纯函数。
import { addDays, addMonths, daysBetween, fmt, parseDate } from '../core/format.js';

const isNum = Number.isFinite;
const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
const sum = (list, f = x => x) => list.reduce((a, x) => a + f(x), 0);
const avg = list => (list.length ? sum(list) / list.length : NaN);

export const JOURNAL_DEFAULTS = {
  setups: ['突破回踩', '趋势跟随', '超跌反弹', '事件驱动', '盘中追涨'],
  emotions: ['平静', '自信', '犹豫', '怕错过', '急于回本'],
  checklist: ['按计划入场', '仓位不超过上限', '止损严格执行', '没有临时改目标'],
};
export const FEW = 10;

/** 一条日志的结果。convert(x, ccy) 折成本位币；没平仓时可传 price 看浮动结果 */
export function result(j, { price, now, checklist = [], convert = x => x } = {}) {
  const dir = j.side === 'short' ? -1 : 1, closed = !!j.closeDate && isNum(num(j.exit));
  const px = closed ? num(j.exit) : num(price), entry = num(j.entry), qty = num(j.qty);
  const pnl = dir * (px - entry) * qty - (num(j.fee) || 0);
  const per = dir * (entry - num(j.stop)), risk = per > 0 ? per * qty : NaN;
  const done = checklist.filter(c => j.checks?.includes(c)).length;
  return {
    ...j, closed, pnl, value: convert(pnl, j.currency), ret: pnl / (entry * qty), risk, r: pnl / risk,
    planned: per > 0 ? dir * (num(j.target) - entry) / per : NaN, days: daysBetween(j.openDate, closed ? j.closeDate : now ?? j.openDate),
    kept: checklist.length && j.checks ? done / checklist.length : NaN,
  };
}

const byClose = (a, b) => (a.closeDate < b.closeDate ? -1 : a.closeDate > b.closeDate ? 1 : a.openDate < b.openDate ? -1 : a.openDate > b.openDate ? 1 : 0);

/** 汇总已平仓交易。每条要有 value（本位币盈亏），r、days 可缺 */
export function summarize(rows) {
  const list = [...rows].sort(byClose), n = list.length;
  const win = list.filter(t => t.value > 0), loss = list.filter(t => t.value < 0), rs = list.map(t => t.r).filter(isNum);
  const gain = sum(win, t => t.value), lost = -sum(loss, t => t.value);
  let run = 0, maxLoss = 0, up = 0, maxWin = 0, cumR = 0, cum = 0;
  const curve = list.map(t => {
    run = t.value < 0 ? run + 1 : 0;
    up = t.value > 0 ? up + 1 : 0;
    maxLoss = Math.max(maxLoss, run);
    maxWin = Math.max(maxWin, up);
    cumR += isNum(t.r) ? t.r : 0;
    cum += t.value;
    return { date: t.closeDate, r: cumR, value: cum };
  });
  return {
    n, wins: win.length, losses: loss.length, winRate: n ? win.length / n : NaN, total: gain - lost, expectancy: n ? (gain - lost) / n : NaN,
    avgR: avg(rs), nR: rs.length, totalR: sum(rs), payoff: gain / win.length / (lost / loss.length), profitFactor: gain / lost,
    maxLoss, maxWin, days: avg(list.map(t => t.days)), daysWin: avg(win.map(t => t.days)), daysLoss: avg(loss.map(t => t.days)), curve,
  };
}

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const HOLD = [['当天', 0], ['1–3 天', 3], ['4–10 天', 10], ['11–30 天', 30], ['30 天以上', Infinity]];
const RATE = ['1 分', '2 分', '3 分', '4 分', '5 分', '未评分'];
export const DIMS = [
  { id: 'setup', label: '策略', of: t => t.setup || '未填' },
  { id: 'emotion', label: '情绪', of: t => t.emotion || '未填' },
  { id: 'kept', label: '纪律', of: t => (!isNum(t.kept) ? '没填清单' : t.kept === 1 ? '清单全部做到' : '清单有遗漏'), order: ['清单全部做到', '清单有遗漏', '没填清单'] },
  { id: 'hold', label: '持有时长', of: t => HOLD.find(([, max]) => t.days <= max)[0], order: HOLD.map(h => h[0]) },
  { id: 'weekday', label: '开仓星期', of: t => WEEK[(parseDate(t.openDate).getDay() + 6) % 7], order: WEEK },
  { id: 'side', label: '方向', of: t => (t.side === 'short' ? '做空' : '做多') },
  { id: 'rating', label: '执行评分', of: t => (t.rating ? `${t.rating} 分` : '未评分'), order: RATE },
];

function groupBy(rows, dim) {
  const by = new Map();
  for (const t of rows) by.set(dim.of(t), [...(by.get(dim.of(t)) ?? []), t]);
  const rank = k => (dim.order ? dim.order.indexOf(k) : -by.get(k).length);
  return [...by].sort((a, b) => rank(a[0]) - rank(b[0]));
}
/** 按某个维度分组，附样本数 */
export const breakdown = (rows, dimId) => groupBy(rows, DIMS.find(d => d.id === dimId)).map(([key, list]) => ({ key, ...summarize(list), few: list.length < FEW }));

/** 平均 R 与其余交易相差最明显的几组。只看开仓时就能知道或控制的因素；每个维度最多一组，和已选重合太多的跳过 */
export function contrasts(rows, top = 3, min = 4) {
  const list = rows.filter(t => isNum(t.r)), found = [];
  const spread = a => { const m = avg(a); return sum(a, x => (x - m) ** 2) / (a.length - 1) / a.length; };
  for (const dim of DIMS.filter(d => !['hold', 'rating'].includes(d.id))) {
    for (const [key, group] of groupBy(list, dim)) {
      const rest = list.filter(t => !group.includes(t));
      if (group.length < min || rest.length < min) continue;
      const a = group.map(t => t.r), b = rest.map(t => t.r), t = (avg(a) - avg(b)) / Math.sqrt(spread(a) + spread(b));
      if (isNum(t)) found.push({ dim: dim.id, label: dim.label, key, n: a.length, r: avg(a), restN: b.length, restR: avg(b), t, group });
    }
  }
  const out = [];
  for (const c of found.sort((a, b) => Math.abs(b.t) - Math.abs(a.t))) {
    if (out.length >= top || Math.abs(c.t) < 2) break;
    const same = o => { const both = c.group.filter(t => o.group.includes(t)).length; return both / (c.n + o.n - both) > 0.6; };
    // 二分的维度里，一组好就是另一组差，只留一条
    const mirror = o => c.group.every(t => !o.group.includes(t)) && c.n + o.n >= list.length * 0.9;
    if (!out.some(o => o.dim === c.dim || same(o) || mirror(o))) out.push(c);
  }
  return out;
}

const dayOf = t => new Date(t).toISOString().slice(0, 10);
/** 持仓期间最大浮亏、浮盈（占开仓价的比例，以及折成 R）。开仓日只看收盘，平仓日只看开盘和成交价，避免算进持仓之外的波动 */
export function excursion(j, bars) {
  const end = j.closeDate || '9999-12-31', seen = isNum(num(j.exit)) && j.closeDate ? [num(j.exit)] : [];
  for (const b of bars) {
    const d = dayOf(b.t);
    if (d < j.openDate || d > end || (d === j.openDate && d === end)) continue;
    seen.push(...(d === j.openDate ? [b.c] : d === end ? [b.o] : [b.h, b.l]));
  }
  if (!seen.length) return { mae: NaN, mfe: NaN, maeR: NaN, mfeR: NaN };
  const dir = j.side === 'short' ? -1 : 1, moves = seen.map(p => dir * (p / j.entry - 1)), per = dir * (j.entry - num(j.stop)) / j.entry;
  const mae = Math.max(0, -Math.min(...moves)), mfe = Math.max(0, ...moves);
  return { mae, mfe, maeR: per > 0 ? mae / per : NaN, mfeR: per > 0 ? mfe / per : NaN };
}

/* ───────────── 日历与复盘 ───────────── */

/** 按平仓日汇总：Map(日期 → {value, n}) */
export function daily(rows) {
  const out = new Map();
  for (const t of rows) {
    const d = out.get(t.closeDate) ?? { value: 0, n: 0 };
    out.set(t.closeDate, { value: d.value + t.value, n: d.n + 1 });
  }
  return out;
}
/** 某月的日期，前后补空位凑成整周，周一在第一列 */
export function monthCells(ym) {
  const first = `${ym}-01`, lead = (parseDate(first).getDay() + 6) % 7, n = daysBetween(first, addMonths(first, 1));
  return [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => addDays(first, i)), ...Array((14 - (lead + n) % 7) % 7).fill(null)];
}

/** 包含 date 的那一周（周一起，ISO 周数）或那个月 */
export function periodOf(kind, date) {
  if (kind === 'month') {
    const from = `${date.slice(0, 7)}-01`;
    return { kind, id: from.slice(0, 7), from, to: addDays(addMonths(from, 1), -1), label: fmt.month(from) };
  }
  const from = addDays(date, -((parseDate(date).getDay() + 6) % 7)), to = addDays(from, 6), mid = addDays(from, 3), y = mid.slice(0, 4);
  const w = 1 + Math.floor(daysBetween(`${y}-01-01`, mid) / 7);
  return { kind, id: `${y}-W${String(w).padStart(2, '0')}`, from, to, label: `${y} 年第 ${w} 周` };
}
export const shiftPeriod = (p, n) => periodOf(p.kind, p.kind === 'month' ? addMonths(p.from, n) : addDays(p.from, 7 * n));

export const REVIEW_ASKS = [
  { key: 'good', label: '做对了什么，值得重复' },
  { key: 'bad', label: '哪些亏损本来可以避免' },
  { key: 'next', label: '下一阶段只改一件事' },
];
/** 复盘写成一篇笔记的正文 */
export function reviewBody(period, s, answers, money) {
  const line = s.n ? [
    `- 平仓 ${s.n} 笔，盈利 ${s.wins} 笔，胜率 ${fmt.pct(s.winRate, 0)}`, `- 盈亏 ${money(s.total)}，平均每笔 ${money(s.expectancy)}`,
    ...(s.nR ? [`- 累计 ${fmt.signed(s.totalR, 1)}R，平均 ${fmt.signed(s.avgR, 2)}R`] : []),
  ] : ['- 这段时间没有平仓'];
  return [`${period.from} 至 ${period.to}`, '', ...line, ...REVIEW_ASKS.flatMap(q => ['', `## ${q.label}`, '', answers[q.key]?.trim() || '（未填）'])].join('\n');
}

/* ───────────── 从别处导入 ───────────── */

/** 组合或模拟盘的平仓记录 → 日志条目。买卖金额已含费用，折回每股价格后费用记 0 */
export function fromClosed(closed, source) {
  return closed.map(c => {
    const long = c.side !== 'short', open = (long ? c.buyAmount : c.sellAmount) / c.qty, exit = (long ? c.sellAmount : c.buyAmount) / c.qty;
    return {
      symbol: c.symbol, side: long ? 'long' : 'short', openDate: c.openDate, closeDate: c.closeDate, entry: +open.toPrecision(8), exit: +exit.toPrecision(8), qty: c.qty, fee: 0,
      currency: c.currency, source, sourceKey: [source, c.symbol, c.openDate, c.closeDate, +(+c.qty).toFixed(6)].join('|'),
    };
  });
}
/** 模拟盘的成交列表 → 组合流水，字段名按常见写法兼容 */
export function fillsToTransactions(list, currencyOf) {
  return (Array.isArray(list) ? list : []).filter(o => !o.status || /fill|done|成交/i.test(o.status)).map(o => {
    const t = o.filledAt ?? o.doneAt ?? o.t ?? o.time ?? o.updatedAt;
    return {
      type: o.side, symbol: o.symbol, qty: num(o.filled ?? o.qty), price: num(o.fillPrice ?? o.avgPrice ?? o.price), fee: num(o.fee) || 0, tax: num(o.tax) || 0,
      currency: o.currency ?? currencyOf(o.symbol), date: typeof t === 'number' ? fmt.date(t) : String(o.date ?? t ?? '').slice(0, 10),
    };
  }).filter(t => (t.type === 'buy' || t.type === 'sell') && t.qty > 0 && isNum(t.price) && t.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
