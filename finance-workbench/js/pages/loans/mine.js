import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, DateInput, DemoNote, Empty, Field, Input, Menu, Panel, Progress, Seg, Select, Stats, Table, openModal, toast } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { loan } from '../../lib/tvm.js';
import { store, useCollection } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { fmt, today } from '../../core/format.js';
import { METHODS, Schedule, YearBars, exportRows, months } from './shared.js';

/** 贷款到今天为止的状态 */
export function loanState(l, date = today()) {
  const r = loan(l);
  const past = r.rows.filter(x => x.date <= date);
  const next = r.rows[past.length] ?? null;
  return { r, paid: past.length, balance: past.length ? past[past.length - 1].balance : l.principal, next, interestPaid: past.reduce((s, x) => s + x.interest, 0), end: r.rows[r.rows.length - 1]?.date };
}
export function MyLoans() {
  const loans = useCollection('loans');
  const [open, setOpen] = useState(null);
  const base = store.getDoc('prefs').currency ?? 'CNY';
  const rows = useMemo(() => loans.map(l => ({ ...l, s: loanState(l) })), [loans]);
  if (!rows.length) return html`<${Empty} icon="house" title="还没有记录贷款" desc="记下后可以看到剩余本金、下次还款日，日历里也会提醒。" action=${html`<${Button} kind="primary" onClick=${() => editLoan()}>添加贷款<//>`} />`;
  const sum = f => rows.reduce((t, l) => t + fx.convert(f(l), l.currency, base), 0);
  const cur = rows.find(l => l.id === open);
  const soon = rows.filter(l => l.s.next).sort((a, b) => (a.s.next.date < b.s.next.date ? -1 : 1))[0];
  return html`
    <${DemoNote} names=${['loans']} />
    <${Stats} items=${[{ label: '剩余本金', value: fmt.cmoney(sum(l => l.s.balance), base) }, { label: '每月要还', value: fmt.money(sum(l => l.s.next?.payment ?? 0), base, 0) }, { label: '还要付的利息', value: fmt.cmoney(sum(l => l.s.r.totalInterest - l.s.interestPaid), base) }, { label: '下次还款', value: soon ? fmt.date(soon.s.next.date) : '都还清了', hint: soon?.name }]} />
    <${Panel} title="我的贷款" actions=${html`<${Button} size="sm" kind="primary" icon="plus" onClick=${() => editLoan()}>添加贷款<//>`}>
      <${Table} stack rows=${rows} onRow=${l => setOpen(open === l.id ? null : l.id)} columns=${[
        { key: 'name', label: '名称', render: l => html`<strong>${l.name}</strong><br /><small class="muted">${fmt.pct(l.rate, 2)}，${METHODS.find(m => m.id === l.method)?.label ?? ''}</small>` },
        { key: 'p', label: '进度', width: 160, render: l => html`<span class="ln-prog"><${Progress} value=${l.s.paid} max=${l.s.r.months} label=${l.name} /><small class="muted nowrap">第 ${l.s.paid} / ${l.s.r.months} 期</small></span>` },
        { key: 'balance', label: '剩余本金', align: 'r', render: l => fmt.money(l.s.balance, l.currency, 0) }, { key: 'next', label: '下次还款', align: 'r', render: l => (l.s.next ? html`${fmt.money(l.s.next.payment, l.currency)}<br /><small class="muted">${fmt.date(l.s.next.date)}</small>` : '已还清') },
        { key: 'end', label: '还清', align: 'r', hideSm: true, render: l => fmt.month(l.s.end?.slice(0, 7)) },
        { key: 'm', label: '', align: 'r', render: l => html`<${Menu} label="贷款操作" items=${[{ label: '编辑', icon: 'edit', onClick: () => editLoan(l) }, { label: '记一次提前还款', icon: 'plus', onClick: () => editLoan(l, true) }, { label: '导出还款计划', icon: 'download', onClick: () => exportRows(l.name, l.s.r.rows) }, { label: '删除', icon: 'trash', danger: true, onClick: () => toast('已删除贷款', { action: '撤销', onAction: store.remove('loans', l.id) }) }]} />` },
      ]} />
      <p class="small muted">点一行看完整还款计划。</p>
    <//>
    ${cur && html`<${Panel} title=${`${cur.name}的还款计划`} sub=${`共 ${months(cur.s.r.months)}，利息合计 ${fmt.money(cur.s.r.totalInterest, cur.currency)}`}><${YearBars} rows=${cur.s.r.rows} height=${220} /><${Schedule} rows=${cur.s.r.rows.slice(Math.max(0, cur.s.paid - 1))} /><//>`}`;
}
function editLoan(preset = {}, addPrepay) {
  function Form({ close }) {
    const [v, set] = useState(() => ({ name: '', principal: 100000, rate: 0.036, months: 36, method: 'annuity', startDate: today(), currency: store.getDoc('prefs').currency ?? 'CNY', ...preset, prepay: [...(preset.prepay ?? []), ...(addPrepay ? [{ month: Math.max(1, loanState(preset).paid), amount: 10000, mode: 'shorten' }] : [])] }));
    const put = x => set(s => ({ ...s, ...x }));
    const save = e => {
      e.preventDefault();
      if (!v.name.trim()) return toast('给贷款起个名字', { tone: 'warn' });
      const { s: _s, demo: _d, ...rest } = v;
      store.put('loans', { ...rest, name: v.name.trim(), prepay: v.prepay.filter(p => p.amount > 0) });
      toast('贷款已保存');
      close();
    };
    return html`<form class="stack" onSubmit=${save}>
      <${Field} label="名称"><${Input} value=${v.name} onInput=${name => put({ name })} placeholder="例如：房贷" maxlength="30" /><//>
      <div class="form"><${Num} label="贷款金额" min=${1} value=${v.principal} onChange=${principal => put({ principal })} /><${Field} label="币种"><${Select} value=${v.currency} onChange=${currency => put({ currency })} options=${fx.list.map(c => c.code)} /><//><${Num} label="年利率" pct max=${1} value=${v.rate} onChange=${rate => put({ rate })} /><${Num} label="总期数" min=${1} max=${600} dp=${0} suffix="个月" value=${v.months} onChange=${n => put({ months: Math.round(n) })} />
        <${Field} label="还款方式"><${Seg} value=${v.method} onChange=${method => put({ method })} items=${METHODS} /><//><${Field} label="放款日" hint="每月同一天还款"><${DateInput} value=${v.startDate} onChange=${startDate => put({ startDate })} /><//></div>
      ${v.prepay.length > 0 && html`<strong>提前还款</strong>`}
      ${v.prepay.map((p, i) => html`<div class="form" key=${i}><${Num} label="第几期后" min=${1} max=${v.months} dp=${0} value=${p.month} onChange=${month => put({ prepay: v.prepay.map((q, k) => (k === i ? { ...q, month: Math.round(month) } : q)) })} /><${Num} label="金额" hint="填 0 即取消" value=${p.amount} onChange=${amount => put({ prepay: v.prepay.map((q, k) => (k === i ? { ...q, amount } : q)) })} /><${Field} label="方式"><${Select} value=${p.mode} onChange=${mode => put({ prepay: v.prepay.map((q, k) => (k === i ? { ...q, mode } : q)) })} options=${[{ value: 'shorten', label: '缩短年限' }, { value: 'reduce', label: '减少月供' }]} /><//></div>`)}
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存贷款<//></div>
    </form>`;
  }
  openModal(Form, { title: preset.id ? '编辑贷款' : '添加贷款', width: 560 });
}
