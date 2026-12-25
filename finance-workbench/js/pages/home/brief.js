// 今日简报：把页面上的数字整理成一份小数据交给 AI，不含任何身份信息。
import { holdings } from '../../core/holdings.js';
import { store } from '../../core/store.js';
import { market } from '../../core/market.js';
import { alertGap, describe, evaluate } from '../../core/alerts.js';
import { monthSummary } from '../../lib/ledger.js';
import { toBase } from '../../core/worth.js';
import { upcoming } from './life.js';
import { today, ym } from '../../core/format.js';

const p = x => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : null);

export function briefData() {
  const h = holdings('all');
  const month = monthSummary(store.all('entries'), ym(today()), toBase(h.base));
  return {
    日期: today(),
    说明: '行情来自虚构公司组成的模拟市场，与真实市场无关',
    指数: ['IDX300', 'TECH50', 'HKIDX', 'USX500', 'JPX225', 'XAU', 'BTC'].map(s => `${market.get(s)?.name} ${p(market.quote(s).pct)}`),
    组合: { 币种: h.base, 总资产: Math.round(h.total), 今日盈亏: Math.round(h.dayChange), 今日收益率: p(h.dayPct), 现金占比: p(h.cash / h.total) },
    持仓: h.positions.slice(0, 12).map(x => ({ 名称: x.name, 行业: x.sector, 占比: p(x.weight), 今日: p(x.dayPct), 今日盈亏: Math.round(x.dayChange), 浮动盈亏率: p(x.unrealizedPct) })),
    快触发的预警: store.all('alerts').filter(a => a.active).map(a => ({ a, ...alertGap(a, evaluate(a).value) })).filter(x => x.gap < 0.05).map(x => `${describe(x.a)}，还差 ${x.text}`),
    近两周日程: upcoming().slice(0, 12).map(e => `${e.date} ${e.title}`),
    本月收支: { 收入: Math.round(month.income), 支出: Math.round(month.expense), 支出前三: month.byCategory.slice(0, 3).map(c => `${c.category} ${Math.round(c.amount)}`) },
  };
}

export const BRIEF_PROMPT = `根据数据写一份今天的个人财务简报，给账户主人自己看。要求：
1. 先用一句话说清今天组合的结果和主要原因。
2. 再分三小段：组合（谁贡献最大、谁拖累最大、集中度有没有问题）、要留意的（快触发的预警和日程）、开支。
3. 全文 250 字以内，引用具体数字，不预测涨跌，不给买卖建议。没有数据的部分直接略过。`;
