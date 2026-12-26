import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Note, NumInput, Panel, Seg, Stats, Table } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { GroupedBars, Heatmap, Waterfall } from '../../charts/basic.js';
import { runDcf, scenes } from '../../lib/valuation-page.js';
import { sensitivity } from '../../lib/valuation.js';
import { fmt } from '../../core/format.js';

const pct = v => fmt.pct(v, 1), yi = v => fmt.compact(v * 1e8, 1);
export const gapText = (v, price) => (Number.isFinite(v) ? `${v >= price ? '高' : '低'} ${fmt.pct(Math.abs(v / price - 1), 0)}` : '—');

export function Assumptions({ f, a, set, reset, changed }) {
  const n = (k, label, o = {}) => html`<${Num} label=${label} value=${a[k]} onChange=${v => set({ [k]: v })} ...${o} />`, p = { pct: true, suffix: '%', dp: 2 };
  return html`<div class="va-form">
    <h3>收入</h3>${n('g1', '前期每年增长', { ...p, min: -0.9, hint: Number.isFinite(f.growth) ? `过去三年 ${pct(f.growth)}` : '' })}${n('n1', '前期年数', { min: 1, max: 20, suffix: '年' })}${n('n2', '过渡年数', { max: 20, suffix: '年', hint: '增速逐年降到永续' })}${n('gT', '永续增长', { ...p, min: -0.05, max: 0.08 })}
    <h3>盈利和投入（占收入）</h3>${n('margin', '营业利润率', { ...p, min: -0.5, max: 0.95 })}${n('tax', '所得税率', { ...p, max: 0.6 })}${n('da', '折旧摊销', p)}${n('capex', '前期资本开支', p)}${n('capexT', '过渡期起资本开支', { ...p, hint: '增速放缓后投入减少' })}${n('nwc', '营运资金', { ...p, hint: '占新增收入' })}
    <h3>折现率 ${pct(a.k)}</h3><${Seg} label="折现率" value=${Number.isFinite(a.wacc) ? 'own' : 'calc'} onChange=${v => set({ wacc: v === 'own' ? +a.calc.toFixed(4) : NaN })} items=${[{ id: 'calc', label: '按资本成本算' }, { id: 'own', label: '自己填' }]} />
    ${Number.isFinite(a.wacc) ? n('wacc', '折现率', { ...p, min: 0.01, max: 0.5 }) : html`${n('rf', '无风险利率', p)}${n('erp', '股市风险溢价', p)}${n('beta', 'Beta', { max: 5 })}${n('kd', '税前债务成本', p)}`}
    <h3>终值</h3><${Seg} label="终值" value=${a.method} onChange=${method => set({ method })} items=${[{ id: 'gordon', label: '永续增长' }, { id: 'multiple', label: '退出倍数' }]} />${a.method === 'multiple' && n('multiple', 'EV / EBITDA', { min: 1, max: 100, suffix: '倍' })}
    <${Button} size="sm" icon="undo" disabled=${!changed} onClick=${reset}>恢复默认假设<//></div>`;
}

export function DcfTab({ f, a, set, form }) {
  const r = useMemo(() => runDcf(f, a), [f, a]), s = useMemo(() => scenes(f, a), [f, a]), [pair, setPair] = useState('kg');
  const nd = f.debt - f.cash, cut = a.n1, stage = i => r.rows.filter(x => x.stage === i).reduce((v, x) => v + x.pv, 0);
  const steps = (c, d, n = 5) => Array.from({ length: n }, (_, i) => +(c + (i - (n - 1) / 2) * d).toFixed(4));
  const xs = pair === 'kg' ? steps(a.k, 0.01) : steps(a.g1, 0.03), ys = pair === 'kg' ? steps(a.gT, 0.005) : steps(a.margin, Math.max(0.01, +(a.margin * 0.1).toFixed(3)));
  const grid = useMemo(() => sensitivity((x, y) => runDcf(f, a, pair === 'kg' ? { wacc: x, gT: y } : { g1: x, margin: y }).perShare, xs, ys), [f, a, pair]);
  const px = v => fmt.num(v, f.price >= 1000 ? 0 : 2), edit = (k, key, o) => html`<${NumInput} label=${`${k === 'bad' ? '悲观' : '乐观'}${o.name}`} value=${a[k][key]} pct suffix="%" dp=${1} min=${o.min ?? 0} max=${o.max ?? 1} onChange=${v => Number.isFinite(v) && set({ [k]: { ...a[k], [key]: v } })} />`;
  const line = (label, key, base, o) => html`<tr><td>${label}</td><td>${edit('bad', key, { name: label, ...o })}</td><td class="num">${base}</td><td>${edit('good', key, { name: label, ...o })}</td></tr>`;
  if (f.financial) return html`<${Note}>银行、保险和券商的负债就是经营本身，自由现金流没有意义，不适合用现金流折现。请看「股利与剩余收益」和「同行倍数」。<//>`;
  const bad = !Number.isFinite(r.perShare);
  return html`<div class="va-main">${form}<div class="stack">
    ${bad ? html`<${Note} tone="warn">折现率必须高于永续增长率，否则价值算不出来。调低永续增长或调高折现率。<//>` : html`
    <${Stats} items=${[{ label: '每股价值（基准）', value: px(r.perShare), hint: `现价 ${px(f.price)}` }, { label: '和现价比', value: gapText(r.perShare, f.price), hint: r.perShare >= f.price ? '价值高于现价' : '价值低于现价' }, { label: '企业价值', value: `${yi(r.ev)}`, hint: `${nd >= 0 ? '减净负债' : '加净现金'} ${yi(Math.abs(nd))}` }, { label: '终值占比', value: fmt.pct(r.tvShare, 0), hint: a.method === 'gordon' ? `相当于 ${fmt.num(r.impliedMultiple, 1)} 倍 EBITDA` : `相当于永续增长 ${pct(r.impliedG)}` }]} />`}
    <${Panel} title="三种情景" sub=${`概率加权 ${px(s.expected)}，比现价${gapText(s.expected, f.price)}`}><div class="tbl"><table class="va-sc"><thead><tr><th></th><th>悲观</th><th class="num">基准</th><th>乐观</th></tr></thead><tbody>
      ${line('前期增长', 'g1', pct(a.g1), { min: -0.9, max: 3 })}${line('营业利润率', 'margin', pct(a.margin), { min: -0.5, max: 0.95 })}${line('折现率', 'wacc', pct(a.k), { min: 0.01, max: 0.5 })}${line('概率', 'p', fmt.pct(s.p[1], 0), {})}
      <tr class="sum"><td>每股价值</td><td class="num">${px(s.bad)}</td><td class="num">${px(s.base)}</td><td class="num">${px(s.good)}</td></tr><tr><td>和现价比</td>${[s.bad, s.base, s.good].map(v => html`<td class="num">${gapText(v, f.price)}</td>`)}</tr></tbody></table></div><//>
    <div class="grid g2"><${Panel} title="价值从哪里来" sub=${`亿 ${f.currency}`}><${Waterfall} height=${250} fmt=${yi} items=${[{ label: `前 ${cut} 年`, value: stage(0) }, ...(a.n2 ? [{ label: '过渡期', value: stage(1) }] : []), { label: '终值', value: r.pvTv }, { label: nd >= 0 ? '净负债' : '净现金', value: -nd }, { label: '股权价值', total: true }]} /><//>
      <${Panel} title="收入和自由现金流" sub="预测"><${GroupedBars} height=${250} fmt=${yi} labels=${r.rows.map(x => `${x.year}`)} series=${[{ name: '收入', values: r.rows.map(x => x.revenue) }, { name: '自由现金流', values: r.rows.map(x => x.fcf) }]} /><//></div>
    <${Panel} title="假设变一点，结果差多少" sub="每股价值，颜色是相对现价的高低" actions=${html`<${Seg} label="看哪两个假设" value=${pair} onChange=${setPair} items=${[{ id: 'kg', label: '折现率和永续增长' }, { id: 'gm', label: '增速和利润率' }]} />`}>
      <${Heatmap} rows=${ys.map(pct)} cols=${xs.map(pct)} values=${grid.map(l => l.map(v => v / f.price - 1))} scale="div" fmt=${v => px((v + 1) * f.price)} height=${230} />
      <p class="small muted">${pair === 'kg' ? '横向是折现率，纵向是永续增长率。' : '横向是前期增长，纵向是营业利润率。'}正中间是基准情景。</p><//>
    <${Disclosure} title="逐年明细和算法"><${Table} rows=${r.rows} rowKey=${x => x.year} columns=${[{ key: 'year', label: '年', render: x => `第 ${x.year} 年` }, ...[['growth', '增速', pct], ['revenue', '收入'], ['ebit', '营业利润'], ['nopat', '税后利润'], ['da', '折旧'], ['capex', '资本开支'], ['dNwc', '营运资金'], ['fcf', '自由现金流'], ['df', '折现系数', v => fmt.num(v, 3)], ['pv', '现值']].map(([key, label, f2 = v => fmt.num(v, 1)]) => ({ key, label, align: 'r', render: x => f2(x[key]) }))]} />
      <p class="small muted">自由现金流 = 营业利润 × (1 − 税率) + 折旧 − 资本开支 − 新增营运资金。现金按年中到账折现。折现率 = 股权占比 × (无风险利率 + Beta × 风险溢价) + 债务占比 × 债务成本 × (1 − 税率)，按市值算权重。终值按永续期第一年重新推算的现金流计算。</p><//>
  </div></div>`;
}
