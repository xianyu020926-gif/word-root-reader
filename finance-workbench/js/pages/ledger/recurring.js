// 周期账单：到期待确认、规则、每月每年固定支出合计。到期只提醒，不会自动记账。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Badge, Button, Check, DateInput, Empty, Field, Input, Menu, NumInput, Panel, Seg, Select, Stats, Table, openModal, toast } from '../../ui/kit.js';
import { store } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { addDays, fmt, parseDate, today, uid } from '../../core/format.js';
import { categoryInfo, nextDue, recurringDue } from '../../lib/ledger.js';
import { findRepeats, monthDays, perMonth, ruleText } from './calc.js';
import { AccountChips, CategoryGrid, TYPE_NAME, dayLabel, plain, realAccount, useLedger } from './shared.js';

const isSub = r => r.type === 'expense' && /会员|订阅|云|VIP|Plus|Premium/i.test(`${r.name} ${r.category}`);

/** 记下到期的几期：编号由规则和日期决定，两台设备都点也只会有一笔 */
function post(items) {
  const rules = [...new Set(items.map(i => i.id))].map(id => store.get('recurring', id));
  const made = store.putMany('entries', items.map(r => ({ id: `r-${r.id}-${r.date}`, date: r.date, type: r.type, amount: r.amount, currency: r.currency, accountId: r.accountId ?? '', toAccountId: r.toAccountId ?? '', category: r.category ?? '', payee: r.type === 'transfer' ? '' : r.name, note: r.type === 'transfer' ? r.name : '', tags: [], recurringId: r.id })));
  advance(rules, items);
  toast(`已记下 ${items.length} 笔`, { action: '撤销', onAction: () => { store.remove('entries', made.map(e => e.id)); store.putMany('recurring', rules); } });
}
const advance = (rules, items) => store.putMany('recurring', rules.map(r => ({ ...r, next: nextDue(r, items.filter(i => i.id === r.id).at(-1).date) })));
function skip(item) {
  const r = store.get('recurring', item.id);
  advance([r], [item]);
  toast(`已跳过 ${item.date} 这一期`, { action: '撤销', onAction: () => store.put('recurring', r) });
}

const openRule = (init = {}) => openModal(({ close }) => html`<${RuleForm} init=${init} close=${close} />`, { title: init.id ? '编辑周期账单' : '加周期账单', width: 520 });
function RuleForm({ init, close }) {
  const L = useLedger(), [r, setR] = useState({ name: '', type: 'expense', amount: NaN, currency: L.base, accountId: L.usual(), toAccountId: '', category: '', freq: 'monthly', next: today(), active: true, ...init }), [tried, setTried] = useState(false);
  const set = p => setR(s => ({ ...s, ...p })), move = r.type === 'transfer', eom = +r.next.slice(8) === monthDays(r.next.slice(0, 7)), [last, setLast] = useState(r.day === 31 || !init.id);
  const category = r.category || (move ? '' : L.suggest(r.name, r.type)?.category ?? ''), day = r.freq === 'weekly' ? parseDate(r.next).getDay() : r.freq === 'monthly' && eom && last ? 31 : +r.next.slice(8);
  const save = e => {
    e.preventDefault();
    if (!r.name.trim() || !(r.amount > 0) || (move && (!r.toAccountId || r.toAccountId === r.accountId))) return setTried(true);
    store.put('recurring', { ...r, id: r.id ?? uid('r-'), name: r.name.trim(), day, category: move ? '' : category || (r.type === 'income' ? '其他收入' : '其他'), accountId: realAccount(r.accountId, L.base, r.next), toAccountId: move ? r.toAccountId : '' });
    toast(init.id ? '已保存' : `已加上「${r.name.trim()}」`);
    close();
  };
  return html`<form class="lg-form" onSubmit=${save}>
    <${Seg} label="类型" items=${Object.entries(TYPE_NAME).map(([id, label]) => ({ id, label }))} value=${r.type} onChange=${type => set({ type, category: '' })} />
    <div class="lg-two"><${Field} label="名称" error=${tried && !r.name.trim() && '写上名称，例如 房租'}><${Input} autofocus value=${r.name} onInput=${name => set({ name })} placeholder="房租" /><//>
      <${Field} label="每期金额" error=${tried && !(r.amount > 0) && '填一个大于 0 的金额'}><div class="lg-range"><${NumInput} value=${r.amount} min=${0} onChange=${amount => set({ amount })} /><${Select} label="币种" value=${r.currency} onChange=${currency => set({ currency })} options=${fx.list.map(c => c.code)} /></div><//></div>
    <div class="lg-two"><${Field} label="多久一次"><${Seg} label="多久一次" items=${[{ id: 'weekly', label: '每周' }, { id: 'monthly', label: '每月' }, { id: 'yearly', label: '每年' }]} value=${r.freq} onChange=${freq => set({ freq })} /><//>
      <${Field} label="下一次的日期" hint=${`之后${ruleText({ ...r, day })}${day === 31 && r.freq === 'monthly' ? '（月末）' : ''}`}><${DateInput} value=${r.next} onChange=${next => next && set({ next })} /><//></div>
    ${r.freq === 'monthly' && eom && html`<${Check} checked=${last} onChange=${setLast} label="总在每月最后一天" />`}
    <${Field} label=${move ? '转出' : '账户'}><${AccountChips} accounts=${L.pickable} value=${r.accountId} onChange=${accountId => set({ accountId })} /><//>
    ${move ? html`<${Field} label="转入" error=${tried && (!r.toAccountId || r.toAccountId === r.accountId) && '选一个不同的账户'}><${AccountChips} accounts=${L.pickable} value=${r.toAccountId} onChange=${toAccountId => set({ toAccountId })} /><//>` : html`<${Field} label="分类"><${CategoryGrid} type=${r.type} value=${category} onChange=${c => set({ category: c })} /><//>`}
    <div class="dlg-f lg-foot"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存<//></div></form>`;
}

export function RecurringTab({ L }) {
  const now = today(), [edited, setEdited] = useState({}), all = useMemo(() => recurringDue(L.recurring, '', now).map(i => ({ ...i, amount: edited[i.key] ?? i.amount })), [L.recurring, edited, now]);
  const first = all.filter((i, k) => all.findIndex(j => j.id === i.id) === k), found = useMemo(() => findRepeats(L.entries, L.recurring, now), [L, now]), rows = [...L.recurring].sort((a, b) => (b.active !== false) - (a.active !== false) || (a.next < b.next ? -1 : 1));
  const total = fn => L.recurring.filter(r => r.active !== false && fn(r)).reduce((s, r) => s + L.convert(perMonth(r), r.currency), 0), fixed = total(r => r.type === 'expense'), subs = total(isSub), money = x => fmt.money(x, L.base, 0);
  const pause = r => { store.patch('recurring', r.id, { active: r.active === false, ...(r.active === false && r.next < now ? { next: nextDue(r, addDays(now, -1)) } : {}) }); toast(r.active === false ? `已恢复「${r.name}」` : `已停用「${r.name}」`, { action: '撤销', onAction: () => store.put('recurring', r) }); };
  if (!rows.length && !found.length) return html`<${Empty} icon="calendar" title="还没有周期账单" desc="把房租、话费、会员这些固定的支出加进来，到期会提醒你确认，还能看到每月固定要花多少" action=${html`<${Button} kind="primary" icon="plus" onClick=${() => openRule()}>加周期账单<//>`} />`;
  return html`
    ${first.length > 0 && html`<${Panel} title="到期待确认" sub="确认后才会记进流水；金额有变化可以先改" actions=${html`<${Button} kind="primary" size="sm" icon="check" onClick=${() => post(all)}>全部记下 ${all.length} 笔<//>`}>
      <ul class="lg-list">${first.map(i => { const more = all.filter(j => j.id === i.id).length - 1; return html`<li class="lg-due" key=${i.key}><span><b>${i.name}</b><small>${dayLabel(i.date)}，${i.type === 'transfer' ? `${L.nameOf(i.accountId)} → ${L.nameOf(i.toAccountId)}` : L.nameOf(i.accountId)}${more ? `，后面还有 ${more} 期` : ''}</small></span>
        <${NumInput} label=${`${i.name}的金额`} value=${i.amount} min=${0.01} suffix=${i.currency} onChange=${x => x > 0 && setEdited({ ...edited, [i.key]: x })} /><${Button} size="sm" onClick=${() => post([i])}>记下<//><${Button} size="sm" kind="ghost" onClick=${() => skip(i)}>跳过<//></li>`; })}</ul><//>`}
    <${Stats} items=${[{ label: '每月固定支出', value: money(fixed), hint: '按年、按周的已折成月' }, { label: '一年合计', value: money(fixed * 12) }, { label: '其中会员和订阅', value: money(subs), hint: `一年 ${money(subs * 12)}` }, { label: '每月固定收入', value: money(total(r => r.type === 'income')) }]} />
    <${Panel} title="全部周期账单" actions=${html`<${Button} size="sm" icon="plus" onClick=${() => openRule()}>加周期账单<//>`}>
      <${Table} rows=${rows} rowKey=${r => r.id} onRow=${openRule} columns=${[
        { key: 'name', label: '名称', render: r => html`<span class="lg-cell"><span>${r.name} ${r.active === false && html`<${Badge}>已停用<//>`}<small>${r.type === 'transfer' ? `转账到${L.nameOf(r.toAccountId)}` : categoryInfo(r.category, r.type).name}，${ruleText(r)}</small></span></span>` },
        { key: 'next', label: '下次', hideSm: true, sort: true, render: r => (r.active === false ? '—' : r.next) }, { key: 'amount', label: '每期', align: 'r', render: r => (r.currency === L.base ? plain(r.amount, L.base) : fmt.money(r.amount, r.currency)) },
        { key: 'month', label: '折合每月', align: 'r', hideSm: true, render: r => plain(L.convert(perMonth(r), r.currency), L.base) },
        { key: 'act', label: '', align: 'r', render: r => html`<span onClick=${e => e.stopPropagation()}><${Menu} label=${`${r.name}：更多操作`} items=${[{ label: '编辑', icon: 'edit', onClick: () => openRule(r) }, { label: r.active === false ? '恢复' : '停用', icon: r.active === false ? 'play' : 'pause', onClick: () => pause(r) }, { label: '删除', icon: 'trash', danger: true, onClick: () => toast(`已删除「${r.name}」，以前记下的流水不受影响`, { action: '撤销', onAction: store.remove('recurring', r.id) }) }]} /></span>` }]} /><//>
    ${found.length > 0 && html`<${Panel} title="像是固定支出" sub="最近几个月每月出现、金额相同，还没设成周期账单"><ul class="lg-list">${found.map(r => html`<li class="lg-due" key=${r.name + r.amount}><span><b>${r.name}</b><small>${ruleText(r)}，${L.nameOf(r.accountId)}</small></span><span class="num">${plain(r.amount, r.currency)}</span><${Button} size="sm" onClick=${() => openRule(r)}>设为周期账单<//></li>`)}</ul><//>`}`;
}
