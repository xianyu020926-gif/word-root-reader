// 流水：一行文字记账、月度小结、按日分组的列表、筛选、多选批量改。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Empty, Field, Icon, Input, NumInput, Panel, Seg, Select, Stats, toast, useLocal } from '../../ui/kit.js';
import { fmt, today } from '../../core/format.js';
import { store } from '../../core/store.js';
import { CATEGORIES, balances, categoryInfo } from '../../lib/ledger.js';
import { parseQuick } from '../../lib/quickadd.js';
import { NO_FILTER, comparePeriods, filterCount, filterEntries, groupDays, newestFirst } from './calc.js';
import { EntryRow, MonthNav, TYPE_NAME, addEntry, changeEntries, dayLabel, dropEntries, pickAccount, pickCategory, plain, realAccount } from './shared.js';
import { openEntry } from './form.js';

const MISSING = { amount: '金额', account: '账户', toAccount: '转入账户' };

export function QuickLine({ L }) {
  const [text, setText] = useLocal('ledger.draft', ''), [last, setLast] = useLocal('ledger.account', '');
  const p = useMemo(() => (text.trim() ? parseQuick(text, { today: today(), accounts: L.pickable, lastAccountId: L.usual(last), suggest: L.suggest }) : null), [text, last, L]);
  const name = id => L.pickable.find(a => a.id === id)?.name ?? '', init = p && { type: p.type, amount: p.amount, currency: p.currency, date: p.date, accountId: p.accountId, toAccountId: p.toAccountId, category: p.category, payee: '', note: p.note, tags: p.tags };
  const save = ev => {
    ev.preventDefault();
    if (!p) return;
    if (!p.ok) return toast(`还缺${p.missing.map(k => MISSING[k]).join('、')}`, { tone: 'warn' });
    const e = addEntry(init, L);
    if (e.type !== 'transfer') setLast(e.accountId);
    setText('');
  };
  return html`<div class="lg-quick">
    <form onSubmit=${save}><${Input} value=${text} onInput=${setText} label="一句话记账" placeholder="午饭 35 微信" autocomplete="off" enterkeyhint="done" /><${Button} type="submit" kind="primary" disabled=${!p?.ok}>记下<//></form>
    <div class="lg-seen" aria-live="polite">${p ? html`<b class="num">${TYPE_NAME[p.type]} ${p.amount > 0 ? fmt.money(p.amount, p.currency) : '？'}</b>
      ${p.category && html`<span><${Icon} name=${categoryInfo(p.category, p.type).icon} size=${16} />${p.category.replace('/', ' · ')}</span>`}
      <span>${p.type === 'transfer' ? `${name(p.accountId) || '？'} → ${name(p.toAccountId) || '？'}` : name(p.accountId)}</span><span>${dayLabel(p.date)}</span>${p.tags.map(t => html`<span key=${t}>#${t}</span>`)}
      ${p.missing.length > 0 && html`<span class="lg-miss">还缺${p.missing.map(k => MISSING[k]).join('、')}</span>`}
      <button type="button" class="link" onClick=${() => { openEntry(init); setText(''); }}>改一下</button>`
      : html`<span class="muted"><span class="hide-sm">日期、账户、分类会自动认出来。</span>例如「昨天 打车 28.5」「转 500 到现金」<span class="hide-sm">「买菜 30+18.6 #家里」</span></span>`}</div>
  </div>`;
}

function Filters({ L, f, set }) {
  const names = [...new Set([...(f.type === 'income' ? [] : CATEGORIES.expense), ...(f.type === 'expense' ? [] : CATEGORIES.income)].map(c => c.name).concat(f.category || []))];
  const tags = useMemo(() => [...new Set(L.entries.flatMap(e => e.tags ?? []))], [L.entries]), pick = (label, k, options, all) => html`<${Field} label=${label}><${Select} value=${f[k]} onChange=${v => set({ [k]: v })} options=${[{ value: '', label: all }, ...options]} /><//>`;
  return html`<div class="lg-filter">
    <${Field} label="范围"><${Seg} label="范围" items=${[{ id: 'month', label: '本月' }, { id: 'year', label: '全年' }, { id: 'all', label: '全部' }]} value=${f.scope} onChange=${scope => set({ scope })} /><//>
    ${pick('类型', 'type', Object.entries(TYPE_NAME).map(([value, label]) => ({ value, label })), '不限')}
    ${pick('分类', 'category', names, '不限')}${pick('账户', 'account', L.accounts.map(a => ({ value: a.id, label: a.name })), '不限')}${tags.length > 0 && pick('标签', 'tag', tags, '不限')}
    <${Field} label="金额"><div class="lg-range"><${NumInput} label="最低金额" value=${f.min} min=${0} onChange=${min => set({ min })} /><span>到</span><${NumInput} label="最高金额" value=${f.max} min=${0} onChange=${max => set({ max })} /></div><//>
  </div>`;
}

export function ListTab({ L, month, setMonth, filter: f, setFilter }) {
  const now = today(), [open, setOpen] = useState(false), [picked, setPicked] = useState(null), [shown, setShown] = useState(200), n = filterCount(f), set = p => setFilter({ ...f, ...p });
  const { cur, prev, running } = useMemo(() => comparePeriods(L.entries, month, now, L.convert), [L, month, now]);
  const rows = useMemo(() => newestFirst(filterEntries(f.scope === 'all' ? L.entries : L.entries.filter(e => e.date.startsWith(f.scope === 'year' ? month.slice(0, 4) : month)), f, L.nameOf)), [L, month, f]);
  const days = useMemo(() => groupDays(rows.slice(0, shown), L.convert), [rows, shown, L]), sum = type => rows.reduce((s, e) => (e.type === type ? s + L.convert(e.amount, e.currency, e.date) : s), 0);
  const dp = Math.max(cur.expense, cur.income, Math.abs(cur.net)) >= 1e4 ? 0 : 2; // 上万时不显示分，手机上才放得下
  const vs = k => (prev[k] > 0 ? `比上月${running ? '同期' : ''} ${fmt.spct(cur[k] / prev[k] - 1, 0)}` : `上月${running ? '同期' : ''}没有`), last = L.entries.reduce((m, e) => (e.date > m ? e.date : m), '').slice(0, 7);
  const chosen = picked ? rows.filter(e => picked.has(e.id)) : [], toggle = id => { const s = new Set(picked); if (!s.delete(id)) s.add(id); setPicked(s); };
  const bulk = {
    category: async () => {
      const type = chosen.find(e => e.type !== 'transfer')?.type, list = chosen.filter(e => e.type === type), category = type && (await pickCategory(type));
      if (category) { changeEntries(list.map(e => ({ ...e, category })), `已把 ${list.length} 笔改为 ${category}`); setPicked(null); }
    },
    account: async () => {
      const got = await pickAccount(L.pickable);
      if (!got) return;
      const id = realAccount(got, L.base, today()), list = chosen.filter(e => e.accountId && e.toAccountId !== id);
      changeEntries(list.map(e => ({ ...e, accountId: id })), `已把 ${list.length} 笔改到${store.get('accounts', id).name}`);
      setPicked(null);
    },
    drop: () => { dropEntries(chosen.map(e => e.id), `已删除 ${chosen.length} 笔`); setPicked(null); },
  };
  return html`<${QuickLine} L=${L} />
    <${MonthNav} value=${month} onChange=${setMonth} max=${last} />
    <${Stats} class="lg-stats" items=${[{ label: '支出', value: fmt.money(cur.expense, L.base, dp), hint: vs('expense') }, { label: '收入', value: fmt.money(cur.income, L.base, dp), hint: vs('income') }, { label: '结余', value: fmt.money(cur.net, L.base, dp), hint: cur.income > 0 ? `占收入 ${fmt.pct(cur.saveRate, 0)}` : '还没有收入' }]} />
    <div class="grid g21"><div class="stack">
      <div class="lg-find"><${Input} type="search" value=${f.q} onInput=${q => set({ q })} label="搜索流水" placeholder="搜对方、备注、标签" /><${Button} icon="filter" pressed=${open} onClick=${() => setOpen(!open)}>筛选${n > 0 ? ` ${n}` : ''}<//><${Button} icon="check" pressed=${!!picked} onClick=${() => setPicked(picked ? null : new Set())}>多选<//></div>
      ${open && html`<${Filters} L=${L} f=${f} set=${set} />`}
      ${n > 0 && html`<p class="lg-found"><span>${{ month: fmt.month(month), year: `${month.slice(0, 4)} 年`, all: '全部时间' }[f.scope]}找到 ${rows.length} 笔，支出 ${plain(sum('expense'), L.base)}，收入 ${plain(sum('income'), L.base)}</span>
        ${f.category && html`<span class="chip">${f.category.replace('/', ' · ')}<button type="button" aria-label="去掉分类条件" onClick=${() => set({ category: '' })}><${Icon} name="x" size=${14} /></button></span>`}
        <button type="button" class="link" onClick=${() => { setFilter(NO_FILTER); setOpen(false); }}>清除条件</button></p>`}
      ${days.map(d => html`<section class="lg-day" key=${d.date}><header><h3>${dayLabel(d.date)}</h3><span class="num">${d.expense !== 0 && `支出 ${plain(d.expense, L.base)}`}${d.income !== 0 && `　收入 ${plain(d.income, L.base)}`}</span></header>
        <ul>${d.items.map(e => html`<${EntryRow} key=${e.id} e=${e} L=${L} onOpen=${openEntry} picked=${picked?.has(e.id)} onPick=${picked && toggle} />`)}</ul></section>`)}
      ${rows.length > shown && html`<${Button} onClick=${() => setShown(shown + 200)}>再显示 ${Math.min(200, rows.length - shown)} 笔<//>`}
      ${!rows.length && html`<${Empty} icon="receipt" title=${n ? '没有符合条件的流水' : `${fmt.month(month)}还没有流水`} desc=${n ? '换个范围或放宽条件试试' : '在上面写一句「午饭 35 微信」，或点右上角「记一笔」'} action=${n ? html`<${Button} onClick=${() => setFilter(NO_FILTER)}>清除条件<//>` : html`<${Button} icon="plus" onClick=${() => openEntry({ date: month === now.slice(0, 7) ? now : `${month}-01` })}>记一笔<//>`} />`}
    </div>
    <${Side} L=${L} s=${cur} set=${set} now=${now} /></div>
    ${picked && html`<div class="lg-bulk" role="toolbar" aria-label="批量操作"><strong>已选 ${chosen.length} 笔</strong><${Button} size="sm" kind="ghost" onClick=${() => setPicked(new Set(chosen.length === rows.length ? [] : rows.map(e => e.id)))}>${chosen.length === rows.length ? '全不选' : `全选 ${rows.length} 笔`}<//>
      <${Button} size="sm" disabled=${!chosen.some(e => e.type !== 'transfer')} onClick=${bulk.category}>改分类<//><${Button} size="sm" disabled=${!chosen.length} onClick=${bulk.account}>改账户<//><${Button} size="sm" kind="danger" disabled=${!chosen.length} onClick=${bulk.drop}>删除<//><${Button} size="sm" kind="ghost" onClick=${() => setPicked(null)}>完成<//></div>`}`;
}

/** 宽屏右侧：本月分类和账户余额，点了就按它筛选 */
function Side({ L, s, set, now }) {
  const bal = useMemo(() => balances(L.accounts, L.entries, { asOf: now, convert: L.convert }), [L, now]), top = s.byCategory[0]?.amount;
  return html`<aside class="stack lg-side">
    ${s.byCategory.length > 0 && html`<${Panel} title="花在哪里"><ul class="lg-mini">${s.byCategory.slice(0, 9).map(c => html`<li key=${c.category}><button type="button" onClick=${() => set({ category: c.category, scope: 'month' })}><span>${c.category}</span><span class="num">${plain(c.amount, L.base)}</span><i style=${`width:${Math.max(0, c.amount / top) * 100}%`}></i></button></li>`)}</ul><//>`}
    ${L.accounts.length > 0 && html`<${Panel} title="账户余额"><ul class="lg-mini">${L.accounts.filter(a => !a.archived && !a.portfolioId && a.kind !== 'asset').map(a => html`<li key=${a.id}><button type="button" onClick=${() => set({ account: a.id })}><span>${a.name}</span><span class="num">${fmt.money(bal[a.id], a.currency)}</span></button></li>`)}</ul><//>`}
  </aside>`;
}
