import { html, useMemo } from '../../vendor/preact.js';
import { Panel, Seg, Stats, useLocal } from '../../ui/kit.js';
import { Scatter } from '../../charts/basic.js';
import { regress, weekly } from '../../lib/compare.js';
import { barsPerYear, returns } from '../../lib/stats.js';
import { fmt } from '../../core/format.js';
import { FREQ, day } from './data.js';

export function Regression({ data, pair }) {
  const [freq, setFreq] = useLocal('compare.freq', 'd');
  const { f, points, line } = useMemo(() => {
    const src = freq === 'w' ? weekly(data) : data, x = returns(src.c[pair.ia]), y = returns(src.c[pair.ib]);
    const f = regress(x, y, barsPerYear(src.t)), ends = [x.reduce((a, b) => Math.min(a, b)), x.reduce((a, b) => Math.max(a, b))];
    return { f, points: x.map((v, i) => ({ x: v, y: y[i], label: day(src.t[i + 1]) })), line: ends.map(v => ({ x: v, y: f.a + f.b * v })) };
  }, [data, pair.ia, pair.ib, freq]);
  const unit = freq === 'w' ? '周' : '日', X = pair.A.name, Y = pair.B.name, num = v => fmt.num(v, 2);
  return html`<${Panel} title="散点回归" sub=${`每个点是一${unit}`} actions=${html`${pair.bar('横轴', '纵轴')}<${Seg} label="频率" value=${freq} onChange=${setFreq} items=${FREQ} />`}>
    <${Scatter} height=${430} points=${points} line=${line} lineName="回归线" lineColor="var(--c2)" xFmt=${v => fmt.pct(v, 1)} yFmt=${v => fmt.pct(v, 1)} xLabel=${`${X} ${unit}收益`} yLabel=${`${Y} ${unit}收益`} />
    <p>${X}涨 1% 的${unit}子，${Y}平均${f.b >= 0 ? '涨' : '跌'} ${num(Math.abs(f.b))}%；${Y}的波动有 ${fmt.pct(f.r2, 0)} 能由${X}解释。</p>
    <${Stats} class="mk-four" items=${[
      { label: 'Beta', value: num(f.b), hint: `t 值 ${fmt.num(f.t, 1)}，标准误 ${fmt.num(f.se, 3)}` }, { label: 'Alpha（年化）', value: fmt.spct(f.alphaYear, 1) }, { label: 'R²', value: num(f.r2) }, { label: '相关系数', value: num(f.corr) },
      { label: '残差标准差', value: fmt.pct(f.s), hint: `年化 ${fmt.pct(f.residYear, 1)}` }, { label: '上涨时 Beta', value: num(f.betaUp), hint: `只看${X}上涨的${unit}子` }, { label: '下跌时 Beta', value: num(f.betaDown), hint: `只看${X}下跌的${unit}子` }, { label: '样本数', value: fmt.int(f.n) },
    ]} />
  <//>`;
}
