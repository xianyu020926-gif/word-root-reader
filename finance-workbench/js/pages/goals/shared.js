import { addMonths, today } from '../../core/format.js';
import { fx } from '../../core/fx.js';

/** 近 12 个完整月份的月均值；记录不足一年时按实际月数算 */
function average(entries, base, type) {
  const end = `${today().slice(0, 7)}-01`, start = addMonths(end, -12);
  const list = entries.filter(e => e.type === type && e.date >= start && e.date < end);
  if (!list.length) return 0;
  const months = new Set(list.map(e => e.date.slice(0, 7))).size;
  return list.reduce((s, e) => s + fx.convert(e.amount, e.currency, base), 0) / months;
}
export const averageSpend = (entries, base) => average(entries, base, 'expense');
export const averageIncome = (entries, base) => average(entries, base, 'income');
