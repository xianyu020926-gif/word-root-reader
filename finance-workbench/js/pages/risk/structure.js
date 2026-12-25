// 风险贡献与相关性。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { Heatmap, LineChart } from '../../charts/basic.js';
import { TYPE_NAME } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { corrMatrix, covMatrix, normInv, rollingCorr } from '../../lib/stats.js';
import { componentVar, riskContribution } from '../../lib/risk.js';
import { clusterOrder, groupRisk, rollingAvgCorr, splitCorr } from '../../lib/risk-page.js';
import { PairBar, PairKey } from './basket.js';

/** 每个持仓的风险占比、成分 VaR（金额）和边际 VaR（每 1 元） */
export function contributions(b, c = 0.95) {
  const cov = covMatrix(b.rets), rc = riskContribution(b.w, cov), cv = componentVar(b.w, cov, c), z = -normInv(1 - c);
  return b.positions.map((p, i) => ({ ...p, key: p.symbol, weight: b.w[i], pct: rc[i].pct, cvar: cv[i] * b.total, mvar: z * rc[i].mc }));
}

const GROUPS = {
  asset: { label: '按资产' }, sector: { label: '按行业', of: x => x.sector || TYPE_NAME[x.type] || '其他' }, currency: { label: '按币种', of: x => x.currency }, type: { label: '按类型', of: x => TYPE_NAME[x.type] ?? '其他' },
};

export function Contrib({ b }) {
  const [by, setBy] = useLocal('risk.by', 'asset');
  const rows = useMemo(() => contributions(b).sort((x, y) => y.pct - x.pct), [b]);
  const group = GROUPS[by] ?? GROUPS.asset, list = group.of ? groupRisk(rows, group.of) : rows;
  const max = Math.max(...list.map(x => Math.max(Math.abs(x.weight), Math.abs(x.pct))));
  const top = rows.slice(0, 3), hedge = rows.filter(x => x.pct < -0.001);
  const lift = Math.max(...rows.map(x => x.pct - x.weight)), hot = rows.find(x => x.pct - x.weight === lift);
  const unit = b.base === 'JPY' ? 1e6 : 1e4;
  return html`<${Panel} title="谁在贡献风险" actions=${html`<${Seg} label="分组" value=${by} onChange=${setBy} items=${Object.entries(GROUPS).map(([id, g]) => ({ id, label: g.label }))} />`}>
    <p class="rk-say">${top.map(x => x.name).join('、')}合计占权重 <b>${fmt.pct(top.reduce((a, x) => a + x.weight, 0), 0)}</b>，却占了风险的 <b>${fmt.pct(top.reduce((a, x) => a + x.pct, 0), 0)}</b>。${hot && lift > 0.03 ? `${hot.name}的风险占比比权重高 ${fmt.num(lift * 100, 1)} 个百分点，差距最大。` : ''}${hedge.length ? `${hedge.map(x => x.name).join('、')}在降低整体波动。` : ''}</p>
    <${PairKey} a="权重" b="风险占比" />
    <${Table} rows=${list} rowKey=${r => r.key} sort=${{ key: 'pct', dir: 'desc' }} columns=${[
      { key: 'name', label: group.label.slice(1), sort: true, class: 'rk-name', render: r => (group.of ? html`${r.name} <small class="muted">${r.n} 个</small>` : r.name) },
      { key: 'bar', label: '', width: '30%', render: r => html`<${PairBar} a=${r.weight} b=${r.pct} max=${max} />` },
      { key: 'weight', label: '权重', align: 'r', sort: true, render: r => fmt.pct(r.weight, 1) },
      { key: 'pct', label: '风险占比', align: 'r', sort: true, render: r => fmt.pct(r.pct, 1) },
      { key: 'cvar', label: '成分 VaR', align: 'r', sort: true, render: r => fmt.money(r.cvar, b.base, 0) },
      !group.of && { key: 'mvar', label: `再加 ${fmt.cmoney(unit, b.base, 0)}`, align: 'r', sort: true, render: r => fmt.smoney(r.mvar * unit, b.base, 0) },
    ]} foot=${html`<tr><td>合计</td><td></td><td class="num">${fmt.pct(rows.reduce((a, x) => a + x.weight, 0), 1)}</td><td class="num">100%</td><td class="num">${fmt.money(rows.reduce((a, x) => a + x.cvar, 0), b.base, 0)}</td>${!group.of && html`<td></td>`}</tr>`} />
    <${Disclosure} title="口径"><p class="small muted">风险占比是每个资产对组合波动率的贡献，合计 100%；成分 VaR 按参数法把单日 95% VaR 拆到每个资产，合计等于组合 VaR。最后一列是再买这么多时，单日 95% VaR 大约变化多少。</p><//>
  <//>`;
}

export function Corr({ b }) {
  const [pair, setPair] = useState(null);
  const n = b.positions.length, names = b.positions.map(p => p.name);
  const d = useMemo(() => {
    const m = corrMatrix(b.rets), order = clusterOrder(m), pairs = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) pairs.push({ i: j, j: i, v: m[i][j] });
    pairs.sort((x, y) => y.v - x.v);
    return { m, order, pairs, split: splitCorr(b.rets, b.benchRets), roll: rollingAvgCorr(b.rets, 90, 5) };
  }, [b.rets]);
  if (n < 2) return html`<p class="muted">至少要有两个资产才能看相关性。</p>`;
  const { split, roll, order } = d, gap = split.down - split.up;
  const cur = pair && pair[0] < n && pair[1] < n ? pair : null;
  const line = cur && rollingCorr(b.rets[cur[0]], b.rets[cur[1]], 90);
  const row = p => ({ key: `${p.i}-${p.j}`, ...p });
  const seen = new Set(), list = [...d.pairs.slice(0, 5), ...d.pairs.slice(-5)].filter(p => !seen.has(`${p.i}-${p.j}`) && seen.add(`${p.i}-${p.j}`)).map(row);
  return html`
    <${Stats} items=${[
      { label: '平均相关系数', value: fmt.num(split.all), hint: b.winText },
      { label: '大盘下跌的日子', value: fmt.num(split.down), hint: b.benchName },
      { label: '大盘上涨的日子', value: fmt.num(split.up), hint: gap > 0.03 ? '下跌时更同步，分散会打折' : gap < -0.03 ? '上涨时更同步' : '涨跌时差不多' },
      { label: '最近 90 天', value: fmt.num(roll.v[roll.v.length - 1]), hint: `样本期内 ${fmt.num(Math.min(...roll.v))} 到 ${fmt.num(Math.max(...roll.v))}` },
    ]} />
    <${Panel} title="相关系数矩阵" sub="走势相近的排在一起，点一格看这一对的变化">
      <${Heatmap} rows=${order.map(i => names[i])} cols=${order.map(i => names[i])} values=${order.map(i => order.map(j => d.m[i][j]))} scale="div" min=${-1} max=${1} fmt=${v => fmt.num(v, 2)} onCell=${(r, c) => r !== c && setPair([order[r], order[c]])} />
    <//>
    <div class="grid g21">
      <${Panel} title=${cur ? `${names[cur[0]]} 与 ${names[cur[1]]}` : '平均相关的变化'} sub="90 天滚动" actions=${cur && html`<${Button} size="sm" onClick=${() => setPair(null)}>只看平均<//>`}>
        <${LineChart} height=${240} x=${roll.at.map(i => b.t[i + 1])} xType="date" yFmt=${v => fmt.num(v, 2)} series=${[
          { name: '全部资产平均', values: roll.v, color: cur ? 'var(--ink-3)' : 'var(--teal)', dash: !!cur }, ...(cur ? [{ name: '这一对', values: roll.at.map(i => line[i]), color: 'var(--teal)' }] : []),
        ]} />
      <//>
      <${Panel} title="最同步和最不同步">
        <${Table} rows=${list} rowKey=${r => r.key} onRow=${r => setPair([r.i, r.j])} columns=${[
          { key: 'p', label: '资产', render: r => `${names[r.i]}、${names[r.j]}` }, { key: 'v', label: '相关系数', align: 'r', render: r => fmt.num(r.v) },
        ]} />
      <//>
    </div>
    <${Disclosure} title="口径"><p class="small muted">按日收益计算。只取一半日子时，相关系数天然会比全样本低，所以拿下跌日和上涨日互相比，而不是和全样本比。</p><//>`;
}
