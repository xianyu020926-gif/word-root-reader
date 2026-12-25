// 历史波动率：各周期水平、波动率锥、滚动走势、预期波动范围。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Note, Panel, Table, useLocal, Seg } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { market } from '../../core/market.js';
import { barsPerYear, logReturns, quantile, std } from '../../lib/stats.js';
import { expectedMove } from '../../lib/options.js';
import { fmt } from '../../core/format.js';

const WINDOWS = [10, 20, 30, 60, 90, 120];
/** 最近 n 根日线的年化历史波动率 */
export const hv = (bars, n) => (bars.length > n ? std(logReturns(bars.slice(-n - 1).map(b => b.c))) * Math.sqrt(barsPerYear(bars)) : NaN);

function rollingHv(rets, n, k) {
  const out = new Array(rets.length).fill(NaN);
  let s = 0, s2 = 0;
  for (let i = 0; i < rets.length; i++) {
    s += rets[i]; s2 += rets[i] ** 2;
    if (i >= n) { s -= rets[i - n]; s2 -= rets[i - n] ** 2; }
    if (i >= n - 1) out[i] = Math.sqrt(Math.max(0, (s2 - s * s / n) / (n - 1))) * k;
  }
  return out;
}

export function Volatility({ b }) {
  const [n, setN] = useLocal('options.hvN', 20);
  const data = useMemo(() => {
    const bars = market.bars(b.symbol, '1d', { count: 760 }).slice(0, -1);
    const rets = logReturns(bars.map(x => x.c));
    const k = Math.sqrt(barsPerYear(bars));
    const roll = Object.fromEntries(WINDOWS.map(w => [w, rollingHv(rets, w, k)]));
    return { t: bars.slice(1).map(x => x.t), roll, cone: WINDOWS.map(w => {
      const x = roll[w].filter(Number.isFinite);
      const now = x[x.length - 1];
      return { w, now, lo: Math.min(...x), q1: quantile(x, 0.25), mid: quantile(x, 0.5), q3: quantile(x, 0.75), hi: Math.max(...x), rank: x.filter(v => v <= now).length / x.length };
    }) };
  }, [b.symbol]);
  if (data.t.length < 130) return html`<${Note}>这个标的的日线不足 130 根，算不出波动率分布。可以在「数据中心」导入更长的行情。<//>`;
  const moves = [1, 7, 14, 30, 60, 90].map(d => ({ d, ...expectedMove({ S: b.S, v: b.v, T: d / 365, r: b.r, q: b.q }), two: expectedMove({ S: b.S, v: b.v, T: d / 365, r: b.r, q: b.q, sd: 2 }) }));
  const pct = x => fmt.pct(x, 1);
  return html`
    <div class="grid g2">
      <${Panel} title="波动率锥" sub="最近两年各周期历史波动率的分布，粗线是现在的水平">
        <${LineChart} height=${280} x=${WINDOWS.map(w => `${w} 日`)} xType="cat" yFmt=${pct} series=${[
          { name: '最高', values: data.cone.map(c => c.hi), color: 'var(--c-rest)', dash: true }, { name: '75% 分位', values: data.cone.map(c => c.q3), color: 'var(--c5)' },
          { name: '中位', values: data.cone.map(c => c.mid), color: 'var(--c4)' }, { name: '25% 分位', values: data.cone.map(c => c.q1), color: 'var(--c3)' },
          { name: '最低', values: data.cone.map(c => c.lo), color: 'var(--c-rest)', dash: true }, { name: '现在', values: data.cone.map(c => c.now), color: 'var(--c1)', width: 3 },
        ]} />
      <//>
      <${Panel} title="各周期水平" actions=${html`<${Button} size="sm" onClick=${() => b.put({ v: +data.cone[3].now.toFixed(3) })}>把 60 日波动率用于定价<//>`}>
        <${Table} rows=${data.cone} columns=${[
          { key: 'w', label: '周期', render: r => `${r.w} 日` }, { key: 'now', label: '现在', align: 'r', render: r => html`<strong>${pct(r.now)}</strong>` },
          { key: 'mid', label: '中位', align: 'r', render: r => pct(r.mid) }, { key: 'range', label: '最低至最高', align: 'r', render: r => `${pct(r.lo)} – ${pct(r.hi)}` },
          { key: 'rank', label: '历史分位', align: 'r', render: r => fmt.pct(r.rank, 0) },
        ]} />
      <//>
    </div>
    <${Panel} title="滚动历史波动率" actions=${html`<${Seg} label="周期" value=${n} onChange=${setN} items=${[10, 20, 60, 120].map(x => ({ id: x, label: `${x} 日` }))} />`}>
      <${LineChart} height=${240} x=${data.t} xType="date" yFmt=${pct} series=${[{ name: `${n} 日波动率`, values: data.roll[n] }]} refs=${[{ y: b.v, label: '定价用' }]} />
    <//>
    <${Panel} title="预期波动范围" sub=${`按 ${pct(b.v)} 的波动率估计，约 68% 和 95% 的情况落在下面的区间内`}>
      <${Table} rows=${moves} columns=${[
        { key: 'd', label: '天数', render: r => `${r.d} 天` }, { key: 'pct', label: '一倍标准差', align: 'r', render: r => `±${pct(r.pct)}` },
        { key: 'one', label: '68% 区间', align: 'r', render: r => `${b.price(r.lo)} – ${b.price(r.hi)}` }, { key: 'two', label: '95% 区间', align: 'r', render: r => `${b.price(r.two.lo)} – ${b.price(r.two.hi)}` },
      ]} />
    <//>`;
}
