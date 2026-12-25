import { html, useMemo } from '../../vendor/preact.js';
import { Button, Icon, Panel, Progress } from '../../ui/kit.js';
import { BarChart, GroupedBars } from '../../charts/basic.js';
import { budgetStatus, monthSummary, monthlySeries } from '../../lib/ledger.js';
import { eventsBetween } from '../../lib/events.js';
import { store, useCollection, useDoc } from '../../core/store.js';
import { useTick } from '../../core/market.js';
import { alertGap, alertValue, describe, evaluate } from '../../core/alerts.js';
import { toBase } from '../../core/worth.js';
import { PAGES } from '../../registry.js';
import { addDays, daysBetween, fmt, parseDate, today, ym } from '../../core/format.js';
import { go } from '../../core/router.js';

const more = (label, page, params) => html`<${Button} kind="ghost" size="sm" onClick=${() => go(page, params)}>${label}<//>`;
const useBase = () => useDoc('prefs')[0].currency ?? 'CNY';

/** 未来 14 天的日程：规则日历 + 自建 + 账单；只带自选和持仓公司的财报 */
export function upcoming(days = 14) {
  const symbols = [...new Set([...store.all('watchlists').flatMap(l => l.symbols), ...store.all('transactions').map(t => t.symbol).filter(Boolean)])];
  return eventsBetween(today(), addDays(today(), days), { user: store.all('events'), symbols, recurring: store.all('recurring'), loans: store.all('loans') });
}
export function Agenda() {
  const events = useCollection('events'), recurring = useCollection('recurring'), loans = useCollection('loans'), lists = useCollection('watchlists'), txs = useCollection('transactions');
  const day = today();
  const list = useMemo(() => upcoming().slice(0, 7), [events, recurring, loans, lists, txs, day]);
  const when = d => { const n = daysBetween(day, d); return n === 0 ? '今天' : n === 1 ? '明天' : `${+d.slice(5, 7)}/${+d.slice(8)}`; };
  return html`<${Panel} title="近期日程" actions=${more('日历', 'calendar')}>
    ${list.length ? html`<ul class="hm-ag">${list.map(e => html`<li key=${e.id}><time datetime=${e.date}><b>${when(e.date)}</b><small>周${'日一二三四五六'[parseDate(e.date).getDay()]}</small></time><span>${e.title}${e.time && html`<small>${e.time}</small>`}</span></li>`)}</ul>` : html`<p class="muted small">未来两周没有日程。</p>`}
  <//>`;
}

export function AlertsNear() {
  useTick(5000);
  const list = useCollection('alerts').filter(a => a.active).map(a => {
    const { value } = evaluate(a);
    return { ...a, now: value, ...alertGap(a, value) };
  }).filter(a => Number.isFinite(a.gap)).sort((a, b) => a.gap - b.gap).slice(0, 5);
  return html`<${Panel} title="快要触发的预警" actions=${more('全部', 'alerts')}>
    ${list.length ? html`<ul class="hm-al">${list.map(a => html`<li key=${a.id}><button type="button" onClick=${() => go('chart', { symbol: a.symbol })}>${describe(a)}</button><small>${a.gap <= 0 ? '已满足' : `还差 ${a.text}`}，现在 ${alertValue(a, a.now)}</small></li>`)}</ul>`
      : html`<p class="muted small">没有正在监控的预警。</p><div><${Button} size="sm" onClick=${() => go('alerts', { action: 'new' })}>新建预警<//></div>`}
  <//>`;
}

export function GoalsBlock() {
  const goals = useCollection('goals');
  return html`<${Panel} title="目标进度" actions=${more('目标', 'goals')}>
    ${goals.length ? html`<ul class="hm-goals">${goals.slice(0, 4).map(g => {
      const r = g.target > 0 ? g.saved / g.target : 0;
      const left = g.deadline ? daysBetween(today(), g.deadline) : NaN;
      return html`<li key=${g.id}><div class="spread"><b>${g.name}</b><span class="tnum">${fmt.pct(r, 0)}</span></div><${Progress} value=${Math.min(1, r)} label=${g.name} /><small>${fmt.cmoney(g.saved, g.currency, 1)}，目标 ${fmt.cmoney(g.target, g.currency, 1)}${left > 0 ? `，剩 ${left > 60 ? `${Math.round(left / 30.4)} 个月` : `${left} 天`}` : ''}</small></li>`;
    })}</ul>` : html`<p class="muted small">给买房、旅行或退休定个目标，这里会显示进度。</p><div><${Button} size="sm" onClick=${() => go('goals')}>设一个目标<//></div>`}
  <//>`;
}

export function Spending() {
  const entries = useCollection('entries'), budgets = useCollection('budgets'), base = useBase();
  const now = ym(today());
  const { s, whole } = useMemo(() => {
    const status = budgetStatus(budgets, entries, now, toBase(base));
    const total = status.find(b => b.category === '总预算');
    const sum = total ? total.budget : status.reduce((a, b) => a + b.budget, 0);
    return { s: monthSummary(entries, now, toBase(base)), whole: sum };
  }, [entries, budgets, now, base]);
  const top = s.byCategory.slice(0, 6);
  const rest = s.byCategory.slice(6).reduce((a, x) => a + x.amount, 0);
  if (!entries.length) return html`<${Panel} title="本月支出"><p class="muted small">记账后，这里按分类列出本月花销。</p><div><${Button} size="sm" onClick=${() => go('ledger', { action: 'new' })}>记一笔<//></div><//>`;
  return html`<${Panel} title="本月支出" sub=${`${fmt.money(s.expense, base, 0)}${whole > 0 ? `，预算 ${fmt.money(whole, base, 0)}` : ''}`} actions=${more('记账', 'ledger')}>
    ${whole > 0 && html`<${Progress} value=${Math.min(1, s.expense / whole)} tone=${s.expense > whole ? 'warn' : undefined} label="本月预算使用" />`}
    ${top.length ? html`<${BarChart} horizontal table=${false} fmt=${v => fmt.money(v, base, 0)} items=${[...top.map(c => ({ label: c.category, value: c.amount })), ...(rest > 0 ? [{ label: '其余分类', value: rest }] : [])]} />` : html`<p class="muted small">这个月还没有支出。</p>`}
  <//>`;
}

export function CashFlow() {
  const entries = useCollection('entries'), base = useBase();
  const list = useMemo(() => monthlySeries(entries, 6, toBase(base)), [entries, base]);
  const full = list.slice(0, -1).filter(m => m.income || m.expense);
  const avg = full.reduce((a, m) => a + m.net, 0) / full.length;
  if (!entries.length) return html`<${Panel} title="近半年收支"><p class="muted small">有流水后，这里对比每个月的收入和支出。</p><//>`;
  return html`<${Panel} title="近半年收支" sub=${full.length ? `过去 ${full.length} 个完整月平均每月结余 ${fmt.smoney(avg, base, 0)}` : undefined} actions=${more('净资产', 'networth')}>
    <${GroupedBars} height=${250} table=${false} fmt=${v => fmt.cmoney(v, base, 1)} labels=${list.map(m => `${+m.ym.slice(5)} 月`)} series=${[{ name: '收入', values: list.map(m => m.income) }, { name: '支出', values: list.map(m => m.expense) }]} />
  <//>`;
}

export function Quick() {
  const recent = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('fw.ui.recent') ?? '[]').filter(id => id !== 'home'); } catch { return []; }
  }, []);
  const ids = [...new Set([...recent, 'chart', 'portfolio', 'ledger', 'backtest', 'valuation', 'calculators', 'loans', 'glossary'])].slice(0, 8);
  return html`<${Panel} title=${recent.length ? '最近用过' : '常用'}>
    <nav class="hm-quick" aria-label="快捷入口">${ids.map(id => PAGES.find(p => p.id === id)).filter(Boolean).map(p => html`<button key=${p.id} type="button" onClick=${() => go(p.id)}><${Icon} name=${p.icon} /><span>${p.name}</span></button>`)}</nav>
  <//>`;
}

/** 没有任何个人数据时的起点 */
export function Start() {
  const steps = [
    ['briefcase', '录入投资', '逐笔记录买卖，或导入券商 CSV，得到收益率、持仓和风险。', '录入交易', () => go('portfolio', { action: 'new' })],
    ['wallet', '开始记账', '建账户、记收支，或导入支付宝、微信账单。', '记一笔', () => go('ledger', { action: 'new' })],
    ['star', '挑几个标的', '把想看的放进自选，设好预警。', '建自选', () => go('watchlist')],
  ];
  return html`<section class="hm-start">
    ${steps.map(([icon, title, desc, label, fn]) => html`<div key=${title}><${Icon} name=${icon} size=${22} /><h2>${title}</h2><p>${desc}</p><${Button} onClick=${fn}>${label}<//></div>`)}
    ${!store.hasDemo() && html`<p class="small muted">想先看看效果？<button type="button" class="link" onClick=${() => store.restoreDemo()}>载入示例数据</button></p>`}
  </section>`;
}
