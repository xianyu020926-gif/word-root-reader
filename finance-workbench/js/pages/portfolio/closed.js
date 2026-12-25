// 已平仓：每次卖出对应的盈亏、收益率与持有天数。
import { html, useMemo } from '../../vendor/preact.js';
import { BarChart } from '../../charts/basic.js';
import { dir, fmt, pctDir } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { go } from '../../core/router.js';
import { useCollection } from '../../core/store.js';
import { summarize } from '../../lib/journal.js';
import { positions } from '../../lib/portfolio.js';
import { Button, Empty, Panel, Stats, Table } from '../../ui/kit.js';
import { nameOf, Two } from './parts.js';

/** 一个或全部组合的平仓记录，盈亏折成 base */
export function closedTrades(txs, portfolios, id, base) {
  const list = txs.filter(t => (id === 'all' ? portfolios.some(p => p.id === t.portfolioId) : t.portfolioId === id));
  return positions(list, { method: Object.fromEntries(portfolios.map(p => [p.id, p.method ?? 'avg'])) }).closed
    .map((c, i) => ({ ...c, key: i, name: nameOf(c.symbol), value: fx.convert(c.pnl, c.currency, base), annual: c.days >= 30 ? (1 + c.ret) ** (365 / c.days) - 1 : NaN }))
    .sort((a, b) => (a.closeDate < b.closeDate ? 1 : a.closeDate > b.closeDate ? -1 : 0));
}

export function Closed({ id, base }) {
  const txs = useCollection('transactions'), portfolios = useCollection('portfolios');
  const rows = useMemo(() => closedTrades(txs, portfolios, id, base), [txs, portfolios, id, base]), s = useMemo(() => summarize(rows), [rows]);
  if (!rows.length) return html`<${Empty} title="还没有平仓的交易" desc="卖出之后，每一笔的盈亏和持有天数会列在这里。" />`;
  return html`<div class="stack pf-sections">
    <${Stats} items=${[
      { label: '平仓次数', value: s.n, hint: `盈 ${s.wins}，亏 ${s.losses}` }, { label: '胜率', value: fmt.pct(s.winRate, 0), hint: s.n < 10 ? '样本少于 10' : '' }, { label: '盈亏比', value: fmt.num(s.payoff, 2), hint: '平均盈利 ÷ 平均亏损' },
      { label: '利润因子', value: fmt.num(s.profitFactor, 2), hint: '总盈利 ÷ 总亏损' }, { label: '平均持有', value: `${fmt.num(s.days, 0)} 天` }, { label: '合计盈亏', value: fmt.smoney(s.total, base, 0), dir: dir(s.total) },
    ]} />
    ${rows.length > 1 && html`<${Panel} title="每次平仓的盈亏" sub="从早到晚"><${BarChart} signed height=${200} fmt=${v => fmt.cmoney(v, base)} items=${[...rows].reverse().slice(-40).map(r => ({ label: r.name, value: r.value, hint: `${r.closeDate} ${fmt.spct(r.ret)}` }))} /><//>`}
    <${Panel} title="明细" sub="盈亏已扣除买卖双方的费用；持有不到 30 天不折算年化。" actions=${html`<${Button} size="sm" icon="book" onClick=${() => go('journal', { action: 'import' })}>写进交易日志<//>`}><${Table} rows=${rows} rowKey=${r => r.key} columns=${[
      { key: 'name', label: '标的', sort: true, render: r => html`<${Two} a=${r.name} b=${`${r.side === 'short' ? '做空 ' : ''}${fmt.trim(r.qty)}`} />` }, { key: 'closeDate', label: '开仓 / 平仓', sort: true, render: r => html`<${Two} a=${r.closeDate} b=${`${r.openDate} 开`} />` },
      { key: 'days', label: '持有', align: 'r', sort: true, render: r => `${r.days} 天` }, { key: 'px', label: '买价 / 卖价', align: 'r', hideSm: true, render: r => html`<${Two} a=${fmt.price(r.symbol, r.buyAmount / r.qty)} b=${fmt.price(r.symbol, r.sellAmount / r.qty)} />` },
      { key: 'value', label: '盈亏', align: 'r', sort: true, render: r => html`<b class=${dir(r.value)}>${fmt.smoney(r.value, base, 0)}</b>` }, { key: 'ret', label: '收益率', align: 'r', sort: true, render: r => html`<span class=${pctDir(r.ret)}>${fmt.spct(r.ret)}</span>` },
      { key: 'annual', label: '年化', align: 'r', sort: true, hideSm: true, render: r => (Number.isFinite(r.annual) ? html`<span class=${pctDir(r.annual)}>${fmt.spct(r.annual, 1)}</span>` : '—') },
    ]} /><//>
  </div>`;
}
