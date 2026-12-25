// 净资产页的分析：变化来源、财务比率、达到目标的时间、里程碑。纯函数。
import { monthlySeries } from './ledger.js';
import { addMonths } from '../core/format.js';

const same = x => x;
const sum = list => list.reduce((a, x) => a + x, 0);

/**
 * (from, to] 内净资产变化的来源。start / end 是两端净资产，curve 是组合逐日净值 [{date, value, flow}]，investEnd 可用实时市值代替曲线末值。
 * saving 收入 − 支出；market 组合市值变化扣掉外部资金进出；adjust 手动改的估值和余额；other 对不上的部分（新加账户、没记账的入金等）。
 */
export function changeParts({ from, to, start, end, entries, curve = [], investEnd, convert = same }) {
  const inside = d => d > from && d <= to, mine = entries.filter(e => inside(e.date)), of = type => sum(mine.filter(e => e.type === type).map(e => convert(e.amount, e.currency, e.date)));
  const at = d => curve.findLast(p => p.date <= d)?.value ?? 0;
  const income = of('income'), expense = of('expense');
  const market = curve.length ? (investEnd ?? at(to)) - at(from) - sum(curve.filter(p => inside(p.date)).map(p => p.flow || 0)) : 0;
  const adjust = sum(mine.filter(e => e.adjust).map(e => (e.toAccountId ? 1 : -1) * convert(e.amount, e.currency, e.date)));
  const total = end - start, saving = income - expense;
  return { total, income, expense, saving, market, adjust, other: total - saving - market - adjust };
}

/** 完整月份的月均支出、储蓄率；不足 1 个月时用全部已有流水 */
export function habits(entries, months = 6, convert = same, now) {
  const all = monthlySeries(entries, months + 1, convert, now.slice(0, 7)), full = all.slice(0, -1).filter(m => m.income || m.expense), use = full.length ? full : all.slice(-1);
  const income = sum(use.map(m => m.income)), expense = sum(use.map(m => m.expense));
  return { months: full.length, income: income / use.length, expense: expense / use.length, saving: (income - expense) / use.length, saveRate: income > 0 ? (income - expense) / income : NaN };
}

const pct = x => `${(x * 100).toFixed(0)}%`;
/** 每个比率给出数值、参考范围和所处位置；level 只有 ok / watch 两档 */
export function ratios({ liquid, assets, liabilities, invested, shortDebt, habit }) {
  const net = assets - liabilities, list = [
    { key: 'reserve', name: '应急金', value: liquid / habit.expense, text: v => `够用 ${v.toFixed(1)} 个月`, good: v => v >= 3, ref: '3–6 个月', hint: '现金、银行卡、电子钱包 ÷ 月均支出' },
    { key: 'debt', name: '负债率', value: assets > 0 ? liabilities / assets : NaN, text: pct, good: v => v <= 0.5, ref: '50% 以下', hint: '总负债 ÷ 总资产' },
    { key: 'liquidity', name: '流动性比率', value: shortDebt > 0 ? liquid / shortDebt : liabilities > 0 ? NaN : Infinity, text: v => (v === Infinity ? '没有短期负债' : `${v.toFixed(1)} 倍`), good: v => v >= 1, ref: '1 倍以上', hint: '随时可用的钱 ÷ 信用卡欠款和未来 12 个月贷款还款' },
    { key: 'save', name: '储蓄率', value: habit.saveRate, text: pct, good: v => v >= 0.2, ref: '20% 以上', hint: `最近 ${habit.months || 1} 个月（收入 − 支出）÷ 收入` },
    { key: 'invest', name: '投资资产占比', value: net > 0 ? invested / net : NaN, text: pct, good: v => v >= 0.2 && v <= 0.8, ref: '20%–80%', hint: '投资组合市值 ÷ 净资产' },
  ];
  return list.map(({ good, text, ...r }) => ({ ...r, shown: Number.isNaN(r.value) ? '—' : text(r.value), level: Number.isNaN(r.value) ? '' : good(r.value) ? 'ok' : 'watch' }));
}

/** 按月推算：每月底存入 monthly，全部净资产按年化 rate 增长。months 是达到 target 所需月数，达不到为 Infinity */
export function project({ net, monthly, rate = 0, target, max = 600 }) {
  const i = (1 + rate) ** (1 / 12) - 1, series = [net];
  let v = net, months = net >= target ? 0 : Infinity;
  for (let m = 1; m <= max && (months === Infinity || m <= months + 12); m++) {
    v = v * (1 + i) + monthly;
    series.push(v);
    if (months === Infinity && v >= target) months = m;
  }
  return { months, series };
}

const STEPS = [1, 2, 3, 5, 10].flatMap(k => [k * 1e4, k * 1e5, k * 1e6, k * 1e7]).concat(2e8, 5e8, 1e9);
const ALL = [...new Set(STEPS)].sort((a, b) => a - b);
/** 里程碑：最近达到的几个和接下来的几个。已达到的给出首次达到的月份（早于记录时 since 为空），没达到的给出推算月份 */
export function milestones({ series, net, now, monthly, rate, unit = 1, past = 3, next = 3 }) {
  const list = ALL.map(v => v * unit), done = list.filter(v => net >= v).slice(-past), todo = list.filter(v => net < v).slice(0, next);
  return [
    ...done.map(value => { const k = series.findIndex(p => p.net >= value); return { value, reached: true, when: k > 0 ? series[k].ym : '' }; }),
    ...todo.map(value => { const { months } = project({ net, monthly, rate, target: value }); return { value, reached: false, months, when: Number.isFinite(months) ? addMonths(now, months).slice(0, 7) : '' }; }),
  ];
}
