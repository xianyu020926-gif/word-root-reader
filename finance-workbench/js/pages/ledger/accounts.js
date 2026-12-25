// 账户：新建、编辑、归档、余额校准、信用卡账单。估值更新也给净资产页用。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, DateInput, Disclosure, Empty, Field, Icon, Input, KV, Menu, NumInput, Panel, Seg, Select, Stats, openModal, toast } from '../../ui/kit.js';
import { store, useCollection } from '../../core/store.js';
import { useWorth } from '../../core/worth.js';
import { holdings } from '../../core/holdings.js';
import { fx } from '../../core/fx.js';
import { fmt, today, uid } from '../../core/format.js';
import { go } from '../../core/router.js';
import { KIND_NAME, balances } from '../../lib/ledger.js';
import { adjustTo, adjustsOf, cardStatement } from './calc.js';
import { openEntry } from './form.js';
import { useBase } from './shared.js';

const ICON = { cash: 'coins', bank: 'building', wallet: 'wallet', invest: 'chart', asset: 'house', credit: 'card', loan: 'receipt' }, DEBT = ['credit', 'loan'], VALUED = ['asset', 'invest'];
export const GROUPS = [['现金与存款', ['bank', 'wallet', 'cash']], ['投资', ['invest']], ['其他资产', ['asset']], ['负债', DEBT]];

export const openAccount = (init = {}) => openModal(({ close }) => html`<${AccountForm} init=${init} close=${close} />`, { title: init.id ? '编辑账户' : '加账户', width: 480 });
function AccountForm({ init, close }) {
  const portfolios = useCollection('portfolios'), [base] = useBase(), [tried, setTried] = useState(false);
  const [a, setA] = useState({ name: '', kind: 'bank', currency: base, opening: NaN, openingDate: today(), alias: '', portfolioId: '', ...init }), set = p => setA(s => ({ ...s, ...p }));
  const linked = a.kind === 'invest' && a.portfolioId, day = (k, label) => html`<${Field} label=${label}><${NumInput} value=${a[k]} min=${1} max=${31} dp=${0} suffix="日" onChange=${v => set({ [k]: v })} /><//>`;
  const save = e => {
    e.preventDefault();
    if (!a.name.trim()) return setTried(true);
    store.put('accounts', { ...a, id: a.id ?? uid('acc-'), name: a.name.trim(), alias: a.alias.trim(), opening: linked ? 0 : a.opening || 0, portfolioId: a.kind === 'invest' ? a.portfolioId : '' });
    toast(init.id ? '已保存' : `已加上「${a.name.trim()}」`);
    close();
  };
  return html`<form class="lg-form" onSubmit=${save}>
    <${Field} label="名称" error=${tried && !a.name.trim() && '起个名字，例如 招商银行'}><${Input} value=${a.name} autofocus onInput=${name => set({ name })} placeholder=${{ asset: '房产、车、公积金、保险现金价值', loan: '房贷、车贷', credit: '招行信用卡' }[a.kind] ?? '招商银行'} /><//>
    <div class="lg-two"><${Field} label="类型"><${Select} value=${a.kind} onChange=${kind => set({ kind })} options=${Object.entries(KIND_NAME).map(([value, label]) => ({ value, label }))} /><//>
      <${Field} label="币种"><${Select} value=${a.currency} onChange=${currency => set({ currency })} options=${fx.list.map(c => ({ value: c.code, label: `${c.name} ${c.code}` }))} /><//></div>
    ${a.kind === 'invest' && html`<${Field} label="关联投资组合" hint=${linked ? '余额直接用组合的市值和现金，不用手动更新' : ''}><${Select} value=${a.portfolioId} onChange=${portfolioId => set({ portfolioId })} options=${[{ value: '', label: '不关联，自己更新估值' }, ...portfolios.map(p => ({ value: p.id, label: p.name }))]} /><//>`}
    ${!linked && html`<div class="lg-two"><${Field} label=${DEBT.includes(a.kind) ? '期初欠款' : VALUED.includes(a.kind) ? '期初估值' : '期初余额'}><${NumInput} value=${a.opening} onChange=${opening => set({ opening })} /><//><${Field} label="从哪天开始"><${DateInput} value=${a.openingDate} onChange=${openingDate => set({ openingDate })} /><//></div>`}
    ${a.kind === 'credit' && html`<div class="lg-two">${day('statementDay', '账单日')}${day('dueDay', '还款日')}<${Field} label="额度"><${NumInput} value=${a.limit} min=${0} onChange=${limit => set({ limit })} /><//></div>`}
    ${!VALUED.includes(a.kind) && a.kind !== 'loan' && html`<${Field} label="别名" hint="一句话记账时写这些词也认得，用空格隔开"><${Input} value=${a.alias} placeholder="微信 零钱" onInput=${alias => set({ alias })} /><//>`}
    <div class="dlg-f lg-foot"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存<//></div></form>`;
}

export const openReconcile = a => openModal(({ close }) => html`<${Reconcile} a=${a} close=${close} />`, { title: VALUED.includes(a.kind) ? `更新「${a.name}」的估值` : `校准「${a.name}」的余额`, width: 460 });
function Reconcile({ a, close }) {
  const entries = useCollection('entries'), [, convert] = useBase(), value = VALUED.includes(a.kind), debt = DEBT.includes(a.kind);
  const [date, setDate] = useState(today()), [real, setReal] = useState(NaN), [as, setAs] = useState('adjust');
  const plan = adjustTo(a, entries, date, debt ? -Math.abs(real) : real, { convert, mark: value ? 'value' : 'reconcile' }), book = balances([a], entries, { asOf: date, convert })[a.id], up = plan.diff > 0;
  const save = e => {
    e.preventDefault();
    if (!plan.diff) return;
    const before = plan.put.filter(x => x.id).concat(plan.drop.map(id => store.get('entries', id))).map(x => store.get('entries', x.id));
    const made = as === 'flow' ? [store.put('entries', { id: uid('e-'), date, type: up ? 'income' : 'expense', amount: Math.abs(plan.diff), currency: a.currency, accountId: a.id, toAccountId: '', category: up ? '其他收入' : '其他', payee: '', note: '校准时补记', tags: [] })] : store.putMany('entries', plan.put.map(x => ({ id: uid('e-'), ...x })));
    if (as !== 'flow' && plan.drop.length) store.remove('entries', plan.drop);
    toast(value ? '估值已更新' : '余额已校准', { action: '撤销', onAction: () => { store.remove('entries', made.map(x => x.id)); store.putMany('entries', before); } });
    close();
  };
  return html`<form class="lg-form" onSubmit=${save}>
    <div class="lg-two"><${Field} label=${debt ? '实际欠款' : value ? '现在值多少' : '实际余额'} hint=${`账面 ${fmt.money(debt ? -book : book, a.currency)}`}><${NumInput} autofocus value=${real} onChange=${setReal} /><//><${Field} label="哪天的数"><${DateInput} value=${date} onChange=${d => d && setDate(d)} /><//></div>
    ${Number.isFinite(real) && html`<p>${plan.diff ? `比账面${up ? '多' : '少'} ${fmt.money(Math.abs(plan.diff), a.currency)}` : '和账面一致，不用改'}</p>`}
    ${!value && !!plan.diff && Number.isFinite(real) && html`<${Field} label="差额怎么记"><${Seg} label="差额怎么记" items=${[{ id: 'adjust', label: '只改余额，不算收支' }, { id: 'flow', label: up ? '算漏记的收入' : '算漏记的支出' }]} value=${as} onChange=${setAs} /><//>`}
    <div class="dlg-f lg-foot"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit" disabled=${!plan.diff || !Number.isFinite(real)}>${value ? '更新估值' : '校准余额'}<//></div></form>`;
}

/** 一行账户；关联组合的显示组合市值 */
export function AccountRow({ a, L, balance, show }) {
  const used = L.entries.filter(e => e.accountId === a.id || e.toAccountId === a.id).length, linked = a.kind === 'invest' && a.portfolioId, value = VALUED.includes(a.kind);
  const x = linked ? holdings(a.portfolioId, L.base).total : balance, ccy = linked ? L.base : a.currency, s = a.kind === 'credit' ? cardStatement(a, L.entries, today(), L.convert) : null, seen = adjustsOf(a.id, L.entries).at(-1)?.date;
  const hide = archived => { store.patch('accounts', a.id, { archived }); toast(archived ? `已归档「${a.name}」${Math.abs(x) >= 0.01 ? '，余额仍计入净资产' : ''}` : `已恢复「${a.name}」`, { action: '撤销', onAction: () => store.patch('accounts', a.id, { archived: !archived }) }); };
  const lines = [KIND_NAME[a.kind], linked && '跟随投资组合', !linked && value && seen && `${seen} 更新过估值`, a.kind === 'credit' && a.limit > 0 && `额度还剩 ${fmt.num(a.limit + x, 0)}`, x < -0.005 && !DEBT.includes(a.kind) && '余额为负，可能漏记了收入或期初余额'].filter(Boolean);
  return html`<li class="lg-acc"><span class="lg-ic"><${Icon} name=${/车/.test(a.name) && a.kind === 'asset' ? 'car' : ICON[a.kind]} size=${19} /></span>
    <span><b>${a.name}</b><small>${lines.join('，')}</small>
      ${s && s.owed > 0.005 && html`<small>${`${+s.closed.slice(5, 7)} 月 ${+s.closed.slice(8)} 日账单 ${fmt.money(s.owed, a.currency)}，`}${s.left > 0.005 ? `还差 ${fmt.money(s.left, a.currency)}${s.due ? `，${s.days >= 0 ? `${+s.due.slice(5, 7)} 月 ${+s.due.slice(8)} 日前还` : `已过还款日 ${-s.days} 天`}` : ''}` : '已还清'}</small>`}</span>
    <span class="num"><b>${fmt.money(x, ccy)}</b>${ccy !== L.base && html`<small>约 ${fmt.money(L.convert(x, ccy), L.base)}</small>`}</span>
    <span class="lg-act">${s?.left > 0.005 && html`<${Button} size="sm" onClick=${() => openEntry({ type: 'transfer', amount: +s.left.toFixed(2), currency: a.currency, accountId: L.pickable.find(k => k.kind === 'bank')?.id, toAccountId: a.id, note: '信用卡还款' })}>还款<//>`}
      <${Menu} label=${`${a.name}：更多操作`} items=${[linked ? { label: '打开投资组合', icon: 'briefcase', onClick: () => go('portfolio', { id: a.portfolioId }) } : { label: value ? '更新估值' : '校准余额', icon: 'scale', onClick: () => openReconcile(a) }, show && used > 0 && { label: `看流水（${used} 笔）`, icon: 'receipt', onClick: () => show({ account: a.id, scope: 'all' }) }, !linked && { label: '转账', icon: 'swap', onClick: () => openEntry({ type: 'transfer', accountId: a.id }) }, { label: '编辑', icon: 'edit', onClick: () => openAccount(a) },
        { label: a.archived ? '恢复使用' : '归档', icon: a.archived ? 'undo' : 'lock', onClick: () => hide(!a.archived) }, !used && { label: '删除', icon: 'trash', danger: true, onClick: () => toast(`已删除「${a.name}」`, { action: '撤销', onAction: store.remove('accounts', a.id) }) }]} /></span></li>`;
}

export function AccountsTab({ L, show }) {
  const w = useWorth(L.base), now = today(), bal = useMemo(() => balances(L.accounts, L.entries, { asOf: now, convert: L.convert }), [L, now]), gone = L.accounts.filter(a => a.archived);
  if (!L.accounts.length) return html`<${Empty} icon="wallet" title="还没有账户" desc="记第一笔时会自动建好微信、现金这类常用账户，也可以先把银行卡和余额填好" action=${html`<${Button} kind="primary" icon="plus" onClick=${() => openAccount()}>加账户<//>`} />`;
  const list = (kinds, all) => all.filter(a => kinds.includes(a.kind)).map(a => html`<${AccountRow} key=${a.id} a=${a} L=${L} balance=${bal[a.id]} show=${show} />`);
  return html`<div class="spread"><p class="muted">余额由期初余额和流水算出；对不上时用「校准余额」。</p><${Button} size="sm" icon="plus" onClick=${() => openAccount()}>加账户<//></div>
    <${Stats} items=${[{ label: '资产', value: fmt.money(w.assets, L.base, 0) }, { label: '负债', value: fmt.money(w.liabilities, L.base, 0) }, { label: '净资产', value: fmt.money(w.net, L.base, 0), hint: html`<button type="button" class="link" onClick=${() => go('networth')}>看变化</button>` }]} />
    ${GROUPS.map(([title, kinds]) => [title, kinds, list(kinds, L.accounts.filter(a => !a.archived))]).filter(g => g[2].length).map(([title, kinds, items]) => html`<${Panel} key=${title} title=${title} actions=${html`<span class="num muted">${fmt.money(w.byKind.filter(k => kinds.includes(k.kind)).reduce((s, k) => s + k.value, 0), L.base)}</span>`}><ul class="lg-list">${items}</ul><//>`)}
    ${gone.length > 0 && html`<${Disclosure} title=${`已归档（${gone.length}）`}><ul class="lg-list">${list(Object.keys(KIND_NAME), gone)}</ul><//>`}`;
}
