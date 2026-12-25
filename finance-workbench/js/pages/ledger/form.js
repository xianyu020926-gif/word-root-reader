// 记一笔 / 改一笔。金额在最前，其余都有默认值，输完金额就能保存。
import { html, useMemo, useRef, useState } from '../../vendor/preact.js';
import { Button, DateInput, Field, Input, Seg, Select, cx, openModal, toast, useLocal } from '../../ui/kit.js';
import { store } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { addDays, fmt, today, uid } from '../../core/format.js';
import { evalAmount } from '../../lib/quickadd.js';
import { frequent } from './calc.js';
import { AccountChips, CategoryGrid, TYPE_NAME, addEntry, dayLabel, dropEntries, plain, saveEntry, useLedger } from './shared.js';

export const openEntry = (init = {}) => openModal(({ close }) => html`<${EntryForm} init=${init} close=${close} />`, { title: init.id ? '改这一笔' : '记一笔', width: 540 });

const OPS = [['+', '加'], ['-', '减'], ['×', '乘'], ['÷', '除']];
const FROM = { expense: '从哪里付', income: '收到哪里', transfer: '转出' };

function EntryForm({ init, close }) {
  const L = useLedger(), [last, setLast] = useLocal('ledger.account', ''), box = useRef(), edit = !!init.id, solo = !!init.adjust;
  const accounts = useMemo(() => [...L.pickable, ...L.accounts.filter(a => a.archived && [init.accountId, init.toAccountId].includes(a.id))], [L]);
  const [f, setF] = useState(() => ({
    type: 'expense', date: today(), payee: '', note: '', category: '', toAccountId: '', currency: '', ...init,
    accountId: init.accountId ?? L.usual(last), amount: init.amount ? String(init.amount) : '', toAmount: init.toAmount ? String(init.toAmount) : '',
    tags: (init.tags ?? []).join(' '), manual: !!init.category,
  }));
  const [tried, setTried] = useState(false), set = p => setF(s => ({ ...s, ...p }));
  const from = accounts.find(a => a.id === f.accountId), to = accounts.find(a => a.id === f.toAccountId), move = f.type === 'transfer';
  const ccy = f.currency || from?.currency || to?.currency || L.base, cross = !solo && move && to && to.currency !== ccy;
  const amount = evalAmount(f.amount), got = evalAmount(f.toAmount), hint = move || f.manual ? null : L.suggest(`${f.payee} ${f.note}`, f.type), category = f.manual ? f.category : hint?.category ?? '';
  const bad = {
    amount: !(f.type === 'expense' ? amount : amount > 0) && '先填金额，可以写算式，例如 35+12.5',
    from: !solo && !from && '选一个账户', to: !solo && move && (!to || to === from) && '选一个不同的转入账户',
  };
  const often = useMemo(() => (edit ? [] : frequent(L.entries, today())), [L.entries]);
  const seen = useMemo(() => {
    const names = new Set(), tags = new Set();
    for (const e of L.entries.slice(-600).reverse()) { if (e.payee) names.add(e.payee); e.tags?.forEach(t => tags.add(t)); }
    return { names: [...names].slice(0, 60), tags: [...tags].slice(0, 6) };
  }, [L.entries]);

  const save = again => {
    if (bad.amount || bad.from || bad.to) { setTried(true); if (bad.amount) box.current.focus(); return; }
    const e = {
      date: f.date, type: f.type, amount, currency: ccy, accountId: f.accountId, toAccountId: move ? f.toAccountId : '', toAmount: cross && got > 0 ? got : undefined,
      category: move ? '' : category || (f.type === 'income' ? '其他收入' : '其他'), payee: f.payee.trim(), note: f.note.trim(), tags: f.tags.split(/[\s,，、#]+/).filter(Boolean),
    };
    if (edit) {
      const before = store.get('entries', init.id);
      saveEntry({ ...before, ...e }, L.base);
      toast('已保存修改', { action: '撤销', onAction: () => store.put('entries', before) });
      return close();
    }
    const saved = addEntry({ id: uid('e-'), ...(init.recurringId ? { recurringId: init.recurringId } : {}), ...e }, L);
    if (!move) setLast(saved.accountId);
    if (!again) return close();
    set({ amount: '', toAmount: '', payee: '', note: '', category: '', manual: false, accountId: saved.accountId, toAccountId: saved.toAccountId });
    setTried(false);
    box.current.focus();
  };
  const key = op => {
    const el = box.current, a = el.selectionStart ?? f.amount.length, b = el.selectionEnd ?? a;
    set({ amount: f.amount.slice(0, a) + op + f.amount.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + 1, a + 1); });
  };
  // 手机上选好分类就收起键盘，露出下面的保存按钮
  const settle = () => { if (matchMedia('(pointer: coarse)').matches) document.activeElement?.blur(); };
  const useAccount = accountId => set({ accountId, currency: f.currency && f.currency !== from?.currency ? f.currency : '' });

  return html`<form class="lg-form" onSubmit=${e => { e.preventDefault(); save(false); }}>
    ${solo ? html`<p class="muted">${`「${(from ?? to)?.name ?? '已删除的账户'}」账面${to ? '增加' : '减少'}，不计入收支`}</p>`
      : html`<${Seg} label="类型" items=${Object.entries(TYPE_NAME).map(([id, label]) => ({ id, label }))} value=${f.type}
        onChange=${type => set({ type, category: '', manual: false, toAccountId: f.toAccountId || (type === 'transfer' ? accounts.find(a => a.id !== f.accountId)?.id ?? '' : '') })} />`}
    <div>
      <div class=${cx('lg-amt', tried && bad.amount && 'bad')}>
        <input ref=${box} autofocus inputmode="decimal" enterkeyhint="done" autocomplete="off" aria-label="金额" placeholder="0" value=${f.amount} onInput=${e => set({ amount: e.currentTarget.value })} />
        <${Select} label="币种" value=${ccy} onChange=${currency => set({ currency })} options=${fx.list.map(c => ({ value: c.code, label: c.code }))} />
      </div>
      <div class="lg-ops">${OPS.map(([k, name]) => html`<button key=${k} type="button" aria-label=${name} onPointerDown=${e => e.preventDefault()} onClick=${() => key(k)}>${k}</button>`)}</div>
      ${tried && bad.amount ? html`<p class="field-e" role="alert">${bad.amount}</p>` : /\d\s*[-+*/×÷xX(]/.test(f.amount) && Number.isFinite(amount) && html`<p class="lg-eq num">= ${plain(amount, ccy)}</p>`}
    </div>
    ${f.type === 'expense' && !solo && !f.amount && !f.payee && often.length > 0 && html`<div class="lg-chips" role="group" aria-label="常记">
      ${often.map(o => html`<button key=${o.name + o.category} type="button" onClick=${() => { set({ ...o, amount: String(o.amount), manual: true }); settle(); }}>${o.name} <span class="num muted">${plain(o.amount, o.currency)}</span></button>`)}</div>`}
    ${!move && html`<${Field} label="分类" hint=${hint && { rule: '按你的规则选的，可以改', history: '按你以前的记录选的，可以改', guess: '按名称猜的，可以改' }[hint.from]}>
      <${CategoryGrid} type=${f.type} value=${category} onChange=${c => { set({ category: c, manual: true }); settle(); }} /><//>`}
    ${!solo && html`<${Field} label=${FROM[f.type]} error=${tried && bad.from}><${AccountChips} accounts=${accounts} value=${f.accountId} onChange=${useAccount} /><//>`}
    ${!solo && move && html`<${Field} label="转入" error=${tried && bad.to}><${AccountChips} label="转入账户" accounts=${accounts} value=${f.toAccountId} onChange=${id => set({ toAccountId: id, toAmount: '' })} /><//>`}
    ${cross && html`<${Field} label=${`到账金额（${to.currency}）`} hint=${amount > 0 ? `合 1 ${ccy} = ${fmt.trim((got > 0 ? got : fx.convert(amount, ccy, to.currency)) / amount, 4)} ${to.currency}，不填就按这个汇率记` : ''}>
      <${Input} inputmode="decimal" value=${f.toAmount} placeholder=${amount > 0 ? plain(fx.convert(amount, ccy, to.currency), to.currency) : ''} onInput=${toAmount => set({ toAmount })} /><//>`}
    <${Field} label="日期"><div class="row">
      <div class="lg-chips" role="group" aria-label="日期">${[0, -1, -2].map(n => html`<button key=${n} type="button" aria-pressed=${f.date === addDays(today(), n)} onClick=${() => set({ date: addDays(today(), n) })}>${['今天', '昨天', '前天'][-n]}</button>`)}</div>
      <${DateInput} label="其他日期" value=${f.date} onChange=${date => date && set({ date })} />${f.date < addDays(today(), -2) && html`<span class="muted small">${dayLabel(f.date)}</span>`}
    </div><//>
    <div class="lg-two">
      ${!solo && html`<${Field} label=${{ expense: '商家或对方', income: '谁付的', transfer: '对方' }[f.type]}><${Input} value=${f.payee} onInput=${payee => set({ payee })} list="lg-names" autocomplete="off" /><datalist id="lg-names">${seen.names.map(n => html`<option key=${n} value=${n} />`)}</datalist><//>`}
      <${Field} label="备注"><${Input} value=${f.note} onInput=${note => set({ note })} /><//>
    </div>
    ${!solo && html`<${Field} label="标签"><${Input} value=${f.tags} placeholder="用空格隔开，例如 家里 出差" onInput=${tags => set({ tags })} />
      ${seen.tags.length > 0 && html`<div class="lg-chips" role="group" aria-label="用过的标签">${seen.tags.map(t => { const on = f.tags.split(/\s+/).includes(t); return html`<button key=${t} type="button" aria-pressed=${on} onClick=${() => set({ tags: on ? f.tags.split(/\s+/).filter(x => x !== t).join(' ') : `${f.tags} ${t}`.trim() })}>${t}</button>`; })}</div>`}<//>`}
    <div class="dlg-f lg-foot">
      ${edit && html`<${Button} kind="danger" onClick=${() => { dropEntries([init.id]); close(); }}>删除<//>`}
      ${edit && !solo && html`<${Button} onClick=${() => { close(); openEntry({ ...init, id: '', date: today() }); }}>照着再记一笔<//>`}
      ${!edit && html`<${Button} onClick=${() => save(true)}>保存并再记<//>`}
      <${Button} kind="primary" type="submit">保存<//>
    </div>
  </form>`;
}
