import { html } from '../../vendor/preact.js';
import { DateInput, Field, Seg, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { GroupedBars } from '../../charts/basic.js';
import { stringify } from '../../lib/csv.js';
import { platform } from '../../core/platform.js';
import { fmt, today } from '../../core/format.js';

export const METHODS = [{ id: 'annuity', label: '等额本息' }, { id: 'principal', label: '等额本金' }];
export const useLoan = () => useLocal('loans.base', { kind: 'commercial', amount: 1000000, rate: 0.031, fund: 0, fundRate: 0.026, years: 30, method: 'annuity', start: today(), income: 20000 });
export const wan = x => fmt.cmoney(x, 'CNY');
export const yuan = (x, dp = 0) => fmt.money(x, 'CNY', dp);
export const months = n => (n >= 12 ? `${Math.floor(n / 12)} 年${n % 12 ? ` ${n % 12} 个月` : ''}` : `${n} 个月`);

export function LoanForm({ v, set, simple }) {
  const put = x => set({ ...v, ...x });
  return html`<div class="form">
    ${!simple && html`<${Field} label="贷款类型"><${Seg} value=${v.kind} onChange=${kind => put({ kind, fund: kind === 'mixed' && !v.fund ? 500000 : v.fund })} items=${[{ id: 'commercial', label: '单笔' }, { id: 'mixed', label: '组合贷' }]} /><//>`}
    <${Num} label=${v.kind === 'mixed' && !simple ? '商业贷款' : '贷款金额'} min=${1} suffix="元" value=${v.amount} onChange=${amount => put({ amount })} />
    <${Num} label=${v.kind === 'mixed' && !simple ? '商贷年利率' : '年利率'} pct max=${0.5} step=${0.0005} value=${v.rate} onChange=${rate => put({ rate })} />
    ${v.kind === 'mixed' && !simple && html`<${Num} label="公积金贷款" min=${1} suffix="元" value=${v.fund} onChange=${fund => put({ fund })} /><${Num} label="公积金年利率" pct max=${0.5} step=${0.0005} value=${v.fundRate} onChange=${fundRate => put({ fundRate })} />`}
    <${Num} label="贷款年限" min=${1} max=${50} dp=${0} suffix="年" value=${v.years} onChange=${years => put({ years: Math.round(years) })} />
    <${Field} label="还款方式"><${Seg} value=${v.method} onChange=${method => put({ method })} items=${METHODS} /><//>
    <${Field} label="放款日"><${DateInput} value=${v.start} onChange=${start => put({ start })} /><//>
  </div>`;
}
export function byYear(rows) {
  const out = new Map();
  for (const r of rows) {
    const y = r.date ? r.date.slice(0, 4) : `第 ${Math.ceil(r.n / 12)} 年`;
    const x = out.get(y) ?? { principal: 0, interest: 0, prepay: 0 };
    x.principal += r.principal; x.interest += r.interest; x.prepay += r.prepay ?? 0;
    out.set(y, x);
  }
  return [...out].map(([y, x]) => ({ y, ...x }));
}
export function YearBars({ rows, height = 260 }) {
  const ys = byYear(rows);
  const pre = ys.some(y => y.prepay > 0);
  return html`<${GroupedBars} stacked height=${height} fmt=${wan} labels=${ys.map(y => y.y)} series=${[{ name: '本金', values: ys.map(y => y.principal) }, { name: '利息', values: ys.map(y => y.interest), color: 'var(--c2)' }, ...(pre ? [{ name: '提前还款', values: ys.map(y => y.prepay), color: 'var(--c3)' }] : [])]} />`;
}
export function Schedule({ rows }) {
  return html`<${Table} rows=${rows} rowKey=${r => r.n} max=${24} columns=${[
    { key: 'n', label: '期数' }, { key: 'date', label: '还款日', render: r => (r.date ? fmt.date(r.date) : '—') }, { key: 'payment', label: '月供', align: 'r', render: r => fmt.num(r.payment) },
    { key: 'principal', label: '本金', align: 'r', render: r => fmt.num(r.principal) }, { key: 'interest', label: '利息', align: 'r', render: r => fmt.num(r.interest) },
    { key: 'prepay', label: '提前还', align: 'r', hideSm: true, render: r => (r.prepay ? fmt.num(r.prepay) : '—') }, { key: 'balance', label: '剩余本金', align: 'r', render: r => fmt.num(r.balance) },
  ]} />`;
}
export const exportRows = (name, rows) => platform.saveFile(`${name}-${today()}.csv`, stringify(rows, [{ key: 'n', label: '期数' }, { key: 'date', label: '还款日' }, { key: 'payment', label: '月供' }, { key: 'principal', label: '本金' }, { key: 'interest', label: '利息' }, { key: 'prepay', label: '提前还款' }, { key: 'balance', label: '剩余本金' }], { bom: true }), 'text/csv');
