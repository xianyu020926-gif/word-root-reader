import { html, useMemo, useState } from '../../vendor/preact.js';
import { Badge, Note, Panel, Seg, Table } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { altmanZ, beneishM, dupont, piotroski } from '../../lib/valuation.js';
import { fmt } from '../../core/format.js';
import { show } from './shared.js';

function Dupont({ st }) {
  const [steps, setSteps] = useState(st.financial ? 'three' : 'five');
  const all = useMemo(() => st.annual.map((s, i) => ({ y: s.period, d: dupont(s, st.annual[i - 1]) })).slice(1), [st]), now = all.at(-1).d, old = all[0].d;
  // 用对数分摊：各因子对 ROE 变化的贡献相加等于总变化
  const total = now.roe - old.roe, logs = now[steps].map((x, i) => Math.log(x.value / old[steps][i].value)), sum = logs.reduce((a, b) => a + b, 0);
  const part = i => (Math.abs(sum) > 1e-9 ? (logs[i] / sum) * total : 0);
  return html`<${Panel} title="杜邦分析：ROE 从哪里来" actions=${!st.financial && html`<${Seg} label="拆解" value=${steps} onChange=${setSteps} items=${[{ id: 'five', label: '五步' }, { id: 'three', label: '三步' }]} />`}>
    <div class="co-dp"><div class="co-dp-r"><small>ROE</small><strong>${show(now.roe, 'pct')}</strong><small>${all[0].y} 年 ${show(old.roe, 'pct')}</small></div>${now[steps].map((x, i) => html`<div key=${x.key}><i>${i ? '×' : '='}</i><small>${x.label}</small><b>${show(x.value, x.fmt)}</b><small>${show(old[steps][i].value, x.fmt)}，贡献 ${fmt.signed(part(i) * 100, 1)} 点</small></div>`)}</div>
    <${LineChart} series=${[{ name: 'ROE', values: all.map(x => x.d.roe) }, { name: '净利率', values: all.map(x => x.d.netMargin) }]} x=${all.map(x => x.y)} xType="cat" yFmt=${v => fmt.pct(v, 0)} height=${200} />
  <//>`;
}

const TONE = { safe: 'teal', grey: 'warn', distress: 'warn' };
export function Quality({ st }) {
  const c = st.annual.at(-1), p = st.annual.at(-2), z = altmanZ(c), f = piotroski(c, p), m = beneishM(c, p), groups = [...new Set(f.items.map(i => i.group))];
  const scores = st.annual.slice(1).map((s, i) => piotroski(s, st.annual[i]).score);
  if (st.financial) return html`<${Dupont} st=${st} /><${Note}>Altman Z、Piotroski F 和 Beneish M 都是为一般企业设计的，不适用于银行和保险。看这类公司，重点是净资产收益率、资产质量和资本充足率。<//>`;
  return html`<${Dupont} st=${st} />
    <div class="grid g2">
      <${Panel} title="财务体质：Piotroski F 分" sub=${`${st.annual.slice(1).map((s, i) => `${s.period} 年 ${scores[i]} 分`).join('，')}`}>
        <p class="co-score"><strong>${f.score}</strong> / 9 <${Badge} tone=${f.score >= 7 ? 'teal' : f.score <= 3 ? 'warn' : undefined}>${f.score >= 7 ? '强' : f.score <= 3 ? '弱' : '中等'}<//></p>
        ${groups.map(g => html`<h3 class="co-h" key=${g}>${g}</h3><ul class="co-f">${f.items.filter(i => i.group === g).map(i => html`<li key=${i.key} class=${i.pass ? 'pass' : ''}><b>${i.pass ? '通过' : '未过'}</b><span>${i.name}<small>${i.desc}</small></span></li>`)}</ul>`)}<//>
      <div class="stack">
        <${Panel} title="破产风险：Altman Z 分" sub="新兴市场用 Z″ 更合适，它不受股价影响">
          <p class="co-score"><strong>${fmt.num(z.z2, 2)}</strong> Z″ <${Badge} tone=${TONE[z.zone2]}>${z.zone2Name}<//><span class="muted">原始 Z ${fmt.num(z.z, 2)}，${z.zoneName}</span></p>
          <${Table} rows=${z.parts2} rowKey=${r => r.key} columns=${[{ key: 'name', label: '组成' }, { key: 'value', label: '数值', align: 'r', render: r => fmt.num(r.value, 3) }, { key: 'coef', label: '系数', align: 'r' }, { key: 'contrib', label: '得分', align: 'r', render: r => fmt.num(r.contrib, 2) }]} />
          <p class="small muted">Z″ 高于 2.60 安全，低于 1.10 危险。</p><//>
        <${Panel} title="粉饰嫌疑：Beneish M 分" sub="高于 −1.78 时值得多查一步，不等于造假">
          <p class="co-score"><strong>${fmt.num(m.m, 2)}</strong> <${Badge} tone=${m.flag ? 'warn' : 'teal'}>${m.flag ? '需要留意' : '未见异常'}<//></p>
          <${Table} rows=${[...m.items].sort((a, b) => Math.abs(b.contrib - b.coef) - Math.abs(a.contrib - a.coef))} rowKey=${r => r.key} columns=${[{ key: 'name', label: '指标', render: r => html`${r.name}<br /><small class="muted">${r.desc}</small>` }, { key: 'value', label: '数值', align: 'r', render: r => fmt.num(r.value, 3) }, { key: 'contrib', label: '得分', align: 'r', render: r => fmt.num(r.contrib, 2) }]} /><//>
      </div></div>`;
}
