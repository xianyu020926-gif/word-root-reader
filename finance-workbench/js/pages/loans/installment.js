import { html, useMemo } from '../../vendor/preact.js';
import { Field, Note, Panel, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { ear, flatRateApr } from '../../lib/tvm.js';
import { fmt } from '../../core/format.js';
import { months, yuan } from './shared.js';

const TERMS = [3, 6, 12, 18, 24, 36];
/** 信用卡最低还款：每天按余额计息，每月 30 天 */
function minimum({ debt, daily, ratio, floor }) {
  let x = debt, interest = 0, n = 0;
  const path = [debt];
  while (x > 0.01 && n < 600) {
    const i = x * ((1 + daily) ** 30 - 1);
    const pay = Math.min(x + i, Math.max(floor, (x + i) * ratio));
    if (pay <= i) return { n: Infinity, interest: Infinity, path };
    interest += i; x = x + i - pay; n++;
    path.push(x);
  }
  return { n, interest, path };
}
export function Installment() {
  const [v, set] = useLocal('loans.flat', { principal: 12000, months: 12, fee: 0.006, upfront: 0, mode: 'fee', daily: 0.0002, total: 13000 });
  const [c, setC] = useLocal('loans.card', { debt: 20000, daily: 0.0005, ratio: 0.1, floor: 100 });
  const r = useMemo(() => {
    if (v.mode === 'daily') return { apr: v.daily * 365, ear: (1 + v.daily) ** 365 - 1, flat: v.daily * 365, totalFee: NaN, payment: NaN };
    return flatRateApr({ principal: v.principal, months: v.months, feeRate: v.mode === 'fee' ? v.fee : Math.max(0, v.total / v.principal - 1) / v.months, upfrontRate: v.upfront });
  }, [v]);
  const m = useMemo(() => minimum(c), [c]);
  const put = x => set({ ...v, ...x });
  return html`
    <${Panel} title="广告利率换算成真实年利率" sub="分期每月都在还本金，手续费却一直按最初金额收，所以真实利率接近名义的两倍">
      <div class="form">
        <${Field} label="对方怎么报价"><${Select} value=${v.mode} onChange=${mode => put({ mode })} options=${[{ value: 'fee', label: '每期手续费率' }, { value: 'total', label: '总共要还多少' }, { value: 'daily', label: '日利率（随借随还）' }]} /><//>
        ${v.mode === 'daily' ? html`<${Num} label="日利率" pct dp=${4} step=${0.0001} max=${0.05} hint="万分之二即 0.02%" value=${v.daily} onChange=${daily => put({ daily })} />` : html`
        <${Num} label="分期金额" min=${1} suffix="元" value=${v.principal} onChange=${principal => put({ principal })} /><${Num} label="期数" min=${1} max=${120} dp=${0} suffix="个月" value=${v.months} onChange=${n => put({ months: Math.round(n) })} />
        ${v.mode === 'fee' ? html`<${Num} label="每期手续费率" pct max=${0.2} step=${0.0005} value=${v.fee} onChange=${fee => put({ fee })} />` : html`<${Num} label="一共要还" min=${1} suffix="元" value=${v.total} onChange=${total => put({ total })} />`}
        <${Num} label="一次性费用率" pct max=${0.5} value=${v.upfront} onChange=${upfront => put({ upfront })} />`}
      </div>
      <${Stats} items=${[{ label: '真实年利率', value: fmt.pct(r.apr, 2), hint: `按复利 ${fmt.pct(r.ear, 2)}` }, { label: '名义年费率', value: fmt.pct(r.flat, 2), hint: '广告里常见的写法' }, ...(v.mode === 'daily' ? [] : [{ label: '每期还款', value: yuan(r.payment, 2) }, { label: '手续费合计', value: yuan(r.totalFee, 2) }])]} />
      ${r.apr > 0.24 && html`<${Note} tone="warn">真实年利率超过 24%，成本很高，签之前先看看有没有银行贷款可以替代。<//>`}
      ${v.mode === 'fee' && html`<${Table} rows=${TERMS} rowKey=${n => n} columns=${[{ key: 'n', label: '期数', render: n => `${n} 期` }, ...[0.003, 0.005, 0.006, 0.0075, 0.01].map(f => ({ key: String(f), label: `每期 ${fmt.pct(f, 2)}`, align: 'r', render: n => fmt.pct(flatRateApr({ months: n, feeRate: f }).apr, 1) }))]} />`}
    <//>
    <${Panel} title="信用卡只还最低额会怎样">
      <div class="form"><${Num} label="欠款" min=${1} suffix="元" value=${c.debt} onChange=${debt => setC({ ...c, debt })} /><${Num} label="日利率" pct dp=${3} max=${0.01} step=${0.0001} value=${c.daily} onChange=${daily => setC({ ...c, daily })} /><${Num} label="最低还款比例" pct min=${0.01} max=${1} value=${c.ratio} onChange=${ratio => setC({ ...c, ratio })} /><${Num} label="每次至少还" suffix="元" value=${c.floor} onChange=${floor => setC({ ...c, floor })} /></div>
      ${Number.isFinite(m.n) ? html`<${Stats} items=${[{ label: '多久还清', value: months(m.n) }, { label: '利息合计', value: yuan(m.interest), hint: `是欠款的 ${fmt.pct(m.interest / c.debt, 0)}` }, { label: '折合年利率', value: fmt.pct(ear(c.daily * 365, 365), 1), hint: '不再消费的前提下' }]} />
      <${LineChart} height=${220} x=${m.path.map((_, i) => i)} xType="num" xFmt=${x => `第 ${fmt.num(x, 0)} 月`} yFmt=${x => fmt.cmoney(x, 'CNY')} zero series=${[{ name: '剩余欠款', values: m.path, area: true }]} />` : html`<${Note} tone="warn">最低还款还不够付利息，欠款会越滚越多。<//>`}
    <//>`;
}
