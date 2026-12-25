// 记账：流水、日历、统计、账户、周期账单、导入导出。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Button, DemoNote, Empty, Icon, Page, Tabs, useLocal } from '../ui/kit.js';
import { today, ym } from '../core/format.js';
import { recurringDue } from '../lib/ledger.js';
import { NO_FILTER } from './ledger/calc.js';
import { useLedger } from './ledger/shared.js';
import { openEntry } from './ledger/form.js';
import { ListTab, QuickLine } from './ledger/list.js';
import { CalendarTab } from './ledger/calendar.js';
import { StatsTab } from './ledger/stats.js';
import { AccountsTab } from './ledger/accounts.js';
import { RecurringTab } from './ledger/recurring.js';
import { ImportTab } from './ledger/import.js';

const VIEWS = { list: ListTab, calendar: CalendarTab, stats: StatsTab, accounts: AccountsTab, recurring: RecurringTab, import: ImportTab };
const PREFILL = ['type', 'amount', 'currency', 'date', 'accountId', 'toAccountId', 'category', 'payee', 'note'];

export default function Ledger({ params = {} }) {
  const L = useLedger(), [tab, setTab] = useLocal('ledger.tab', 'list'), [month, setMonth] = useState(ym(today())), [filter, setFilter] = useState(NO_FILTER);
  const due = useMemo(() => recurringDue(L.recurring, '', today()).length, [L.recurring]);
  const show = f => { setFilter({ ...NO_FILTER, ...f }); setTab('list'); scrollTo(0, 0); };
  useEffect(() => {
    const p = params, f = Object.fromEntries(['q', 'category', 'account', 'tag', 'type', 'scope'].filter(k => p[k] && !(k === 'type' && p.action)).map(k => [k, p[k]]));
    if (/^\d{4}-\d{2}$/.test(p.month)) setMonth(p.month);
    if (VIEWS[p.tab]) setTab(p.tab);
    if (!p.action && Object.keys(f).length) show(f);
    if (p.action === 'new') return openEntry(Object.fromEntries(PREFILL.filter(k => p[k]).map(k => [k, p[k]])));
  }, [params]);
  useEffect(() => {
    const on = e => {
      if (e.key !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      openEntry();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
  const View = VIEWS[tab] ?? ListTab, blank = !L.entries.length && !L.accounts.length, add = html`<${Button} kind="primary" icon="plus" title="快捷键 N" onClick=${() => openEntry()}>记一笔<//>`;
  return html`<${Page} title="记账" actions=${add}>
    <${DemoNote} names=${['entries', 'accounts', 'recurring']} />
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'list', label: '流水' }, { id: 'calendar', label: '日历' }, { id: 'stats', label: '统计' }, { id: 'accounts', label: '账户' }, { id: 'recurring', label: '周期账单', count: due || undefined }, { id: 'import', label: '导入导出' }]} />
    ${blank && ['list', 'calendar', 'stats'].includes(tab) ? html`<${QuickLine} L=${L} /><${Empty} icon="receipt" title="记下第一笔" desc="在上面写一句「午饭 35 微信」按回车，或者把支付宝、微信的账单导进来" action=${html`<div class="row">${add}<${Button} onClick=${() => setTab('import')}>导入账单<//></div>`} />`
      : html`<${View} L=${L} month=${month} setMonth=${setMonth} filter=${filter} setFilter=${setFilter} show=${show} />`}
    ${['list', 'calendar'].includes(tab) && html`<button type="button" class="lg-fab" aria-label="记一笔" onClick=${() => openEntry()}><${Icon} name="plus" size=${24} /></button>`}<//>`;
}
