import { html, useMemo } from '../../vendor/preact.js';
import { Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { Histogram, Scatter } from '../../charts/basic.js';
import { qq, tails, weekly } from '../../lib/compare.js';
import { jarqueBera, kurt, mean, quantile, returns, skew, std } from '../../lib/stats.js';
import { fmt } from '../../core/format.js';
import { FREQ, useOne } from './data.js';

const num = v => fmt.num(v, 2), pct = v => fmt.pct(v);
const pText = p => (p < 0.001 ? '< 0.001' : fmt.num(p, 3));

export function Dist({ data }) {
  const one = useOne(data.items);
  const [freq, setFreq] = useLocal('compare.freq', 'd');
  const src = useMemo(() => (freq === 'w' ? weekly(data) : data), [data, freq]);
  const rows = useMemo(() => data.items.map((s, i) => {
    const r = returns(src.c[i]);
    return { ...s, r, mean: mean(r), sd: std(r), skew: skew(r), kurt: kurt(r), jb: jarqueBera(r), var99: quantile(r, 0.01) };
  }), [src]);
  const cur = rows[one.i], q = useMemo(() => qq(cur.r), [cur]), tail = useMemo(() => tails(cur.r), [cur]);
  const unit = freq === 'w' ? '周' : '日';
  return html`
    <div class="grid g2">
      <${Panel} title="收益分布" sub=${`${cur.name}，${cur.r.length} 个${unit}收益率`} actions=${html`${one.bar}<${Seg} label="频率" value=${freq} onChange=${setFreq} items=${FREQ} />`}>
        <${Histogram} height=${300} values=${cur.r} split=${0} colors=${['var(--fall)', 'var(--rise)']} splitNames=${['下跌', '上涨']} fmt=${v => fmt.pct(v, 1)} refs=${[{ x: cur.mean, label: '平均' }]} />
      <//>
      <${Panel} title="和正态分布比" sub="点偏离直线，说明两端比正态分布更厚或更薄">
        <${Scatter} height=${300} points=${q.points} line=${q.line} lineName="正态分布" xFmt=${v => fmt.num(v, 1)} yFmt=${v => fmt.pct(v, 1)} xLabel="正态分布的分位数（标准差倍数）" yLabel=${`实际${unit}收益`} />
      <//>
    </div>
    <${Panel} title="形状" sub=${cur.jb.p < 0.05 ? `${cur.name}的收益不像正态分布` : `${cur.name}的收益和正态分布没有明显差别`}>
      <${Stats} items=${[{ label: `${unit}均值`, value: fmt.spct(cur.mean, 3) }, { label: `${unit}标准差`, value: pct(cur.sd) }, { label: '偏度', value: num(cur.skew), hint: cur.skew < -0.1 ? '大跌比大涨多见' : cur.skew > 0.1 ? '大涨比大跌多见' : '两边差不多' }, { label: '超额峰度', value: num(cur.kurt), hint: cur.kurt > 0.5 ? '极端日子比正态多' : '接近正态' }, { label: 'JB 检验 p 值', value: pText(cur.jb.p), hint: `统计量 ${fmt.num(cur.jb.stat, 1)}` }]} />
      <${Table} rows=${tail} rowKey=${r => r.k} columns=${[{ key: 'k', label: '离平均超过', render: r => `${r.k} 个标准差` }, { key: 'at', label: '幅度', align: 'r', render: r => pct(r.k * cur.sd) }, { key: 'days', label: `实际${unit}数`, align: 'r' }, { key: 'normal', label: `正态分布应有${unit}数`, align: 'r', render: r => fmt.num(r.normal, r.normal < 1 ? 2 : 1) }]} />
    <//>
    ${rows.length > 1 && html`<${Panel} title="全部标的" sub="点一行看它的分布"><${Table} rows=${rows} rowKey=${r => r.symbol} onRow=${r => one.set(r.symbol)} columns=${[
      { key: 'name', label: '名称', render: r => html`<button type="button" class=${`mk-pick${r.symbol === cur.symbol ? ' on' : ''}`} aria-pressed=${r.symbol === cur.symbol} onClick=${() => one.set(r.symbol)}>${r.name}</button>` },
      { key: 'sd', label: `${unit}标准差`, align: 'r', sort: true, render: r => pct(r.sd) }, { key: 'skew', label: '偏度', align: 'r', sort: true, render: r => num(r.skew) }, { key: 'kurt', label: '超额峰度', align: 'r', sort: true, render: r => num(r.kurt) },
      { key: 'jbp', label: 'JB 检验 p 值', align: 'r', render: r => pText(r.jb.p) }, { key: 'var99', label: `最差 1% 的${unit}子`, align: 'r', sort: true, render: r => pct(r.var99) },
    ]} /><//>`}`;
}
