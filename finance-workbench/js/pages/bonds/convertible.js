import { html, useMemo } from '../../vendor/preact.js';
import { Disclosure, Field, Input, NumInput, Panel, Stats, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { bs } from '../../lib/options.js';
import { xirr } from '../../lib/tvm.js';
import { addDays, fmt, today } from '../../core/format.js';

const INIT = { price: 118, stock: 10.6, conv: 11.2, years: 4.2, coupons: '0.6 1.0 1.5 1.8 2.0', redeem: 108, credit: 0.035, vol: 0.35, r: 0.018, call: 1.3, put: 0.7 };
/** 转债指标。coupons 从最近一次付息起逐年票息，最后一年含在到期赎回价里 */
function calc(c) {
  const rates = c.coupons.split(/[\s,，、]+/).map(Number).filter(Number.isFinite);
  const n = Math.max(1, Math.ceil(c.years));
  const list = rates.slice(-n);
  while (list.length < n) list.unshift(list[0] ?? 0);
  const flows = list.map((x, i) => ({ t: c.years - (n - 1 - i), amount: i === n - 1 ? c.redeem : x })).filter(f => f.t > 0);
  const floor = flows.reduce((s, f) => s + f.amount / (1 + c.credit) ** f.t, 0);
  const parity = 100 / c.conv * c.stock;
  const ytm = xirr([{ date: today(), amount: -c.price }, ...flows.map(f => ({ date: addDays(today(), Math.round(f.t * 365)), amount: f.amount }))]);
  const warrant = S => bs({ type: 'call', S, K: c.conv, T: c.years, r: c.r, q: 0, v: c.vol }).price * 100 / c.conv;
  return { flows, floor, parity, ytm, premium: c.price / parity - 1, bondPremium: c.price / floor - 1, warrant, theory: S => floor + warrant(S) };
}
export function Convertible() {
  const [c, set] = useLocal('bonds.cb', INIT);
  const put = x => set({ ...c, ...x });
  const r = useMemo(() => calc(c), [c]);
  const x = Array.from({ length: 61 }, (_, i) => c.conv * (0.4 + i * 1.4 / 60));
  const pos = (label, key, extra = {}) => html`<${Field} label=${label} hint=${extra.hint}><${NumInput} ...${extra} value=${c[key]} min=${extra.min ?? 1e-6} onChange=${v => (Number.isFinite(v) && v >= (extra.min ?? 1e-6)) && put({ [key]: v })} /><//>`;
  return html`
    <div class="form">
      ${pos('转债价格', 'price')} ${pos('正股价格', 'stock')} ${pos('转股价', 'conv')} ${pos('剩余年限', 'years', { suffix: '年', max: 10 })}
      <${Field} label="剩余各年票息" hint="单位元，空格分开"><${Input} value=${c.coupons} onInput=${coupons => put({ coupons })} inputmode="decimal" /><//>
      ${pos('到期赎回价', 'redeem', { hint: '含最后一年利息' })} ${pos('同等信用债收益率', 'credit', { pct: true, max: 1 })} ${pos('正股波动率', 'vol', { pct: true, max: 3 })} ${pos('强赎触发比例', 'call', { pct: true })} ${pos('回售触发比例', 'put', { pct: true })}
    </div>
    <${Stats} items=${[
      { label: '转股价值', value: fmt.num(r.parity, 2), hint: `转股溢价率 ${fmt.spct(r.premium, 1)}` }, { label: '纯债价值', value: fmt.num(r.floor, 2), hint: `纯债溢价率 ${fmt.spct(r.bondPremium, 1)}` },
      { label: '到期收益率', value: fmt.pct(r.ytm, 2), hint: '税前，不转股持有到期' }, { label: '理论价值', value: fmt.num(r.theory(c.stock), 2), hint: `现价${c.price > r.theory(c.stock) ? '高' : '低'} ${fmt.pct(Math.abs(c.price / r.theory(c.stock) - 1), 1)}` },
    ]} />
    <div class="grid g21">
      <${Panel} title="随正股变化" sub="理论价值 = 纯债价值 + 转股权，未计强赎对上方空间的限制">
        <${LineChart} height=${290} x=${x} xType="num" xFmt=${v => fmt.num(v, 2)} yFmt=${v => fmt.num(v, 0)} refs=${[{ x: c.stock, label: '正股现价' }, { x: c.conv * c.call, label: '强赎线' }, { x: c.conv * c.put, label: '回售线' }]} series=${[{ name: '理论价值', values: x.map(r.theory) }, { name: '转股价值', values: x.map(s => 100 / c.conv * s), color: 'var(--c2)' }, { name: '纯债价值', values: x.map(() => r.floor), color: 'var(--c-rest)', dash: true }]} />
      <//>
      <${Panel} title="触发价与现金流">
        <${Table} rows=${[['强赎触发价', fmt.num(c.conv * c.call, 2), c.stock / (c.conv * c.call) - 1], ['回售触发价', fmt.num(c.conv * c.put, 2), c.stock / (c.conv * c.put) - 1], ['溢价归零的正股价', fmt.num(c.price * c.conv / 100, 2), c.stock / (c.price * c.conv / 100) - 1]]} rowKey=${q => q[0]} columns=${[{ key: 'a', label: '项目', render: q => q[0] }, { key: 'b', label: '正股价', align: 'r', render: q => q[1] }, { key: 'c', label: '正股离它', align: 'r', render: q => fmt.spct(q[2], 1) }]} />
        <${Table} rows=${r.flows} rowKey=${f => f.t} columns=${[{ key: 't', label: '时间', render: f => `${fmt.num(f.t, 1)} 年后` }, { key: 'amount', label: '每张现金流', align: 'r', render: f => fmt.num(f.amount, 2) }]} />
      <//>
    </div>
    <${Disclosure} title="计算口径"><p class="small muted">每张面值 100 元。转股权用布莱克-斯科尔斯公式按认购期权估值，忽略强赎、回售和下修条款，所以对高价转债会偏高。是否强赎、下修以发行人公告为准。</p><//>`;
}
