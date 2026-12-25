import { html, useMemo } from '../../vendor/preact.js';
import { Field, Note, NumInput, Panel, Slider, Stats, useLocal } from '../../ui/kit.js';
import { BarChart, LineChart, Waterfall } from '../../charts/basic.js';
import { bootstrap, keyRates, priceBond, scenario } from '../../lib/bonds.js';
import { fmt } from '../../core/format.js';
import { BondForm, simCurve, tenorName, toArgs, useBond } from './shared.js';

export function Scenario() {
  const [b, set] = useBond();
  const [s, setS] = useLocal('bonds.sc', { shift: 0.005, twist: 0, roll: 0.5, amount: 100000 });
  const args = toArgs(b);
  const curve = useMemo(() => bootstrap(simCurve('CNY'), { freq: 1 }), []);
  const key = JSON.stringify([args, b.ytm, s]);
  const r = useMemo(() => {
    const price = priceBond({ ...args, ytm: b.ytm }).clean;
    const bond = { ...args, price };
    const shifts = Array.from({ length: 41 }, (_, i) => -0.02 + i * 0.001);
    return { price, one: scenario({ bond, curve, shift: s.shift, twist: s.twist, roll: s.roll }), kr: keyRates({ ...bond, curve }), shifts, pct: shifts.map(x => scenario({ bond, curve, shift: x, twist: s.twist, roll: s.roll }).pct) };
  }, [key]);
  const o = r.one;
  const k = s.amount / o.before;
  const money = x => fmt.smoney(x, 'CNY', 0);
  const bp = x => `${fmt.signed(x * 1e4, 0)} 个基点`;
  return html`
    <${BondForm} b=${b} set=${set}>
      <${Field} label="现在的收益率"><${NumInput} pct value=${b.ytm} min=${-0.05} max=${2} step=${0.0001} onChange=${v => Number.isFinite(v) && set({ ...b, ytm: v })} /><//>
      <${Field} label="持有金额"><${NumInput} value=${s.amount} min=${0} onChange=${amount => amount >= 0 && setS({ ...s, amount })} suffix="元" /><//>
    <//>
    <div class="grid g3">
      <${Field} label="利率整体变动"><${Slider} value=${s.shift} min=${-0.02} max=${0.02} step=${0.0005} fmt=${bp} onChange=${shift => setS({ ...s, shift })} /><//>
      <${Field} label="曲线变陡（负数为变平）"><${Slider} value=${s.twist} min=${-0.01} max=${0.01} step=${0.0005} fmt=${bp} onChange=${twist => setS({ ...s, twist })} /><//>
      <${Field} label="持有时间"><${Slider} value=${s.roll} min=${0} max=${3} step=${0.25} fmt=${x => `${x} 年`} onChange=${roll => setS({ ...s, roll })} /><//>
    </div>
    ${!Number.isFinite(o.pct) ? html`<${Note} tone="warn">持有时间超过了债券的剩余期限，或参数不完整，算不出情景结果。<//>` : html`
    <${Stats} items=${[
      { label: '持有期损益', value: money(o.pnl * k), dir: o.pct > 0 ? 'up' : 'down', delta: fmt.spct(o.pct, 2) }, { label: '其中利息与时间', value: money(o.parts.roll * k), hint: '票息加上沿曲线下滑' },
      { label: '利率整体变动', value: money(o.parts.shift * k), hint: `久期贡献 ${money(o.approx.duration * k)}，凸性 ${money(o.approx.convexity * k)}` }, { label: '曲线形状变化', value: money(o.parts.twist * k) },
    ]} />
    <div class="grid g2">
      <${Panel} title="损益拆解"><${Waterfall} height=${260} signed fmt=${money} items=${[{ label: '持有', value: o.parts.roll * k }, { label: '整体变动', value: o.parts.shift * k }, { label: '形状变化', value: o.parts.twist * k }, { label: '合计', value: o.pnl * k, total: true }]} /><//>
      <${Panel} title="不同利率变动下的收益率"><${LineChart} height=${260} x=${r.shifts} xType="num" xFmt=${bp} yFmt=${x => fmt.spct(x, 1)} zero refs=${[{ x: s.shift, label: '所选' }, { y: 0 }]} series=${[{ name: '持有期收益', values: r.pct }]} /><//>
    </div>
    <${Panel} title="关键利率久期" sub="哪一段利率变动对这只债券影响最大">
      <${BarChart} height=${230} fmt=${x => fmt.num(x, 2)} items=${r.kr.map(x => ({ label: tenorName(x.t), value: x.duration }))} />
    <//>
    <p class="small muted">曲线用模拟的中国国债收益率，债券相对曲线的利差保持不变。</p>`}`;
}
