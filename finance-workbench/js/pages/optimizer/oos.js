// 样本外检验：每个方法只用当时能看到的数据，滚动重新估计，再看之后真实（样本内后来）的表现。
import { html } from '../../vendor/preact.js';
import { Check, Disclosure, Field, NumInput, Panel, Seg, Table, useLocal } from '../../ui/kit.js';
import { LineChart, SERIES } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { walkTask } from '../../lib/optimizer-page.js';
import { SimBar, useSim } from '../montecarlo/common.js';

const IDS = ['equal', 'minVar', 'maxSharpe', 'riskParity', 'invVol', 'maxDiv', 'hrp'];
const STEP = { month: { label: '每月', per: 12 }, quarter: { label: '每季', per: 4 } };

export function Oos({ b, o, m }) {
  const [saved, save] = useLocal('opt.oos', {}), c = { look: 1, every: 'month', cost: 0.001, show: ['equal', 'minVar', 'maxSharpe', 'riskParity'], ...saved }, put = patch => save({ ...c, ...patch });
  const { ctx } = m, { rets, t } = b.full, look = Math.round(c.look * b.ppy), step = Math.round(b.ppy / STEP[c.every].per);
  const sim = useSim(() => (rets[0].length > look + 2 * step ? walkTask({ rets, times: t, methods: IDS, look, step, cost: c.cost, ppy: b.ppy, rf: ctx.rf, lo: ctx.lo, hi: ctx.hi, groups: ctx.groups, shrunk: o.cov !== 'sample' }) : null),
    [b.full, ctx, c.look, c.every, c.cost], { quick: 1 });
  const name = id => m.runs.find(r => r.id === id)?.name, color = id => (id === 'equal' ? 'var(--ink-3)' : SERIES[IDS.indexOf(id) - 1]);
  const { res } = sim, runs = res ? [...res.runs].sort((x, y) => y.stats.sharpe - x.stats.sharpe) : [], at = id => runs.find(r => r.id === id);
  const eq = at('equal'), ms = at('maxSharpe'), beat = runs.filter(r => r.id !== 'equal' && r.stats.sharpe > eq?.stats.sharpe + 0.005);
  const enough = rets[0].length > look + 2 * step;
  return html`<${Panel} title="换到没见过的数据，哪个方法还管用" sub="每次只用之前的数据重新估计，再持有到下一次">
    <div class="form">
      <${Field} label="每次回看"><${Seg} value=${c.look} onChange=${v => put({ look: v })} items=${[{ id: 0.5, label: '半年' }, { id: 1, label: '1 年' }, { id: 2, label: '2 年' }]} /><//>
      <${Field} label="重新估计"><${Seg} value=${c.every} onChange=${every => put({ every })} items=${Object.entries(STEP).map(([id, x]) => ({ id, label: x.label }))} /><//>
      <${Field} label="买卖成本"><${NumInput} pct value=${c.cost} min=${0} max=${0.05} step=${0.0005} dp=${2} onChange=${v => Number.isFinite(v) && put({ cost: v })} /><//>
    </div>
    ${enough ? html`<${SimBar} sim=${sim} busy=${() => '正在滚动检验'} done=${() => `共重新估计 ${res?.count} 次`} />` : html`<p class="muted">共同行情太短，不够做滚动检验。把回看缩短，或去掉上市较晚的资产。</p>`}
    ${res && enough && html`
      <p class="rk-say">最大夏普在估计时以为自己有 <b>${fmt.num(ms.inSharpe)}</b> 的夏普，实际只拿到 <b>${fmt.num(ms.stats.sharpe)}</b>，差距主要是估计误差。等权什么都不估计，实际是 <b>${fmt.num(eq.stats.sharpe)}</b>${beat.length ? `；跑赢它的有 ${beat.map(r => name(r.id)).join('、')}` : '，没有方法跑赢它'}。</p>
      <${LineChart} height=${310} x=${res.times} xType="date" yFmt=${v => fmt.spct(v, 0)} series=${IDS.filter(id => c.show.includes(id)).map(id => ({ name: name(id), values: at(id).nav.map(v => v - 1), color: color(id), dash: id === 'equal' }))} />
      <${Table} rows=${runs} rowKey=${r => r.id} columns=${[
        { key: 'show', label: '方法', render: r => html`<${Check} label=${name(r.id)} checked=${c.show.includes(r.id)} onChange=${on => put({ show: on ? [...c.show, r.id] : c.show.filter(x => x !== r.id) })} />` },
        { key: 'ret', label: '年化收益', align: 'r', sort: r => r.stats.cagr, render: r => fmt.spct(r.stats.cagr, 1) }, { key: 'vol', label: '波动率', align: 'r', sort: r => r.stats.vol, render: r => fmt.pct(r.stats.vol, 1) },
        { key: 'sh', label: '实际夏普', align: 'r', sort: r => r.stats.sharpe, render: r => html`<strong>${fmt.num(r.stats.sharpe)}</strong>` }, { key: 'in', label: '估计时夏普', align: 'r', sort: r => r.inSharpe, render: r => fmt.num(r.inSharpe) },
        { key: 'dd', label: '最大回撤', align: 'r', sort: r => r.stats.maxDD, render: r => fmt.pct(r.stats.maxDD, 1) }, { key: 'turn', label: '年换手', align: 'r', sort: r => r.turnover, render: r => fmt.pct(r.turnover, 0) },
      ]} />
      ${runs.some(r => r.fails > 0) && html`<p class="small muted">个别时点限制无解，当期改用等权。</p>`}`}
    <${Disclosure} title="口径"><p class="small muted">用全部共同行情，预期收益取回看期的历史平均，上下限和分组上限与左侧相同。买卖成本按成交金额收取，年换手是单边。${b.hist ? '' : '模拟市场的涨跌由随机过程生成，这里的排名不能推广到真实市场；可以换成真实历史样本再看一遍。'}</p><//>
  <//>`;
}
