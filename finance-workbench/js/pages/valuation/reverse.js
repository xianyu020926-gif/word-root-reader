import { html, useMemo } from '../../vendor/preact.js';
import { Note, Panel, Stats, Table } from '../../ui/kit.js';
import { BarChart, LineChart } from '../../charts/basic.js';
import { implied, runDcf } from '../../lib/valuation-page.js';
import { median } from '../../lib/company.js';
import { fmt } from '../../core/format.js';

const pct = v => (Number.isFinite(v) ? fmt.pct(v, 1) : '无解');
export function ReverseTab({ f, a, peers, form }) {
  const x = useMemo(() => implied(f, a), [f, a]), at = useMemo(() => [-0.02, -0.01, 0, 0.01, 0.02].map(d => ({ k: a.k + d, ...implied(f, a, { wacc: a.k + d }) })), [f, a]);
  const gs = Array.from({ length: 41 }, (_, i) => -0.1 + i * 0.0175), curve = useMemo(() => gs.map(g => runDcf(f, a, { g1: g }).perShare), [f, a]);
  if (f.financial) return html`<${Note}>金融企业不适合用现金流反推。<//>`;
  const theirs = median(peers.map(p => p.revGrowth)), known = [{ label: '现价隐含', value: x.growth, color: 'var(--c2)' }, { label: '你的基准假设', value: a.g1 }, { label: '过去三年', value: f.growth }, { label: '最近一年', value: f.growth1 }, { label: '同行最近一年', value: theirs }].filter(i => Number.isFinite(i.value));
  const past = Number.isFinite(f.growth) ? f.growth : a.g1, times = (1 + x.growth) ** a.n1;
  return html`<div class="va-main">${form}<div class="stack">
    <p class="va-say">${Number.isFinite(x.growth) ? html`按你的利润率和折现率，现价 ${fmt.num(f.price, 2)} 要成立，收入得在 ${a.n1} 年里每年增长 <strong>${pct(x.growth)}</strong>，也就是变成现在的 ${fmt.num(times, 1)} 倍，再用 ${a.n2} 年慢慢降到 ${pct(a.gT)}。${x.growth > past + 0.03 ? '这比过去三年还快，市场的期待很高。' : x.growth < past - 0.03 ? '这比过去三年慢，市场已经打了折扣。' : '和过去三年差不多。'}` : '在合理范围内找不到能支撑现价的增速，说明其他假设（利润率、折现率）和现价差得太远。'}</p>
    <${Stats} items=${[{ label: '现价隐含增速', value: pct(x.growth), hint: `前 ${a.n1} 年每年` }, { label: '或者营业利润率要到', value: pct(x.margin), hint: `现在 ${pct(a.margin)}，增速按基准` }, { label: '现价买入的长期年回报', value: pct(x.yield), hint: '其他假设全部按基准实现' }]} />
    <div class="grid g2"><${Panel} title="隐含增速和现实对比"><${BarChart} horizontal items=${known} fmt=${pct} /><//>
      <${Panel} title="增速和每股价值"><${LineChart} x=${gs} xType="num" xFmt=${v => fmt.pct(v, 0)} yFmt=${v => fmt.compact(v, 0)} series=${[{ name: '每股价值', values: curve }]} refs=${[{ y: f.price, label: '现价' }]} height=${240} xLabel="前期每年增长" /><//></div>
    <${Panel} title="换一个折现率"><${Table} rows=${at} rowKey=${r => r.k} columns=${[{ key: 'k', label: '折现率', render: r => html`${pct(r.k)}${Math.abs(r.k - a.k) < 1e-9 ? html` <small class="muted">基准</small>` : ''}` }, { key: 'growth', label: '隐含增速', align: 'r', render: r => pct(r.growth) }, { key: 't', label: `${a.n1} 年后收入是现在的`, align: 'r', render: r => (Number.isFinite(r.growth) ? `${fmt.num((1 + r.growth) ** a.n1, 1)} 倍` : '—') }, { key: 'margin', label: '或者利润率要到', align: 'r', render: r => pct(r.margin) }]} /><//>
  </div></div>`;
}
