// 记账页的计算：筛选、按日分组、同期对比、日历、常去商家、收支流向、信用卡账单、周期规则。纯函数。
import { balances, categoryInfo, monthSummary, nextDue } from '../../lib/ledger.js';
import { addDays, addMonths, daysBetween, parseDate } from '../../core/format.js';

const pad = n => String(n).padStart(2, '0');
const sum = list => list.reduce((a, x) => a + x, 0);
export const monthDays = m => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
export const shiftMonth = (m, n) => addMonths(`${m}-01`, n).slice(0, 7);
const onDay = (m, d) => `${m}-${pad(Math.min(d, monthDays(m)))}`;

/* ───────────── 流水 ───────────── */

export const newestFirst = list => list.map((e, i) => [e, i])
  .sort(([a, i], [b, j]) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.createdAt ?? 0) - (a.createdAt ?? 0) || j - i)).map(x => x[0]);

export const NO_FILTER = { q: '', type: '', category: '', account: '', tag: '', min: NaN, max: NaN, scope: 'month' };
export const filterCount = f => ['type', 'category', 'account', 'tag'].filter(k => f[k]).length + ['min', 'max'].filter(k => Number.isFinite(f[k])).length + (f.q.trim() ? 1 : 0);

export function inCategory(e, category) {
  const mine = categoryInfo(e.category, e.type), want = categoryInfo(category, e.type);
  return e.type !== 'transfer' && mine.name === want.name && (!want.sub || mine.sub === want.sub);
}
export function filterEntries(entries, f, nameOf = () => '') {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hay = e => [e.payee, e.note, e.category, ...(e.tags ?? []), nameOf(e.accountId), nameOf(e.toAccountId), e.amount, e.date].join(' ').toLowerCase();
  return entries.filter(e => (!f.type || e.type === f.type) && (!f.category || inCategory(e, f.category)) && (!f.account || e.accountId === f.account || e.toAccountId === f.account)
    && (!f.tag || e.tags?.includes(f.tag)) && !(Math.abs(e.amount) < f.min) && !(Math.abs(e.amount) > f.max) && words.every(w => hay(e).includes(w)));
}

export function groupDays(list, convert) {
  const days = new Map();
  for (const e of list) {
    const d = days.get(e.date) ?? { date: e.date, items: [], expense: 0, income: 0 };
    days.set(e.date, d);
    d.items.push(e);
    if (e.type !== 'transfer') d[e.type] += convert(e.amount, e.currency, e.date);
  }
  return [...days.values()];
}

/* ───────────── 统计 ───────────── */

/** period 是 'YYYY-MM' 或 'YYYY'，结果字段同 monthSummary */
export function periodSummary(entries, period, convert) {
  if (period.length > 4) return monthSummary(entries, period, convert);
  const all = Array.from({ length: 12 }, (_, i) => monthSummary(entries, `${period}-${pad(i + 1)}`, convert));
  const income = sum(all.map(s => s.income)), expense = sum(all.map(s => s.expense));
  const merge = (key, total) => {
    const out = new Map();
    for (const c of all.flatMap(s => s[key])) {
      const g = out.get(c.category) ?? { category: c.category, icon: c.icon, amount: 0, count: 0, subs: new Map() };
      out.set(c.category, g);
      g.amount += c.amount;
      g.count += c.count;
      for (const s of c.subs) { const t = g.subs.get(s.name) ?? { name: s.name, amount: 0, count: 0 }; t.amount += s.amount; t.count += s.count; g.subs.set(s.name, t); }
    }
    const desc = (a, b) => b.amount - a.amount;
    return [...out.values()].map(g => ({ ...g, ratio: total > 0 ? g.amount / total : 0, subs: [...g.subs.values()].sort(desc) })).sort(desc);
  };
  return { ym: period, income, expense, net: income - expense, saveRate: income > 0 ? (income - expense) / income : NaN, count: sum(all.map(s => s.count)), byCategory: merge('byCategory', expense), incomeByCategory: merge('incomeByCategory', income) };
}

/** 和上期、去年同期比；这个月（年）还没过完时，对方也只算到同一天 */
export function comparePeriods(entries, period, now, convert) {
  const year = period.length === 4, running = now.startsWith(period), back = n => (year ? String(period - n) : shiftMonth(period, -n));
  const at = p => periodSummary(running ? entries.filter(e => e.date <= (year ? `${p}${now.slice(4)}` : onDay(p, +now.slice(8)))) : entries, p, convert);
  return { running, cur: periodSummary(entries, period, convert), prev: at(back(1)), last: at(back(year ? 1 : 12)) };
}
/** 已经过去的天数，用来算日均 */
export function daysPassed(period, now) {
  const from = period.length === 4 ? `${period}-01-01` : `${period}-01`, to = period.length === 4 ? `${period}-12-31` : onDay(period, 31);
  return now < from ? 0 : daysBetween(from, now < to ? now : to) + 1;
}

export function topPayees(entries, period, convert, n = 10) {
  const map = new Map();
  for (const e of entries) {
    const name = e.payee || e.note;
    if (e.type !== 'expense' || !name || !e.date.startsWith(period)) continue;
    const p = map.get(name) ?? { name, count: 0, total: 0, last: '' };
    map.set(name, p);
    p.count++;
    p.total += convert(e.amount, e.currency, e.date);
    if (e.date > p.last) p.last = e.date;
  }
  return [...map.values()].map(p => ({ ...p, avg: p.total / p.count })).sort((a, b) => b.total - a.total).slice(0, n);
}

/** 月历：lead 是 1 日之前的空格数（周一开头），level 0–5 按当月支出排名分档，房租这类大额不会压淡其他日子 */
export function calendarMonth(entries, month, convert) {
  const days = Array.from({ length: monthDays(month) }, (_, i) => ({ date: onDay(month, i + 1), day: i + 1, expense: 0, income: 0, count: 0, level: 0 }));
  for (const e of entries) {
    if (!e.date.startsWith(month)) continue;
    const d = days[+e.date.slice(8) - 1];
    d.count++;
    if (e.type !== 'transfer') d[e.type] += convert(e.amount, e.currency, e.date);
  }
  const rank = days.filter(d => d.expense > 0).map(d => d.expense).sort((a, b) => a - b);
  for (const d of days) if (d.expense > 0) d.level = Math.ceil(((rank.lastIndexOf(d.expense) + 1) / rank.length) * 5);
  return { lead: (parseDate(`${month}-01`).getDay() + 6) % 7, days };
}

/** 收支流向：左边收入来源，右边支出分类；差额记为「结余」或「动用积蓄」，两边总额相等 */
export function flowOf(s, top = 7) {
  const list = (cats, n) => {
    const all = cats.filter(c => c.amount > 0).map(c => ({ name: c.category, value: c.amount })), rest = sum(all.slice(n).map(c => c.value));
    return rest > 0 ? [...all.slice(0, n), { name: '其余', value: rest }] : all;
  };
  const left = list(s.incomeByCategory, 4), right = list(s.byCategory, top), gap = sum(left.map(x => x.value)) - sum(right.map(x => x.value));
  if (gap > 0.005) right.push({ name: '结余', value: gap, own: true });
  else if (gap < -0.005) left.push({ name: '动用积蓄', value: -gap, own: true });
  return { left, right, total: sum(right.map(x => x.value)) };
}

/* ───────────── 信用卡 ───────────── */

/** 最近一期账单。账单日当天的消费算进本期；owed 账单金额，paid 出账后已还，left 还差，fresh 出账后新增 */
export function cardStatement(account, entries, now, convert) {
  const s = account.statementDay, d = account.dueDay, month = now.slice(0, 7);
  if (!(s >= 1)) return null;
  const closed = onDay(month, s) <= now ? onDay(month, s) : onDay(shiftMonth(month, -1), s), cm = closed.slice(0, 7);
  const due = !(d >= 1) ? '' : onDay(cm, d) > closed ? onDay(cm, d) : onDay(shiftMonth(cm, 1), d);
  const flow = list => balances([{ ...account, opening: 0, openingDate: '' }], list, { convert })[account.id];
  const after = entries.filter(e => e.date > closed && e.date <= now), into = e => (e.type === 'transfer' ? e.toAccountId === account.id : e.type === 'income');
  const owed = Math.max(0, -balances([account], entries, { asOf: closed, convert })[account.id]), paid = flow(after.filter(into));
  return { closed, due, owed, paid, left: Math.max(0, owed - paid), fresh: Math.max(0, -flow(after.filter(e => !into(e)))), days: due ? daysBetween(now, due) : NaN };
}

/* ───────────── 周期账单 ───────────── */

export const ruleText = r => (r.freq === 'weekly' ? `每周${'日一二三四五六'[r.day % 7]}` : r.freq === 'yearly' ? `每年 ${+r.next.slice(5, 7)} 月 ${+r.next.slice(8)} 日` : `每月 ${r.day} 日`);
export const perMonth = r => r.amount * ({ weekly: 52 / 12, yearly: 1 / 12 }[r.freq] ?? 1);

/** 从最近四个多月的流水里找「同一对象、同一金额、隔一个月左右」的支出，还没设成周期账单的 */
export function findRepeats(entries, recurring, now) {
  const from = addDays(now, -130), known = new Set(recurring.map(r => r.name)), groups = new Map();
  for (const e of entries) {
    const name = e.payee || e.note;
    if (e.type === 'expense' && name && e.date >= from && !known.has(e.payee) && !known.has(e.note)) groups.set(`${name}|${e.amount}`, [...(groups.get(`${name}|${e.amount}`) ?? []), e]);
  }
  return [...groups.values()].flatMap(g => {
    g.sort((a, b) => (a.date < b.date ? -1 : 1));
    const last = g.at(-1), day = +last.date.slice(8);
    if (g.length < 3 || daysBetween(last.date, now) > 40 || g.some((e, i) => i && Math.abs(daysBetween(g[i - 1].date, e.date) - 30.5) > 4.5)) return [];
    return [{ name: last.payee || last.note, type: 'expense', amount: last.amount, currency: last.currency, accountId: last.accountId, category: last.category, freq: 'monthly', day, next: nextDue({ freq: 'monthly', day }, last.date), active: true }];
  });
}

/* ───────────── 常记与校准 ───────────── */

/** 常记的支出：近 60 天出现 3 次以上的「对象 + 分类」，金额和账户取最近一次 */
export function frequent(entries, now, n = 5) {
  const from = addDays(now, -60), map = new Map();
  for (const e of entries) {
    const name = e.payee || e.note;
    if (e.type !== 'expense' || !name || e.recurringId || e.date < from || e.date > now) continue;
    const key = `${name}|${e.category}`, g = map.get(key) ?? { count: 0, last: e };
    map.set(key, g);
    g.count++;
    if (e.date >= g.last.date) g.last = e;
  }
  return [...map.values()].filter(g => g.count >= 3).sort((a, b) => b.count - a.count).slice(0, n)
    .map(({ last }) => ({ name: last.payee || last.note, amount: last.amount, currency: last.currency, category: last.category, accountId: last.accountId, payee: last.payee, note: last.note }));
}

const cents = x => Math.round(x * 100) / 100;
/** 某账户的校准 / 估值记录，旧的在前 */
export const adjustsOf = (id, entries) => entries.filter(e => e.adjust && (e.accountId === id || e.toAccountId === id)).sort((a, b) => (a.date < b.date ? -1 : 1));
/**
 * 把账户 date 当天的余额改成 real。写成单边转账，不影响收支；当天已有校准就并进去。
 * 之后还有校准记录时从下一条扣回差额，免得补一个旧估值把后来的数也带偏。
 * @returns {{diff, put: object[], drop: string[]}}
 */
export function adjustTo(account, entries, date, real, { convert, mark = 'reconcile' } = {}) {
  const diff = cents(real - balances([account], entries, { asOf: date, convert })[account.id]), put = [], drop = [];
  if (!diff) return { diff: 0, put, drop };
  const write = (e, x) => (cents(x) ? put.push({ ...e, type: 'transfer', amount: Math.abs(cents(x)), accountId: x > 0 ? '' : account.id, toAccountId: x > 0 ? account.id : '' }) : drop.push(e.id));
  const signed = e => (e.toAccountId === account.id ? 1 : -1) * e.amount, mine = adjustsOf(account.id, entries), next = mine.find(e => e.date > date);
  const today = mine.findLast(e => e.date === date);
  write(today ?? { date, currency: account.currency, category: '', payee: '', note: '', tags: [], adjust: mark }, (today ? signed(today) : 0) + diff);
  if (next) write(next, signed(next) - diff);
  return { diff, put, drop };
}
