import { html, useMemo } from '../../vendor/preact.js';
import { Button, Panel, Stats, promptBox, toast } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { loan, mixedLoan } from '../../lib/tvm.js';
import { store } from '../../core/store.js';
import { fmt } from '../../core/format.js';
import { LoanForm, Schedule, YearBars, exportRows, useLoan, wan, yuan } from './shared.js';

export function Trial({ goto }) {
  const [v, set] = useLoan();
  const { r, other } = useMemo(() => {
    const make = method => {
      const part = (principal, rate) => ({ principal, rate, months: v.years * 12, method });
      return v.kind === 'mixed' ? mixedLoan({ commercial: part(v.amount, v.rate), fund: part(v.fund, v.fundRate), startDate: v.start }) : loan({ ...part(v.amount, v.rate), startDate: v.start });
    };
    return { r: make(v.method), other: make(v.method === 'annuity' ? 'principal' : 'annuity') };
  }, [v]);
  const total = v.amount + (v.kind === 'mixed' ? v.fund : 0);
  const load = r.firstPayment / v.income;
  const save = async () => {
    const name = await promptBox({ title: '保存到我的贷款', label: '名称', value: '房贷' });
    if (!name) return;
    const base = { method: v.method, months: v.years * 12, startDate: v.start, currency: 'CNY', prepay: [] };
    store.putMany('loans', v.kind === 'mixed' ? [{ ...base, name: `${name}（商贷）`, principal: v.amount, rate: v.rate }, { ...base, name: `${name}（公积金）`, principal: v.fund, rate: v.fundRate }] : [{ ...base, name, principal: v.amount, rate: v.rate }]);
    toast('已保存', { action: '去看看', onAction: () => goto('mine') });
  };
  return html`
    <${LoanForm} v=${v} set=${set} />
    <${Stats} items=${[
      { label: v.method === 'annuity' ? '每月月供' : '首月月供', value: yuan(r.firstPayment, 2), hint: v.method === 'annuity' ? '每月相同' : `之后每月约减 ${yuan(r.rows[0].payment - (r.rows[1]?.payment ?? 0), 2)}` },
      { label: '利息合计', value: wan(r.totalInterest), hint: `是本金的 ${fmt.pct(r.totalInterest / total, 0)}` }, { label: '还款总额', value: wan(r.totalPaid) },
      { label: `换成${v.method === 'annuity' ? '等额本金' : '等额本息'}`, value: `${other.totalInterest < r.totalInterest ? '少' : '多'}付 ${wan(Math.abs(other.totalInterest - r.totalInterest))}`, hint: `首月 ${yuan(other.firstPayment)}` },
    ]} />
    <div class="grid g2">
      <${Panel} title="每年还款构成"><${YearBars} rows=${r.rows} /><//>
      <${Panel} title="剩余本金"><${LineChart} height=${260} x=${r.rows.map(x => Date.parse(`${x.date}T00:00:00Z`))} xType="date" yFmt=${wan} zero series=${[{ name: v.method === 'annuity' ? '等额本息' : '等额本金', values: r.rows.map(x => x.balance) }, { name: v.method === 'annuity' ? '等额本金' : '等额本息', values: other.rows.map(x => x.balance), dash: true, color: 'var(--c-rest)' }]} /><//>
    </div>
    <${Panel} title="负担得起吗">
      <div class="form"><${Num} label="家庭税后月收入" min=${1} suffix="元" value=${v.income} onChange=${income => set({ ...v, income })} /></div>
      <p>首月月供占收入 <strong class=${load > 0.5 ? 'warn-t' : ''}>${fmt.pct(load, 0)}</strong>。${load > 0.5 ? '超过一半，银行通常不会批，生活也会很紧。' : load > 0.35 ? '偏高，建议留足应急金。' : '在常见的稳妥范围内。'}利率每上升 0.5 个百分点，月供约多 ${yuan(loan({ principal: total, rate: v.rate + 0.005, months: v.years * 12, method: v.method }).firstPayment - loan({ principal: total, rate: v.rate, months: v.years * 12, method: v.method }).firstPayment)}。</p>
    <//>
    <${Panel} title="还款计划" actions=${html`<${Button} size="sm" icon="check" onClick=${save}>保存到我的贷款<//><${Button} size="sm" icon="download" onClick=${() => exportRows('还款计划', r.rows)}>导出表格<//>`}><${Schedule} rows=${r.rows} /><//>
    <p class="small muted">金额逐期四舍五入到分，和银行系统可能差几分钱。默认利率只是示例，请按合同填写。</p>`;
}
