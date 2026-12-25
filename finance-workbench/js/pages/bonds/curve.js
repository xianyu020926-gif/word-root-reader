import { html, useMemo } from '../../vendor/preact.js';
import { Button, Field, KV, NumInput, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { bootstrap, fitNS, forward, nelsonSiegel } from '../../lib/bonds.js';
import { fmt } from '../../core/format.js';
import { simCurve, tenorName } from './shared.js';

export function Curve() {
  const [ccy, setCcy] = useLocal('bonds.ccy', 'CNY');
  const [mine, setMine] = useLocal('bonds.points', {});
  const base = useMemo(() => simCurve(ccy), [ccy]);
  const pts = mine[ccy] ?? base;
  const edited = !!mine[ccy];
  const r = useMemo(() => {
    const zero = bootstrap(pts, { freq: ccy === 'USD' ? 2 : 1 });
    const ns = fitNS(pts);
    const x = Array.from({ length: 60 }, (_, i) => 0.25 + i * (29.75 / 59));
    return { zero, ns, x, ns1: x.map(t => nelsonSiegel(ns, t)), fwd: x.map(t => (t <= 29 ? forward(zero, t, t + 1, { method: 'cubic' }) : NaN)) };
  }, [pts, ccy]);
  const at = t => pts.find(p => p.t === t)?.rate ?? NaN;
  const bp = x => `${fmt.signed(x * 1e4, 0)} 个基点`;
  const spread = at(10) - at(2);
  return html`
    <div class="spread"><${Seg} label="曲线" value=${ccy} onChange=${setCcy} items=${[{ id: 'CNY', label: '中国国债（模拟）' }, { id: 'USD', label: '美国国债（模拟）' }]} />
      <div class="row">${edited && html`<${Button} size="sm" onClick=${() => setMine({ ...mine, [ccy]: undefined })}>恢复模拟曲线<//>`}</div></div>
    <${Stats} items=${[
      { label: '10 年', value: fmt.pct(at(10), 2) }, { label: '10 年减 2 年', value: bp(spread), hint: spread < 0 ? '倒挂：短端高于长端' : '正常：长端高于短端' },
      { label: '30 年减 10 年', value: bp(at(30) - at(10)) }, { label: '10 年后的 1 年期远期', value: fmt.pct(forward(r.zero, 10, 11, { method: 'cubic' }), 2), hint: '由曲线隐含，不是预测' },
    ]} />
    <${Panel} title="曲线" sub="圆滑线是 Nelson–Siegel 拟合；远期是未来每一年的隐含利率">
      <${LineChart} height=${300} x=${r.x} xType="num" xFmt=${t => `${fmt.num(t, t < 2 ? 1 : 0)} 年`} yFmt=${v => fmt.pct(v, 2)} series=${[{ name: '到期收益率（拟合）', values: r.ns1 }, { name: '一年远期利率', values: r.fwd, color: 'var(--c2)', dash: true }]} marks=${pts.map(p => ({ x: p.t, y: p.rate, tone: 'teal' }))} />
    <//>
    <div class="grid g2">
      <${Panel} title="各期限收益率" sub="可以改成你看到的真实报价">
        <div class="bd-pts">${pts.map((p, i) => html`<${Field} key=${p.t} label=${tenorName(p.t)}><${NumInput} pct value=${p.rate} min=${-0.05} max=${0.5} step=${0.0001} onChange=${v => Number.isFinite(v) && setMine({ ...mine, [ccy]: pts.map((q, k) => (k === i ? { ...q, rate: v } : q)) })} /><//>`)}</div>
      <//>
      <${Panel} title="零息利率与远期">
        <${Table} rows=${r.zero} rowKey=${z => z.t} columns=${[{ key: 't', label: '期限', render: z => tenorName(z.t) }, { key: 'par', label: '平价', align: 'r', render: z => fmt.pct(z.par, 3) }, { key: 'zero', label: '零息', align: 'r', render: z => fmt.pct(z.zero, 3) }, { key: 'fwd', label: '区间远期', align: 'r', render: z => fmt.pct(z.fwd, 3) }, { key: 'df', label: '折现因子', align: 'r', hideSm: true, render: z => fmt.num(z.df, 5) }]} />
        <${KV} items=${[['长期水平 β₀', fmt.pct(r.ns.b0, 2)], ['斜率 β₁', fmt.pct(r.ns.b1, 2)], ['弯曲 β₂', fmt.pct(r.ns.b2, 2)], ['拟合误差', `${fmt.num(r.ns.rmse * 1e4, 1)} 个基点`]]} />
      <//>
    </div>`;
}
