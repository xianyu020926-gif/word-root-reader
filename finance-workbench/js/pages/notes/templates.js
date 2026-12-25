// 笔记模板。个股、复盘类会把当前数字填进去。
import { market } from '../../core/market.js';
import { holdings } from '../../core/holdings.js';
import { fmt, today } from '../../core/format.js';

const x = v => (Number.isFinite(v) ? `${fmt.num(v, 1)} 倍` : '—');
const p = (v, d = 1) => (Number.isFinite(v) ? fmt.pct(v, d) : '—');

function stock(symbol) {
  const i = market.get(symbol), q = market.quote(symbol);
  if (!i) return { title: `个股研究 ${today()}`, tags: ['个股'], body: STOCK('', '') };
  const f = market.fundamentals(symbol);
  const table = f ? `| 指标 | 数值 | 指标 | 数值 |\n|---|---|---|---|\n| 市盈率 | ${x(f.pe)} | 市净率 | ${x(f.pb)} |\n| ROE | ${p(f.roe)} | 净利率 | ${p(f.netMargin)} |\n| 营收增速 | ${p(f.revGrowth)} | 利润增速 | ${p(f.profitGrowth)} |\n| 资产负债率 | ${p(f.debtRatio)} | 股息率 | ${p(f.dividendYield)} |\n\n` : '';
  return { title: `${i.name} 研究`, tags: ['个股', i.sector].filter(Boolean), symbols: [symbol], body: STOCK(`[[${symbol}]] 记录时价格 ${fmt.price(i, q?.price)}（${today()}${i.source === 'sim' ? '，模拟行情' : ''}）\n\n${table}`, i.name) };
}
const STOCK = (head, name) => `${head}## 一句话\n${name || '这家公司'}靠什么赚钱，为什么这门生意别人不容易抢走。\n\n## 看好的理由\n1. \n2. \n3. \n\n## 可能错在哪里\n- \n- \n\n## 值多少钱\n用什么方法估，假设是什么，算出来的区间。\n\n## 行动\n- [ ] 想清楚买入价和仓位上限\n- [ ] 写下什么情况说明看错了\n- [ ] 下次复查的日期\n`;

function week() {
  const h = holdings('all'), rows = h.positions.slice(0, 5);
  return { title: `每周回顾 ${today()}`, tags: ['复盘'], symbols: [], body: `## 数字\n- 总资产 ${fmt.money(h.total, h.base, 0)}，今天 ${fmt.smoney(h.dayChange, h.base, 0)}（${fmt.spct(h.dayPct)}）\n- 现金占 ${p(h.cash / h.total, 0)}\n\n${rows.length ? `| 前五大持仓 | 占比 | 浮动盈亏 |\n|---|---|---|\n${rows.map(r => `| ${r.name} | ${p(r.weight)} | ${fmt.spct(r.unrealizedPct)} |`).join('\n')}\n\n` : ''}## 这周做对了什么\n- \n\n## 这周做错了什么\n- \n\n## 下周要做的\n- [ ] \n` };
}

export const TEMPLATES = [
  { id: 'blank', name: '空白', desc: '从一张白纸开始', make: () => ({ title: '', body: '', tags: [], symbols: [] }) },
  { id: 'stock', name: '个股研究', desc: '自动填入价格和关键指标', make: stock },
  { id: 'check', name: '买入前检查', desc: '下单前过一遍', make: symbol => ({ title: `买入前检查${symbol ? `：${market.get(symbol)?.name ?? symbol}` : ''}`, tags: ['检查单'], symbols: symbol ? [symbol] : [], body: `${symbol ? `标的 [[${symbol}]]\n\n` : ''}## 必须全部打勾\n- [ ] 能用两句话说清这家公司怎么赚钱\n- [ ] 看过最近两年的现金流量表\n- [ ] 知道它最大的一个风险是什么\n- [ ] 买入后单只占比不超过上限\n- [ ] 这笔钱三年内用不到\n- [ ] 不是因为最近涨得多才想买\n\n## 计划\n- 买入价：\n- 数量：\n- 止损或证伪条件：\n- 复查日期：\n` }) },
  { id: 'week', name: '每周回顾', desc: '自动填入组合数字', make: week },
  { id: 'read', name: '读书摘录', desc: '观点、证据、怎么用', make: () => ({ title: '读书摘录：', tags: ['阅读'], symbols: [], body: '## 核心观点\n> \n\n## 书里的证据\n- \n\n## 我同意吗\n\n\n## 怎么用到自己身上\n- [ ] \n' }) },
  { id: 'macro', name: '宏观观察', desc: '数据、解读、影响', make: () => ({ title: `宏观观察 ${today()}`, tags: ['宏观'], symbols: [], body: '## 发生了什么\n| 指标 | 实际 | 预期 | 前值 |\n|---|---|---|---|\n|  |  |  |  |\n\n## 市场怎么反应\n- \n\n## 对我的组合意味着什么\n- \n' }) },
  { id: 'meet', name: '会议纪要', desc: '电话会、股东会、和顾问的谈话', make: () => ({ title: `会议纪要 ${today()}`, tags: ['会议'], symbols: [], body: '参加的人：\n\n## 要点\n- \n\n## 没得到回答的问题\n- \n\n## 后续\n- [ ] \n' }) },
];
