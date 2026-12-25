// 总览：净资产、组合、市场、日程、开支放在一页。各块可以隐藏和换位置。
import { html, useMemo } from '../vendor/preact.js';
import { Button, Check, DemoNote, IconButton, Menu, Page, Stats, openModal, toast } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { useCollection, useDoc } from '../core/store.js';
import { useHoldings } from '../core/holdings.js';
import { useWorth, useWorthSeries, toBase } from '../core/worth.js';
import { useCurve } from '../core/curve.js';
import { monthSummary } from '../lib/ledger.js';
import { go } from '../core/router.js';
import { fmt, dir, pctDir, today, ym } from '../core/format.js';
import { Contributions, Curve } from './home/portfolio.js';
import { MarketTable, Movers } from './home/market.js';
import { AlertsNear, Agenda, CashFlow, GoalsBlock, Quick, Spending, Start } from './home/life.js';
import { briefData, BRIEF_PROMPT } from './home/brief.js';

// own：只有自己的数据才有内容，什么都没录入时先不显示
const BLOCKS = [
  { id: 'curve', name: '组合走势', span: 8, own: true, View: Curve },
  { id: 'today', name: '今日盈亏来源', span: 4, own: true, View: Contributions },
  { id: 'market', name: '市场', span: 7, View: MarketTable },
  { id: 'movers', name: '涨跌榜', span: 5, View: Movers },
  { id: 'agenda', name: '近期日程', span: 4, View: Agenda },
  { id: 'alerts', name: '快要触发的预警', span: 4, View: AlertsNear },
  { id: 'goals', name: '目标进度', span: 4, own: true, View: GoalsBlock },
  { id: 'spend', name: '本月支出', span: 5, own: true, View: Spending },
  { id: 'cash', name: '近半年收支', span: 7, own: true, View: CashFlow },
  { id: 'quick', name: '快捷入口', span: 12, View: Quick },
];
const byId = new Map(BLOCKS.map(b => [b.id, b]));
const layoutOf = doc => {
  const order = (doc.order ?? []).filter(id => byId.has(id));
  return [...order, ...BLOCKS.map(b => b.id).filter(id => !order.includes(id))].map(id => ({ ...byId.get(id), hidden: !!doc.hidden?.includes(id) }));
};

export default function Home() {
  const [doc] = useDoc('home');
  const txs = useCollection('transactions'), accounts = useCollection('accounts'), entries = useCollection('entries');
  const blocks = layoutOf(doc);
  const blank = !txs.length && !accounts.length && !entries.length;
  const now = new Date();
  return html`<${Page} title="总览" desc=${`${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日，星期${'日一二三四五六'[now.getDay()]}`} class="hm"
    actions=${html`<${AskAI} title="今日简报" size="md" prompt=${BRIEF_PROMPT} data=${briefData} /><${Button} icon="sliders" onClick=${arrange}>调整版面<//>${html`<${Menu} label="新增" icon="plus" kind="primary" items=${[
      { label: '记一笔收支', icon: 'wallet', onClick: () => go('ledger', { action: 'new' }) },
      { label: '录入投资交易', icon: 'briefcase', onClick: () => go('portfolio', { action: 'new' }) },
      { label: '新建预警', icon: 'bell', onClick: () => go('alerts', { action: 'new' }) },
      { label: '写笔记', icon: 'note', onClick: () => go('notes', { action: 'new' }) },
      { label: '加日程', icon: 'calendar', onClick: () => go('calendar', { action: 'new', date: today() }) },
    ]} />`}`}>
    <${DemoNote} names=${['transactions', 'accounts', 'entries']} />
    ${blank ? html`<${Start} />` : html`<${Headline} />`}
    <div class="hm-grid">${blocks.filter(b => !b.hidden && !(blank && b.own)).map(b => html`<div key=${b.id} class="hm-b" style=${`--span:${b.span}`}><${b.View} /></div>`)}</div>
  <//>`;
}

/* ---------- 头条数字 ---------- */
function Headline() {
  const h = useHoldings('all');
  const w = useWorth();
  const series = useWorthSeries(2);
  const curve = useCurve('all', w.base);
  const entries = useCollection('entries');
  const month = useMemo(() => monthSummary(entries, ym(today()), toBase(w.base)), [entries, w.base]);
  const last = curve[curve.length - 1];
  const profit = last ? h.total - last.invested : NaN;
  const before = series.length > 1 ? w.net - series[0].net : NaN;
  return html`<${Stats} class="hm-stats" items=${[
    { label: '净资产', value: fmt.money(w.net, w.base, 0), delta: Number.isFinite(before) ? `比上月末 ${fmt.smoney(before, w.base, 0)}` : null, hint: w.liabilities > 0 ? `负债 ${fmt.money(w.liabilities, w.base, 0)}` : undefined },
    curve.length > 0 && { label: '投资资产', value: fmt.money(h.total, h.base, 0), hint: `其中现金 ${fmt.money(h.cash, h.base, 0)}` },
    curve.length > 0 && { label: '今日盈亏', value: fmt.smoney(h.dayChange, h.base, 0), dir: pctDir(h.dayPct), delta: fmt.spct(h.dayPct) },
    curve.length > 0 && { label: '累计盈亏', value: fmt.smoney(profit, h.base, 0), dir: dir(Math.round(profit)), delta: last?.invested > 0 ? fmt.spct(profit / last.invested) : null, hint: `净投入 ${fmt.money(last.invested, h.base, 0)}` },
    entries.length > 0 && { label: '本月结余', value: fmt.smoney(month.net, w.base, 0), hint: `收入 ${fmt.money(month.income, w.base, 0)}，支出 ${fmt.money(month.expense, w.base, 0)}` },
  ]} />`;
}

/* ---------- 版面 ---------- */
function arrange() {
  openModal(({ close }) => html`<${Arrange} close=${close} />`, { title: '调整版面', width: 420 });
}
function Arrange({ close }) {
  const [doc, set] = useDoc('home');
  const list = layoutOf(doc);
  const save = next => set({ order: next.map(b => b.id), hidden: next.filter(b => b.hidden).map(b => b.id) });
  const swap = (i, j) => { const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; save(next); };
  return html`<div class="stack">
    <ul class="hm-arr">${list.map((b, i) => html`<li key=${b.id}>
      <${Check} label=${b.name} checked=${!b.hidden} onChange=${on => save(list.map(x => (x.id === b.id ? { ...x, hidden: !on } : x)))} />
      <span><${IconButton} icon="up" label=${`上移 ${b.name}`} disabled=${!i} onClick=${() => swap(i, i - 1)} /><${IconButton} icon="down" label=${`下移 ${b.name}`} disabled=${i === list.length - 1} onClick=${() => swap(i, i + 1)} /></span>
    </li>`)}</ul>
    <div class="dlg-f"><${Button} onClick=${() => { set({ order: [], hidden: [] }); toast('已恢复默认版面'); }}>恢复默认<//><${Button} kind="primary" onClick=${() => close()}>完成<//></div>
  </div>`;
}
