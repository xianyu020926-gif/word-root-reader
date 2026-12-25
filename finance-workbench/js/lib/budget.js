// 预算计算：逐月额度、进度线、建议额度、收入三分法、少花一点的效果。纯函数；金额按 convert(x, 币种, 日期) 折算。
import { budgetStatus, categoryInfo, monthSummary, recurringDue } from './ledger.js';
import { addMonths, daysBetween } from '../core/format.js';
import { grow } from './tvm.js';

export const TOTAL = '总预算';
const same = x => x;
const sum = list => list.reduce((a, x) => a + x, 0);
const lastDay = m => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); return `${m}-${d}`; };
export const shiftMonth = (m, n) => addMonths(`${m}-01`, n).slice(0, 7);

/** 额度在每个月沿用，改动只影响当月和以后：history = [{from:'YYYY-MM', amount}]，amount 始终是最新额度 */
export function amountIn(b, month) {
  const h = b.history ?? [];
  return h.findLast(x => x.from <= month)?.amount ?? h[0]?.amount ?? b.amount;
}
export function withAmount(b, amount, month) {
  const past = (b.history ?? (b.amount > 0 ? [{ from: '0000-00', amount: b.amount }] : [])).filter(x => x.from < month);
  return { ...b, amount, history: [...past, { from: month, amount }] };
}

/** 某月全部固定支出（周期账单），含已经记过的 */
export function fixedIn(recurring, month) {
  const rules = recurring.filter(r => r.type === 'expense' && r.active !== false);
  return recurringDue(rules.map(r => (r.freq === 'yearly' ? { ...r, day: +String(r.next).slice(8), next: `${month.slice(0, 4)}-${String(r.next ?? '').slice(5)}` } : { ...r, next: '', day: r.day ?? +String(r.next).slice(8) })), `${month}-01`, lastDay(month));
}

export function clock(month, now) {
  const days = +lastDay(month).slice(8), cur = now.slice(0, 7), passed = month < cur ? days : month > cur ? 0 : +now.slice(8);
  return { days, passed, elapsed: passed / days, left: month > cur ? days : month < cur ? 0 : daysBetween(now, lastDay(month)) + 1 };
}

/**
 * 每项预算的执行情况，超支的在前。固定支出按到期日计入进度，其余按天平均，免得月初交完房租就显示超速。
 * expected 到今天该花多少；free 扣掉待付固定支出后还能花的；perDay 摊到剩余每天；projected 按现在速度月末会花多少（前 4 天不推算）。
 */
export function budgetRows({ budgets, entries, recurring = [], month, now, convert = same }) {
  const t = clock(month, now), fixed = fixedIn(recurring, month).map(f => ({ ...f, x: convert(f.amount, f.currency, f.date), info: categoryInfo(f.category, 'expense') }));
  return budgetStatus(budgets.map(b => ({ ...b, amount: amountIn(b, month) })), entries, month, convert, { asOf: now }).map(r => {
    const want = categoryInfo(r.category, 'expense');
    const mine = fixed.filter(f => r.category === TOTAL || (f.info.name === want.name && (!want.sub || f.info.sub === want.sub)));
    const all = sum(mine.map(f => f.x)), due = sum(mine.filter(f => f.date <= now).map(f => f.x)), wait = t.left ? all - due : 0;
    const expected = t.elapsed >= 1 ? r.budget : due + Math.max(0, r.budget - all) * t.elapsed, free = r.left - wait;
    return {
      ...r, expected, wait, free, perDay: t.left ? Math.max(0, free) / t.left : NaN, over: r.spent - r.budget,
      projected: t.elapsed >= 1 ? r.spent : t.passed >= 5 ? all + Math.max(0, r.spent - due) / t.elapsed : NaN,
      state: r.spent > r.budget + 0.005 ? 'over' : r.spent > expected * 1.05 + 1 ? 'fast' : 'ok',
    };
  }).sort((a, b) => (b.state === 'over') - (a.state === 'over') || (a.state === 'over' ? b.over - a.over : (b.spent - b.expected) / (b.budget || 1) - (a.spent - a.expected) / (a.budget || 1)));
}

/** 好记的整数：200 内取整十，1000 内取整五十，以上取整百，向上取 */
export const roundUp = x => { const s = x < 200 ? 10 : x < 1000 ? 50 : 100; return Math.ceil((x - 1e-9) / s) * s; };

/** 前 n 个完整月的分类均值 → [{category, avg, budget, suggest}]，只列出没设额度或差两成以上的 */
export function suggestBudgets({ budgets, entries, month, convert = same, n = 3 }) {
  const months = Array.from({ length: n }, (_, i) => monthSummary(entries, shiftMonth(month, -1 - i), convert)).filter(s => s.count), avg = new Map();
  for (const c of months.flatMap(s => s.byCategory)) avg.set(c.category, (avg.get(c.category) ?? 0) + c.amount / months.length);
  return [...avg].filter(([, x]) => x >= 20).map(([category, x]) => {
    const b = budgets.find(k => k.category === category);
    return { category, avg: x, budget: b ? convert(amountIn(b, month), b.currency) : NaN, suggest: roundUp(x), id: b?.id };
  }).sort((a, b) => b.avg - a.avg).map(s => ({ ...s, off: !Number.isFinite(s.budget) || Math.abs(s.budget - s.suggest) > s.suggest * 0.2 }));
}

/* 收入三分法（50/30/20） */
export const NEEDS = { 餐饮: 'need', 交通: 'need', 居住: 'need', 医疗: 'need', 教育: 'need', 通讯: 'need', 育儿: 'need', 维修: 'need', 金融: 'need', 购物: 'want', 服饰: 'want', 娱乐: 'want', 人情: 'want', 旅行: 'want', 宠物: 'want', 其他: 'want' };
/** 归到「储蓄」的分类（如年金保险）不算花掉；没花完的收入都算储蓄 */
export function splitIncome(summaries, map = NEEDS) {
  const income = sum(summaries.map(s => s.income)), part = { need: 0, want: 0, save: 0 };
  for (const c of summaries.flatMap(s => s.byCategory)) part[map[c.category] ?? NEEDS[c.category] ?? 'want'] += c.amount;
  part.save = income - part.need - part.want;
  return { income, ...part, ratio: Object.fromEntries(Object.entries(part).map(([k, v]) => [k, income > 0 ? v / income : NaN])) };
}

/** 每月少花 x：一年、五年省下多少，按年化 rate 存起来五年后有多少 */
export const whatIf = (x, rate = 0) => ({ year: x * 12, five: x * 60, grown: grow({ monthly: x, annual: rate, years: 5 }).final });
