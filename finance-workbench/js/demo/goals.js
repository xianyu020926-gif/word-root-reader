// 示例：储蓄目标与贷款。车贷与 demo/finance.js 里的「车贷」账户是同一笔（免息，每月 18 日还 2,500 元）。
import { addMonths, today } from '../core/format.js';

export function goalsDemo() {
  const now = today();
  const first = `${addMonths(now, -13).slice(0, 7)}-18`;
  return {
    goals: [
      { id: 'demo-goal1', name: '六个月应急金', target: 60000, saved: 46500, currency: 'CNY', deadline: addMonths(now, 8), monthly: 2000, rate: 0.018, note: '放在随时能取的账户' },
      { id: 'demo-goal2', name: '京都十日', target: 350000, saved: 198000, currency: 'JPY', deadline: addMonths(now, 4), monthly: 30000, rate: 0, note: '机票、住宿和吃饭' },
      { id: 'demo-goal3', name: '小户型首付', target: 600000, saved: 162000, currency: 'CNY', deadline: addMonths(now, 48), monthly: 6000, rate: 0.03, note: '四年内' },
    ],
    loans: [
      { id: 'demo-loan1', name: '车贷', principal: 90000, rate: 0, months: 36, method: 'annuity', startDate: addMonths(first, -13), currency: 'CNY', prepay: [], accountId: 'demo-acc-loan' },
    ],
  };
}
