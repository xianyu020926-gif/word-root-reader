import { html, useMemo } from '../../vendor/preact.js';
import { Field, Panel, Seg, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { compareLoans } from '../../lib/tvm.js';
import { fmt } from '../../core/format.js';
import { METHODS, months, wan, yuan } from './shared.js';

const Side = ({ name, v, set }) => html`<${Panel} title=${name}><div class="form">
  <${Num} label="贷款金额" min=${1} suffix="元" value=${v.principal} onChange=${principal => set({ ...v, principal })} /><${Num} label="年利率" pct max=${0.5} step=${0.0005} value=${v.rate} onChange=${rate => set({ ...v, rate })} />
  <${Num} label="年限" min=${1} max=${50} suffix="年" value=${v.years} onChange=${years => set({ ...v, years })} /><${Num} label="一次性费用" hint="评估、担保等" suffix="元" value=${v.cost} onChange=${cost => set({ ...v, cost })} /><${Field} label="还款方式"><${Seg} value=${v.method} onChange=${method => set({ ...v, method })} items=${METHODS} /><//>
</div><//>`;
export function Compare() {
  const [a, setA] = useLocal('loans.a', { principal: 1000000, rate: 0.031, years: 30, method: 'annuity', cost: 0 });
  const [b, setB] = useLocal('loans.b', { principal: 1000000, rate: 0.031, years: 20, method: 'annuity', cost: 0 });
  const r = useMemo(() => compareLoans({ ...a, months: Math.round(a.years * 12) }, { ...b, months: Math.round(b.years * 12) }), [a, b]);
  const paid = l => { let s = 0; return l.rows.map(x => (s += x.payment)); };
  const n = Math.max(r.a.rows.length, r.b.rows.length);
  const pa = paid(r.a), pb = paid(r.b);
  const line = (p, c) => Array.from({ length: n }, (_, i) => (p[i] ?? p[p.length - 1]) + c);
  const rows = [['首月月供', yuan(r.a.firstPayment, 2), yuan(r.b.firstPayment, 2), fmt.smoney(r.a.firstPayment - r.b.firstPayment, 'CNY')], ['利息合计', wan(r.a.totalInterest), wan(r.b.totalInterest), fmt.smoney(r.interestDiff, 'CNY', 0)], ['还款总额加费用', wan(r.a.totalPaid + a.cost), wan(r.b.totalPaid + b.cost), fmt.smoney(r.paidDiff + a.cost - b.cost, 'CNY', 0)], ['还清用时', months(r.a.months), months(r.b.months), `${fmt.signed(r.monthsDiff, 0)} 个月`]];
  const cost = r.paidDiff + a.cost - b.cost;
  return html`
    <div class="grid g2"><${Side} name="方案一" v=${a} set=${setA} /><${Side} name="方案二" v=${b} set=${setB} /></div>
    <${Panel} title="差别" sub=${cost === 0 ? '两个方案总成本相同' : `${cost > 0 ? '方案二' : '方案一'}总共少付 ${wan(Math.abs(cost))}${r.a.firstPayment !== r.b.firstPayment ? `，但${(cost > 0) === (r.b.firstPayment > r.a.firstPayment) ? '每月压力更大' : '每月也更轻松'}` : ''}`}>
      <${Table} rows=${rows} rowKey=${x => x[0]} columns=${[{ key: 'a', label: '项目', render: x => x[0] }, { key: 'b', label: '方案一', align: 'r', render: x => x[1] }, { key: 'c', label: '方案二', align: 'r', render: x => x[2] }, { key: 'd', label: '一减二', align: 'r', render: x => x[3] }]} />
      <${LineChart} height=${260} x=${Array.from({ length: n }, (_, i) => (i + 1) / 12)} xType="num" xFmt=${x => `第 ${fmt.num(x, 0)} 年`} yFmt=${wan} zero series=${[{ name: '方案一累计付出', values: line(pa, a.cost) }, { name: '方案二累计付出', values: line(pb, b.cost), color: 'var(--c2)' }]} />
    <//>`;
}
