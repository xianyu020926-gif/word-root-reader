// 记账、预算、净资产三页共用：取数、保存、账户与分类的选择、流水行。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Check, Icon, IconButton, cx, openModal, promptBox, toast } from '../../ui/kit.js';
import { store, useCollection, useDoc } from '../../core/store.js';
import { toBase } from '../../core/worth.js';
import { fx } from '../../core/fx.js';
import { daysBetween, fmt, parseDate, today, uid, ym } from '../../core/format.js';
import { CATEGORIES, categoryInfo } from '../../lib/ledger.js';
import { learnCategories, suggestCategory } from '../../lib/quickadd.js';
import { shiftMonth } from './calc.js';

export const TYPE_NAME = { expense: '支出', income: '收入', transfer: '转账' };
const OPTS = { rules: [] };
const STARTERS = [['微信', 'wallet'], ['支付宝', 'wallet'], ['现金', 'cash'], ['银行卡', 'bank'], ['信用卡', 'credit']];

export function useBase() {
  const [prefs] = useDoc('prefs'), base = prefs.currency ?? 'CNY';
  return [base, useMemo(() => toBase(base), [base, prefs.fx])];
}

/** 常用账户里用户还没有的那几个。钱包按牌子分：有支付宝不等于有微信 */
const BRAND = /微信|支付宝/;
export function lacking(accounts, base) {
  const said = a => `${a.name} ${a.alias ?? ''}`;
  const held = ([name, kind]) => accounts.some(a => said(a).includes(name) || (a.kind === kind && !(kind === 'wallet' && BRAND.test(said(a)))));
  return STARTERS.filter(s => !held(s)).map(([name, kind]) => ({ id: `new:${name}`, name, kind, currency: base }));
}
/** 没建过的常用账户也列出来供选择，第一次用到才真正建立 */
export function useLedger() {
  const entries = useCollection('entries'), accounts = useCollection('accounts'), recurring = useCollection('recurring');
  const [base, convert] = useBase(), { rules } = useDoc('ledger', OPTS)[0];
  return useMemo(() => {
    const names = new Map(accounts.map(a => [a.id, a.name])), learned = learnCategories(entries), live = accounts.filter(a => !a.archived), count = {};
    for (const e of entries.slice(-200)) if (e.type === 'expense') count[e.accountId] = (count[e.accountId] ?? 0) + 1;
    const pickable = [...live, ...lacking(live.length ? accounts : [], base)], often = [...pickable].sort((a, b) => (count[b.id] ?? 0) - (count[a.id] ?? 0))[0].id;
    return {
      entries, accounts, recurring, base, convert, rules, pickable,
      /** 默认账户：上次用的，没有就取最近最常用的 */
      usual: last => (pickable.some(a => a.id === last) ? last : often),
      nameOf: id => names.get(id) ?? '',
      suggest: (text, type) => suggestCategory(text, type, { learned, rules }),
    };
  }, [entries, accounts, recurring, base, convert, rules]);
}
export const setRules = rules => store.setDoc('ledger', { rules });

export function realAccount(id, base, date) {
  const s = STARTERS.find(([name]) => `new:${name}` === id);
  if (!s) return id ?? '';
  const old = store.all('accounts').find(a => a.name === s[0] && !a.archived);
  return (old ?? store.put('accounts', { id: uid('acc-'), name: s[0], kind: s[1], currency: base, opening: 0, openingDate: date })).id;
}

const dpOf = ccy => fx.list.find(c => c.code === ccy)?.dp ?? 2;
/** 跨币种转账没填到账金额时按当前汇率记下来，以后汇率变了余额也不会跟着动 */
export function saveEntry(e, base) {
  const accountId = realAccount(e.accountId, base, e.date), toAccountId = realAccount(e.toAccountId, base, e.date), to = store.get('accounts', toAccountId);
  const cross = e.type === 'transfer' && accountId && to && to.currency !== e.currency;
  return store.put('entries', { ...e, accountId, toAccountId, toAmount: !cross ? undefined : e.toAmount > 0 ? e.toAmount : +fx.convert(e.amount, e.currency, to.currency).toFixed(dpOf(to.currency)) });
}
export function addEntry(e, L) {
  const saved = saveEntry({ id: uid('e-'), ...e }, L.base);
  toast(`已记下 ${titleOf(saved)} ${amountText(saved, L.base)}`, { action: '撤销', onAction: () => store.remove('entries', saved.id) });
  return saved;
}
export function changeEntries(list, text) {
  const before = list.map(e => store.get('entries', e.id)).filter(Boolean);
  store.putMany('entries', list);
  toast(text, { action: '撤销', onAction: () => store.putMany('entries', before) });
}
export function dropEntries(ids, text = '已删除') {
  toast(text, { action: '撤销', onAction: store.remove('entries', ids) });
}

/* ───────────── 文字 ───────────── */

export const plain = (x, ccy) => fmt.num(x, dpOf(ccy));
export function titleOf(e) {
  const c = categoryInfo(e.category, e.type);
  return e.payee || e.note || (e.adjust === 'value' ? '更新估值' : e.adjust ? '校准余额' : e.type === 'transfer' ? '转账' : c.sub || c.name);
}
/** 收支一律墨色，用正负号区分；和本位币相同就不写币种 */
export function amountText(e, base) {
  if (e.type === 'transfer' && !e.adjust) return e.currency === base ? plain(e.amount, base) : fmt.money(e.amount, e.currency);
  const x = e.type === 'income' || (e.adjust && e.toAccountId) ? e.amount : -e.amount;
  return e.currency === base ? fmt.signed(x, dpOf(base)) : fmt.smoney(x, e.currency);
}
export function dayLabel(d) {
  const near = { 0: '今天', 1: '昨天', 2: '前天', '-1': '明天' }[daysBetween(d, today())], year = d.slice(0, 4) === today().slice(0, 4) ? '' : `${d.slice(0, 4)} 年 `;
  return `${year}${+d.slice(5, 7)} 月 ${+d.slice(8)} 日 ${near ?? `周${'日一二三四五六'[parseDate(d).getDay()]}`}`;
}

/* ───────────── 控件 ───────────── */

export function MonthNav({ value, onChange, max }) {
  const year = value.length === 4, now = year ? today().slice(0, 4) : ym(today()), unit = year ? '年' : '月', step = n => onChange(year ? String(+value + n) : shiftMonth(value, n));
  return html`<div class="lg-nav"><${IconButton} icon="left" label=${`上一${unit}`} onClick=${() => step(-1)} /><strong>${year ? `${value} 年` : fmt.month(value)}</strong>
    <${IconButton} icon="right" label=${`下一${unit}`} disabled=${value >= (max > now ? max : now)} onClick=${() => step(1)} />
    ${value !== now && html`<${Button} size="sm" kind="ghost" onClick=${() => onChange(now)}>回到${year ? '今年' : '本月'}<//>`}</div>`;
}

export function CategoryGrid({ type, value, onChange }) {
  const cur = value ? categoryInfo(value, type) : {}, cats = CATEGORIES[type], subs = cats.find(c => c.name === cur.name)?.subs ?? [];
  const own = async () => {
    const s = (await promptBox({ title: `「${cur.name}」下的细分`, placeholder: '例如 夜宵' }))?.trim();
    if (s) onChange(`${cur.name}/${s.replaceAll('/', ' ')}`);
  };
  return html`<div class="lg-cats" role="radiogroup" aria-label="分类">${cats.map(c => html`<button key=${c.name} type="button" role="radio" aria-checked=${c.name === cur.name} onClick=${() => onChange(c.name)}><${Icon} name=${c.icon} size=${20} />${c.name}</button>`)}</div>
    ${cur.name && html`<div class="lg-chips" role="group" aria-label="细分">
      ${[...new Set([...subs, cur.sub].filter(Boolean))].map(s => html`<button key=${s} type="button" aria-pressed=${s === cur.sub} onClick=${() => onChange(s === cur.sub ? cur.name : `${cur.name}/${s}`)}>${s}</button>`)}
      <button type="button" class="muted" onClick=${own}>自定义</button>
    </div>`}`;
}
/** 弹出分类表，返回 '餐饮/外卖' 或 null */
export const pickCategory = (type, value = '') => new Promise(done => openModal(({ close }) => {
  const [v, setV] = useState(value);
  return html`<div class="stack"><${CategoryGrid} type=${type} value=${v} onChange=${setV} /></div><div class="dlg-f lg-foot"><${Button} kind="primary" disabled=${!v} onClick=${() => close(v)}>用这个分类<//></div>`;
}, { title: '选择分类', width: 520, onClose: v => done(typeof v === 'string' ? v : null) }));

export const AccountChips = ({ accounts, value, onChange, label = '账户' }) => html`<div class="lg-chips" role="radiogroup" aria-label=${label}>
  ${accounts.map(a => html`<button key=${a.id} type="button" role="radio" aria-checked=${a.id === value} onClick=${() => onChange(a.id)}>${a.name}</button>`)}</div>`;
export const pickAccount = accounts => new Promise(done => openModal(({ close }) => html`<${AccountChips} accounts=${accounts} onChange=${id => close(id)} />`, { title: '选择账户', width: 440, onClose: v => done(typeof v === 'string' ? v : null) }));

/** 点图标改分类，点其余部分打开整笔；onPick 存在时是多选状态 */
export function EntryRow({ e, L, onOpen, picked, onPick }) {
  const move = e.type === 'transfer', c = categoryInfo(e.category, e.type), title = titleOf(e);
  const where = [L.nameOf(e.accountId), move && L.nameOf(e.toAccountId)].filter(Boolean).join(' → ');
  const sub = [!move && (c.sub && c.sub !== title ? `${c.name} · ${c.sub}` : c.name), where, e.payee && e.note, ...(e.tags ?? []).map(t => `#${t}`)].filter(Boolean).join('　');
  const recat = async () => { const category = await pickCategory(e.type, e.category); if (category && category !== e.category) changeEntries([{ ...e, category }], `已改为 ${category}`); };
  return html`<li class=${cx('lg-row', picked && 'on')}>
    ${onPick ? html`<${Check} checked=${picked} label=${html`<span class="lg-sr">选中 ${title}</span>`} onChange=${() => onPick(e.id)} />`
      : html`<button type="button" class="lg-ic" disabled=${move} title=${move ? undefined : '改分类'} aria-label=${`${title}：改分类`} onClick=${recat}><${Icon} name=${e.adjust ? 'scale' : move ? 'swap' : c.icon} size=${19} /></button>`}
    <button type="button" class="lg-main" onClick=${() => (onPick ? onPick(e.id) : onOpen(e))}><span><b>${title}</b><small>${sub}</small></span><span class="num">${amountText(e, L.base)}${move && e.toAmount > 0 && L.accounts.some(a => a.id === e.toAccountId && a.currency !== e.currency) && html`<small>${fmt.money(e.toAmount, L.accounts.find(a => a.id === e.toAccountId).currency)}</small>`}</span></button>
  </li>`;
}
