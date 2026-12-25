import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Loading, Note, Panel, Seg, Table } from '../../ui/kit.js';
import { LineChart, Sparkline } from '../../charts/basic.js';
import { market, useHistory } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { go } from '../../core/router.js';

// 波动率和利率不是可以持有的资产，算年化没有意义
const NO_RETURN = new Set(['vol', 'volatility', 'rate', 'yield']);
const day = t => new Date(t).toISOString().slice(0, 10);

export function HistoryList() {
  const ready = useHistory();
  const [pick, setPick] = useState(null);
  const [log, setLog] = useState('log');
  const rows = useMemo(() => (ready ? market.list({ type: 'history' }).map(i => {
    const b = market.bars(i.symbol, '1d');
    const step = Math.max(1, Math.floor(b.length / 60));
    return { ...i, n: b.length, from: b[0]?.t, to: b[b.length - 1]?.t, cagr: NO_RETURN.has(i.kind) ? NaN : (b[b.length - 1]?.c / b[0]?.c) ** (31557600000 / (b[b.length - 1]?.t - b[0]?.t)) - 1, spark: b.filter((_, k) => k % step === 0).map(x => x.c) };
  }) : []), [ready]);
  if (!ready) return html`<${Loading} label="正在载入历史样本" />`;
  if (!rows.length) return html`<${Note}>历史样本还没有随这个版本提供。<//>`;
  const cur = rows.find(r => r.symbol === pick) ?? rows[0];
  const bars = market.bars(cur.symbol, '1d');
  return html`
    <${Panel} title=${cur.name} sub=${`${day(cur.from)} 至 ${day(cur.to)}，${fmt.int(cur.n)} 个交易日${cur.ohlc === false ? '，只有复权收盘价' : ''}`}
      actions=${html`<${Seg} label="坐标" value=${log} onChange=${setLog} items=${[{ id: 'log', label: '对数' }, { id: 'lin', label: '普通' }]} /><${Button} size="sm" onClick=${() => go('backtest', { symbol: cur.symbol })}>用它回测<//>`}>
      <${LineChart} height=${280} log=${log === 'log'} x=${bars.map(b => b.t)} xType="date" series=${[{ name: cur.name, values: bars.map(b => b.c), area: log !== 'log' }]} />
    <//>
    <${Panel} title="全部样本" sub="真实历史价格，取自开源软件包附带的数据集，不会更新。">
      <${Table} rows=${rows} rowKey=${r => r.symbol} onRow=${r => { setPick(r.symbol); scrollTo({ top: 0, behavior: 'smooth' }); }} columns=${[
        { key: 'name', label: '名称', sort: true, render: r => html`<strong>${r.name}</strong><br /><small class="muted">${r.symbol}</small>` },
        { key: 'spark', label: '走势', hideSm: true, render: r => html`<${Sparkline} values=${r.spark} />` },
        { key: 'from', label: '开始', align: 'r', sort: true, render: r => day(r.from) },
        { key: 'to', label: '结束', align: 'r', sort: true, render: r => day(r.to) },
        { key: 'cagr', label: '年化', align: 'r', sort: r => r.cagr, render: r => fmt.spct(r.cagr, 1) },
        { key: 'source', label: '来源与许可', hideSm: true, render: r => html`<small class="muted">${[r.origin, r.license].filter(Boolean).join('，') || r.desc}</small>` },
      ]} />
    <//>`;
}
