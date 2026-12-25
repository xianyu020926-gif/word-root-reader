// 单个期权：五种类型的理论价、希腊值的实际含义、曲线、隐含波动率。
import { html, useMemo } from '../../vendor/preact.js';
import { Disclosure, Field, KV, Note, NumInput, Panel, Seg, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { asianMC, barrier, binomial, bs, digital, impliedVol, strikeStep } from '../../lib/options.js';
import { fmt } from '../../core/format.js';

const KINDS = [{ value: 'euro', label: '欧式' }, { value: 'amer', label: '美式（可提前行权）' }, { value: 'digital', label: '数字期权' }, { value: 'barrier', label: '障碍期权' }, { value: 'asian', label: '亚式（算术平均）' }];
const BARRIERS = [{ value: 'down-out', label: '向下敲出' }, { value: 'down-in', label: '向下敲入' }, { value: 'up-out', label: '向上敲出' }, { value: 'up-in', label: '向上敲入' }];
const GREEKS = [
  { id: 'delta', name: 'Delta', say: (g, S) => `标的涨 1%，期权约变 ${fmt.signed(g * S * 0.01, 4)}` },
  { id: 'gamma', name: 'Gamma', say: (g, S) => `标的涨 1%，Delta 约变 ${fmt.signed(g * S * 0.01, 4)}` },
  { id: 'theta', name: 'Theta', say: g => `每过一天约变 ${fmt.signed(g, 4)}` },
  { id: 'vega', name: 'Vega', say: g => `波动率升 1 个百分点约变 ${fmt.signed(g, 4)}` },
  { id: 'rho', name: 'Rho', say: g => `利率升 1 个百分点约变 ${fmt.signed(g, 4)}` },
];
const niceK = S => { const s = strikeStep(S); return +(Math.round(S / s) * s).toPrecision(8); };

export function Pricing({ b }) {
  const [p, setP] = useLocal('options.one', { kind: 'euro', type: 'call', K: null, H: null, barrier: 'down-out', payout: 1 });
  const [axis, setAxis] = useLocal('options.greek', 'value');
  const [quote, setQuote] = useLocal('options.quote', NaN);
  const put = x => setP({ ...p, ...x });
  const K = p.K ?? niceK(b.S);
  const H = p.H ?? +(b.S * (p.barrier.startsWith('down') ? 0.9 : 1.1)).toPrecision(5);
  const opt = { type: p.type, S: b.S, K, T: b.T, r: b.r, q: b.q, v: b.v };
  const price = (o, steps = 400) => (p.kind === 'amer' ? binomial({ ...o, steps }) : p.kind === 'digital' ? digital({ ...o, payout: p.payout }) : p.kind === 'barrier' ? barrier({ ...o, H, kind: p.barrier }) : p.kind === 'asian' ? asianMC({ ...o, steps: 50 }) : bs(o));
  const key = JSON.stringify([opt, p, H]);
  const out = useMemo(() => price(opt), [key]);
  const plain = useMemo(() => bs(opt), [key]);
  const curve = useMemo(() => {
    if (p.kind === 'asian') return null;
    const x = Array.from({ length: 61 }, (_, i) => b.S * (1 + b.span * (i / 30 - 1)));
    const at = (S, T) => { const r = price({ ...opt, S, T }, 100); return axis === 'value' ? r.price : r[axis]; };
    return { x, now: x.map(S => at(S, b.T)), half: x.map(S => at(S, b.T / 2)), end: axis === 'value' && p.kind !== 'barrier' ? x.map(S => at(S, 0)) : null };
  }, [key, axis]);
  const intrinsic = Math.max(0, (p.type === 'call' ? 1 : -1) * (b.S - K));
  const iv = Number.isFinite(quote) ? impliedVol(quote, opt) : NaN;
  const even = p.kind === 'euro' || p.kind === 'amer' ? K + (p.type === 'call' ? 1 : -1) * out.price : NaN;
  const num = x => fmt.num(x, b.S < 20 ? 4 : 3);
  return html`
    <div class="form">
      <${Field} label="方向"><${Seg} value=${p.type} onChange=${type => put({ type })} items=${[{ id: 'call', label: '认购' }, { id: 'put', label: '认沽' }]} /><//>
      <${Field} label="类型"><${Select} value=${p.kind} onChange=${kind => put({ kind })} options=${KINDS} /><//>
      <${Field} label="行权价" hint=${p.K == null ? '默认取平值' : undefined}><${NumInput} value=${K} min=${1e-6} dp=${6} onChange=${x => put({ K: x > 0 ? x : null })} /><//>
      ${p.kind === 'barrier' && html`<${Field} label="障碍类型"><${Select} value=${p.barrier} onChange=${x => put({ barrier: x, H: null })} options=${BARRIERS} /><//><${Field} label="障碍价"><${NumInput} value=${H} min=${1e-6} dp=${6} onChange=${x => put({ H: x > 0 ? x : null })} /><//>`}
      ${p.kind === 'digital' && html`<${Field} label="到期实值时支付"><${NumInput} value=${p.payout} min=${0} onChange=${x => x >= 0 && put({ payout: x })} /><//>`}
    </div>
    ${out.knocked && html`<${Note} tone="warn">现价已经触及障碍价：${p.barrier.endsWith('out') ? '敲出期权已作废，价值为 0。' : '敲入期权已生效，等同普通期权。'}<//>`}
    <${Stats} items=${[
      { label: '理论价', value: num(out.price), hint: p.kind === 'asian' ? `95% 区间 ${num(out.ci[0])} – ${num(out.ci[1])}` : p.kind === 'amer' ? `比欧式贵 ${num(out.early)}` : p.kind === 'barrier' ? `普通期权 ${num(out.vanilla)}` : b.ccy },
      { label: '内在价值', value: num(intrinsic), hint: `时间价值 ${num(out.price - intrinsic)}` },
      { label: '到期实值概率', value: fmt.pct(plain.itm, 1), hint: '风险中性口径' },
      { label: '盈亏平衡价', value: Number.isFinite(even) ? b.price(even) : '—', hint: Number.isFinite(even) ? `比现价 ${fmt.spct(even / b.S - 1, 1)}` : '这类期权不适用' },
    ]} />
    <div class="grid g2">
      <${Panel} title="希腊值" sub=${p.kind === 'asian' ? '亚式按普通期权近似给出' : '每份期权'}>
        <${Table} rows=${GREEKS} columns=${[
          { key: 'name', label: '指标', render: g => html`<strong>${g.name}</strong>` },
          { key: 'v', label: '数值', align: 'r', render: g => fmt.num((out[g.id] ?? plain[g.id]), 4) },
          { key: 'say', label: '意思', render: g => g.say(out[g.id] ?? plain[g.id], b.S) },
        ]} />
        ${p.kind === 'euro' && html`<${Disclosure} title="高阶希腊值"><${KV} items=${[['Vanna（Delta 对波动率）', fmt.num(plain.vanna, 5)], ['Volga（Vega 对波动率）', fmt.num(plain.volga, 5)], ['Charm（Delta 每天变化）', fmt.num(plain.charm, 5)], ['实际杠杆', `${fmt.num(plain.lambda, 1)} 倍`]]} /><//>`}
      <//>
      <${Panel} title="随标的价格变化" actions=${html`<${Select} label="看哪一项" value=${axis} onChange=${setAxis} options=${[{ value: 'value', label: '期权价格' }, ...GREEKS.map(g => ({ value: g.id, label: g.name }))]} />`}>
        ${curve ? html`<${LineChart} height=${290} x=${curve.x} xType="num" xFmt=${b.price} yFmt=${x => fmt.num(x, 3)} zero=${axis === 'value'} refs=${[{ x: b.S, label: '现价' }, { x: K, label: '行权价' }]}
          series=${[{ name: '现在', values: curve.now }, { name: '时间过半', values: curve.half, dash: true }, ...(curve.end ? [{ name: '到期', values: curve.end, color: 'var(--c-rest)' }] : [])]} />` : html`<${Note}>亚式期权用蒙特卡洛计算，只给出当前价格。<//>`}
      <//>
    </div>
    <${Panel} title="隐含波动率" sub="填入看到的期权价格，反推市场在用多大的波动率">
      <div class="form"><${Field} label="期权市场价"><${NumInput} value=${quote} min=${0} placeholder=${num(plain.price)} onChange=${setQuote} /><//></div>
      ${Number.isFinite(quote) && (Number.isFinite(iv) ? html`<p>隐含波动率 <strong class="tnum">${fmt.pct(iv, 2)}</strong>，${iv > b.v ? '高于' : '低于'}上面填的 ${fmt.pct(b.v, 1)}。按这个波动率，期权${iv > b.v ? '偏贵' : '偏便宜'} ${num(Math.abs(quote - plain.price))}。</p>` : html`<${Note} tone="warn">这个价格低于内在价值或超出上限，反推不出波动率。请检查价格和行权价。<//>`)}
    <//>`;
}
