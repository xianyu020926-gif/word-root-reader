// 提问时可以附带的数据。每一项只取回答问题需要的数字，不含账号、备注等个人信息。
import { holdings } from '../../core/holdings.js';
import { portfolioCurve } from '../../core/curve.js';
import { worth, toBase } from '../../core/worth.js';
import { store } from '../../core/store.js';
import { market } from '../../core/market.js';
import { describe } from '../../core/alerts.js';
import { fx } from '../../core/fx.js';
import { budgetStatus, monthSummary } from '../../lib/ledger.js';
import { result, summarize, breakdown, DIMS } from '../../lib/journal.js';
import { twr } from '../../lib/portfolio.js';
import { perf } from '../../lib/perf.js';
import { rowMetrics } from '../../lib/watchlist.js';
import { rsi, sma } from '../../lib/indicators.js';
import { plainText } from '../../lib/notes.js';
import { loanState } from '../loans/mine.js';
import { upcoming } from '../home/life.js';
import { addMonths, today, ym } from '../../core/format.js';

const pc = (x, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : undefined);
const r0 = x => (Number.isFinite(x) ? Math.round(x) : undefined);
const TYPE = { index: '指数', stock: '股票', etf: 'ETF', fx: '外汇', commodity: '商品', crypto: '数字货币', rate: '利率', custom: '自定义', history: '历史样本' };
const group = x => x?.sector || TYPE[x?.type] || '其他';
const SIM = '行情、公司、财报均为模拟，与真实市场无关';
const real = symbols => (symbols.every(s => market.get(s)?.source === 'sim') ? SIM : symbols.some(s => market.get(s)?.source === 'sim') ? `部分标的为模拟：${symbols.filter(s => market.get(s)?.source === 'sim').join('、')}` : undefined);

function portfolio() {
  const h = holdings('all'), sector = {}, ccy = {};
  for (const x of h.positions) { sector[group(x)] = (sector[group(x)] ?? 0) + x.weight; ccy[x.currency] = (ccy[x.currency] ?? 0) + x.weight; }
  const curve = portfolioCurve('all', h.base), since = d => { const a = curve.filter(p => p.date >= d); if (a.length < 20) return undefined; const { series } = twr(a), x = perf(series.map(p => p.nav), series.map(p => Date.parse(p.date))); return { 收益: pc(x.total), 年化波动: pc(x.vol), 最大回撤: pc(x.maxDD) }; };
  return { 说明: real(h.positions.map(x => x.symbol)), 计价货币: h.base, 总资产: r0(h.total), 现金占比: pc(h.cash / h.total), 今日: pc(h.dayPct, 2), 浮动盈亏: r0(h.unrealized), 已实现盈亏: r0(h.realized), 近三个月: since(addMonths(today(), -3)), 近一年: since(addMonths(today(), -12)),
    持仓: h.positions.slice(0, 25).map(x => ({ 名称: x.name, 代码: x.symbol, 行业: group(x), 币种: x.currency, 占比: pc(x.weight), 成本: x.avgCost, 现价: x.price, 浮动盈亏: pc(x.unrealizedPct), 今日: pc(x.dayPct) })), 行业占比: Object.fromEntries(Object.entries(sector).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, pc(v)])), 币种占比: Object.fromEntries(Object.entries(ccy).map(([k, v]) => [k, pc(v)])) };
}
function ledger() {
  const base = store.getDoc('prefs').currency ?? 'CNY', c = toBase(base), all = store.all('entries'), now = ym(today()), w = worth(base);
  const month = m => { const s = monthSummary(all, m, c); return { 月份: m, 收入: r0(s.income), 支出: r0(s.expense), 分类: Object.fromEntries(s.byCategory.map(x => [x.category, r0(x.amount)])) }; };
  return { 计价货币: base, 今天: today(), 净资产: r0(w.net), 资产: r0(w.assets), 负债: r0(w.liabilities), 近四个月: [0, -1, -2, -3].map(n => month(addMonths(`${now}-01`, n).slice(0, 7))), 本月预算: budgetStatus(store.all('budgets'), all, now, c).map(b => ({ 分类: b.category, 额度: r0(b.budget), 已用: r0(b.spent) })), 固定账单: store.all('recurring').filter(x => x.active !== false).map(x => `${x.name} ${x.amount} ${x.currency}（${{ monthly: '每月', weekly: '每周', yearly: '每年' }[x.freq]}）`) };
}
const row = s => { const i = market.get(s), q = market.quote(s), m = rowMetrics(market.bars(s, '1d', { count: 400 }), market.elapsed(s)), f = i?.type === 'stock' ? market.fundamentals(s) : null;
  return { 名称: i?.name ?? s, 代码: s, 行业: group(i), 现价: q?.price, 今日: pc(q?.pct, 2), 近二十日: pc(m.r20), 今年以来: pc(m.ytd), 一年区间位置: pc(m.pos52, 0), ...(f ? { 市盈率: f.pe, 市净率: f.pb, ROE: pc(f.roe), 营收增速: pc(f.revGrowth), 利润增速: pc(f.profitGrowth), 股息率: pc(f.dividendYield) } : {}) }; };
function watch() {
  const lists = store.all('watchlists'), symbols = [...new Set(lists.flatMap(l => l.symbols))].slice(0, 30);
  return { 说明: real(symbols), 自选: symbols.map(row) };
}
function marketNow() {
  const stocks = market.list({ type: 'stock' }).filter(i => i.source === 'sim').map(i => ({ i, q: market.quote(i.symbol) })), by = {};
  for (const { i, q } of stocks) (by[i.sector] ??= []).push(q.pct);
  const rank = [...stocks].sort((a, b) => b.q.pct - a.q.pct), line = x => `${x.i.name} ${pc(x.q.pct, 2)}`;
  return { 说明: SIM, 指数与大类: ['IDX300', 'TECH50', 'SMID500', 'HKIDX', 'USX500', 'JPX225', 'XAU', 'WTIC', 'BTC', 'CN10Y', 'US10Y'].map(s => `${market.get(s)?.name} ${market.quote(s)?.price} ${pc(market.quote(s)?.pct, 2)}`), 行业平均涨跌: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, pc(v, 2)])), 领涨: rank.slice(0, 5).map(line), 领跌: rank.slice(-5).map(line) };
}
export function symbolData(s) {
  const i = market.get(s);
  if (!i) return null;
  const { c } = market.closes(s), last = c.at(-1), back = n => pc(last / c.at(-1 - n) - 1), year = c.slice(-365), f = i.type === 'stock' ? market.fundamentals(s) : null, st = f && market.statements(s);
  const own = holdings('all').positions.find(p => p.symbol === s);
  return { 名称: i.name, 代码: s, 说明: i.source === 'sim' ? `${i.desc || ''}（模拟公司或模拟行情）` : i.desc, 币种: i.currency, 现价: last, 近一周: back(7), 近一月: back(30), 近三月: back(91), 近一年: back(365), 一年最高: Math.max(...year), 一年最低: Math.min(...year), RSI14: rsi(c, 14).at(-1), 二十日均线: sma(c, 20).at(-1), 半年线: sma(c, 120).at(-1),
    ...(f ? { 估值: { 市值亿: f.marketCap, 市盈率: f.pe, 市净率: f.pb, 市销率: f.ps, EV比EBITDA: f.evEbitda, 股息率: pc(f.dividendYield) }, 质量: { ROE: pc(f.roe), ROIC: pc(f.roic), 毛利率: pc(f.grossMargin), 净利率: pc(f.netMargin), 资产负债率: pc(f.debtRatio), 流动比率: f.currentRatio }, 年报亿元: st.annual.slice(-4).map(y => ({ 年度: y.period, 营收: y.revenue, 净利润: y.netIncome, 经营现金流: y.cfo, 自由现金流: y.fcf, 应收: y.receivables, 存货: y.inventory, 有息负债: y.shortDebt + y.longDebt, 净资产: y.equity })) } : {}),
    ...(own ? { 我的持仓: { 数量: own.qty, 成本: own.avgCost, 占比: pc(own.weight), 浮动盈亏: pc(own.unrealizedPct) } } : {}) };
}
function journal() {
  const base = store.getDoc('prefs').currency ?? 'CNY', rows = store.all('journal').map(j => result(j, { price: market.quote(j.symbol)?.price, now: today(), convert: x => fx.convert(x, market.get(j.symbol)?.currency ?? base, base) })).filter(x => x.closed), s = summarize(rows);
  const keep = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number'));
  return { 说明: 'R 是盈亏除以开仓时计划承担的亏损', 汇总: keep(s), 分组: Object.fromEntries(DIMS.slice(0, 4).map(d => [d.label, breakdown(rows, d.id).slice(0, 8).map(b => ({ 组: b.key, ...keep(b) }))])), 最近: store.all('journal').sort((a, b) => (a.openDate < b.openDate ? 1 : -1)).slice(0, 12).map(j => ({ 标的: j.name, 方向: j.side === 'short' ? '做空' : '做多', 开: j.openDate, 平: j.closeDate, 策略: j.setup, 情绪: j.emotion, 复盘: j.note?.slice(0, 120) })) };
}
const goals = () => ({ 今天: today(), 目标: store.all('goals').map(g => ({ 名称: g.name, 目标: g.target, 已存: g.saved, 币种: g.currency, 期限: g.deadline, 每月存: g.monthly, 假设年化: pc(g.rate) })), 贷款: store.all('loans').map(l => { const s = loanState(l); return { 名称: l.name, 本金: l.principal, 年利率: pc(l.rate, 2), 剩余本金: r0(s?.balance), 已还期数: s?.paid, 总期数: l.months }; }) });
const notes = () => ({ 笔记: store.all('notes').sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 12).map(n => ({ 标题: n.title, 日期: new Date(n.updatedAt ?? 0).toLocaleDateString('sv-SE'), 标的: n.symbols, 正文: plainText(n.body).slice(0, 900) })) });
const calendar = () => ({ 今天: today(), 未来三十天: upcoming(30).slice(0, 60).map(e => `${e.date}${e.time ? ` ${e.time}` : ''} ${e.title}${e.approx ? '（预计）' : ''}`), 监控中的预警: store.all('alerts').filter(a => a.active).map(describe) });

const some = name => () => store.all(name).length > 0;
export const SOURCES = [
  { id: 'portfolio', name: '投资组合', icon: 'briefcase', has: some('transactions'), build: portfolio, asks: ['我的组合现在最大的风险是什么？', '过去三个月收益主要来自哪里，靠的是运气还是配置？'] },
  { id: 'ledger', name: '收支与净资产', icon: 'wallet', has: some('entries'), build: ledger, asks: ['最近几个月钱花在哪里，哪几项最值得省？'] },
  { id: 'watch', name: '自选', icon: 'star', has: some('watchlists'), build: watch, asks: ['把自选里的公司按估值和增速比一比，哪些贵得有道理？'] },
  { id: 'journal', name: '交易日志', icon: 'book', has: some('journal'), build: journal, asks: ['从交易日志看，我的哪些习惯在亏钱？'] },
  { id: 'goals', name: '目标与贷款', icon: 'flag', has: () => store.all('goals').length + store.all('loans').length > 0, build: goals, asks: ['按现在的节奏，我的目标来得及吗？'] },
  { id: 'calendar', name: '日程与预警', icon: 'calendar', has: () => true, build: calendar, asks: ['接下来一个月有哪些日子要留意？'] },
  { id: 'market', name: '模拟市场', icon: 'chart', has: () => true, build: marketNow, asks: ['今天模拟市场里钱往哪里走？'] },
  { id: 'notes', name: '研究笔记', icon: 'note', has: some('notes'), build: notes, asks: ['读一遍我的笔记，挑出前后矛盾和一直没做的事。'] },
];
export function collect({ sources = [], symbols = [] }) {
  const out = {};
  for (const s of SOURCES) if (sources.includes(s.id)) { try { out[s.name] = s.build(); } catch (e) { console.error(`整理「${s.name}」失败`, e); } }
  if (symbols.length) out.标的 = symbols.map(symbolData).filter(Boolean);
  return Object.keys(out).length ? out : undefined;
}
