// 期权链：由平值波动率加上偏斜、曲度生成，点价格可加入策略。
import { html, useMemo } from '../../vendor/preact.js';
import { Field, NumInput, Panel, Seg, Table, toast, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { chain, smileVol } from '../../lib/options.js';
import { fmt } from '../../core/format.js';

export function Chain({ b, onAdd }) {
  const [s, setS] = useLocal('options.smile', { skew: -0.1, curv: 0.1 });
  const [side, setSide] = useLocal('options.side', 1);
  const [plan, setPlan] = useLocal('options.plan', null);
  const opt = { atm: b.v, skew: s.skew, curv: s.curv };
  const T = Math.max(b.T, 1 / 365);
  const rows = useMemo(() => chain({ S: b.S, T, r: b.r, q: b.q, ...opt, strikes: 15 }), [b.S, T, b.r, b.q, b.v, s]);
  const add = (type, r) => {
    const leg = { type, side, qty: 1, K: r.K, T, premium: +r[type].price.toPrecision(6), v: +r.iv.toFixed(4) };
    const same = plan?.symbol === b.symbol && plan.custom;
    setPlan({ symbol: b.symbol, key: 'custom', custom: true, mult: plan?.mult ?? 100, legs: [...(same ? plan.legs : []), leg] });
    toast(`已加入：${side > 0 ? '买入' : '卖出'} ${fmt.num(r.K, 2)} ${type === 'call' ? '认购' : '认沽'}`, { action: '看损益', onAction: onAdd });
  };
  const num = x => fmt.num(x, b.S < 20 ? 4 : 2);
  const cell = (type, f) => r => html`<button type="button" class="link tnum" title=${`${side > 0 ? '买入' : '卖出'}这一档`} onClick=${() => add(type, r)}>${f(r)}</button>`;
  const ks = Array.from({ length: 41 }, (_, i) => b.S * (0.75 + i * 0.5 / 40));
  return html`
    <${Panel} title="期权链" sub=${`${b.days} 天到期，点价格加入策略`} actions=${html`<${Seg} label="点击时" value=${side} onChange=${setSide} items=${[{ id: 1, label: '买入' }, { id: -1, label: '卖出' }]} />`}>
      <${Table} class="op-chain" rows=${rows} rowKey=${r => r.K} columns=${[
        { key: 'cd', label: 'Delta', align: 'r', hideSm: true, render: r => fmt.num(r.call.delta, 2) }, { key: 'ct', label: 'Theta', align: 'r', hideSm: true, render: r => fmt.num(r.call.theta, 3) },
        { key: 'cp', label: '认购价', align: 'r', render: cell('call', r => num(r.call.price)) },
        { key: 'K', label: '行权价', align: 'r', render: r => html`<strong class=${r.atm ? 'op-atm' : ''}>${b.price(r.K)}</strong>` },
        { key: 'iv', label: '波动率', align: 'r', render: r => fmt.pct(r.iv, 1) },
        { key: 'pp', label: '认沽价', align: 'r', render: cell('put', r => num(r.put.price)) },
        { key: 'pd', label: 'Delta', align: 'r', hideSm: true, render: r => fmt.num(r.put.delta, 2) }, { key: 'pt', label: 'Theta', align: 'r', hideSm: true, render: r => fmt.num(r.put.theta, 3) },
      ]} />
    <//>
    <${Panel} title="波动率微笑" sub="调整偏斜和曲度，上面的价格会一起变">
      <div class="form"><${Field} label="偏斜" hint="负数表示低行权价更贵"><${NumInput} value=${s.skew} min=${-1} max=${1} step=${0.01} onChange=${x => Number.isFinite(x) && setS({ ...s, skew: x })} /><//><${Field} label="曲度" hint="两端翘起的程度"><${NumInput} value=${s.curv} min=${-0.5} max=${2} step=${0.01} onChange=${x => Number.isFinite(x) && setS({ ...s, curv: x })} /><//></div>
      <${LineChart} height=${240} x=${ks} xType="num" xFmt=${b.price} yFmt=${x => fmt.pct(x, 1)} refs=${[{ x: b.S, label: '现价' }]} series=${[30, 90, 180].map(d => ({ name: `${d} 天`, values: ks.map(K => smileVol(K, b.S, d / 365, opt)) }))} />
    <//>`;
}
