// 分红：按月、按年、按标的，以及近 12 个月的收益率。
import { html, useMemo } from '../../vendor/preact.js';
import { BarChart } from '../../charts/basic.js';
import { addMonths, fmt, today } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { market } from '../../core/market.js';
import { useCollection } from '../../core/store.js';
import { dividendsByMonth, income12m } from '../../lib/portfolio.js';
import { cashEffect } from '../../lib/portfolio-page.js';
import { Button, Empty, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { nameOf, useSlowHoldings } from './parts.js';
import { openTrade } from './trade-form.js';

export function Dividends({ id, base }) {
  const all = useCollection('transactions'), portfolios = useCollection('portfolios'), h = useSlowHoldings(id), [by, setBy] = useLocal('pf.div', 'month');
  const add = () => openTrade({ type: 'dividend', portfolioId: id === 'all' ? undefined : id });
  const d = useMemo(() => {
    const txs = all.filter(t => (id === 'all' ? portfolios.some(p => p.id === t.portfolioId) : t.portfolioId === id)), opts = { convert: fx.convert, base };
    const months = new Map(dividendsByMonth(txs, opts).map(m => [m.ym, m.amount])), year = income12m(txs, opts), last = new Map(year.bySymbol.map(x => [x.symbol, x.amount])), total = new Map(), count = new Map();
    for (const t of txs) if (t.type === 'dividend') { total.set(t.symbol, (total.get(t.symbol) ?? 0) + fx.convert(cashEffect(t), t.currency, base)); count.set(t.symbol, (count.get(t.symbol) ?? 0) + 1); }
    const years = new Map();
    for (const [ym, x] of months) years.set(ym.slice(0, 4), (years.get(ym.slice(0, 4)) ?? 0) + x);
    return { months, years, year, rows: [...total].map(([symbol, x]) => ({ symbol, total: x, last: last.get(symbol) ?? 0, count: count.get(symbol) })) };
  }, [all, portfolios, id, base]);
  if (!d.rows.length) return html`<${Empty} title="还没有分红记录" desc="收到分红时记一笔，这里会按月汇总并算出股息率。" action=${html`<${Button} onClick=${add}>记一笔分红<//>`} />`;
  const held = new Map(h.positions.map(p => [p.symbol, p])), M = x => fmt.money(x, base, 0);
  const items = by === 'month' ? Array.from({ length: 24 }, (_, i) => addMonths(`${today().slice(0, 7)}-01`, i - 23).slice(0, 7)).map(ym => ({ label: ym.slice(2).replace('-', '/'), value: d.months.get(ym) ?? 0, hint: fmt.month(`${ym}-01`) }))
    : [...d.years].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([y, value]) => ({ label: `${y} 年`, value }));
  return html`<div class="stack pf-sections">
    <${Stats} items=${[
      { label: '累计分红', value: M(h.dividends), hint: '税后' }, { label: '近 12 个月', value: M(d.year.dividends), hint: `平均每月 ${M(d.year.dividends / 12)}` },
      { label: '股息率', value: fmt.pct(d.year.dividends / h.marketValue), hint: '近 12 个月 ÷ 持仓市值' }, { label: '成本股息率', value: fmt.pct(d.year.dividends / h.invested), hint: '近 12 个月 ÷ 持仓成本' },
    ]} />
    <${Panel} title=${by === 'month' ? '每月分红' : '每年分红'} sub=${by === 'month' ? '近 24 个月，税后' : '税后'} actions=${html`<${Seg} label="汇总" value=${by} onChange=${setBy} items=${[{ id: 'month', label: '按月' }, { id: 'year', label: '按年' }]} /><${Button} size="sm" icon="plus" onClick=${add}>记分红<//>`}><${BarChart} height=${220} items=${items} fmt=${v => fmt.cmoney(v, base)} /><//>
    <${Panel} title="按标的"><${Table} rows=${d.rows} rowKey=${r => r.symbol} sort=${{ key: 'total', dir: 'desc' }} columns=${[
      { key: 'symbol', label: '标的', render: r => html`${nameOf(r.symbol)}${!held.has(r.symbol) && html` <span class="muted small">已清仓</span>`}` }, { key: 'count', label: '次数', align: 'r', hideSm: true }, { key: 'total', label: '累计', align: 'r', sort: true, render: r => M(r.total) }, { key: 'last', label: '近 12 个月', align: 'r', sort: true, render: r => M(r.last) },
      { key: 'y', label: '股息率', align: 'r', sort: r => r.last / held.get(r.symbol)?.marketValue, render: r => (held.has(r.symbol) ? fmt.pct(r.last / held.get(r.symbol).marketValue) : '—') }, { key: 'yc', label: '成本股息率', align: 'r', sort: r => r.last / held.get(r.symbol)?.cost, render: r => (held.has(r.symbol) ? fmt.pct(r.last / held.get(r.symbol).cost) : '—') },
      { key: 'f', label: '公司口径', align: 'r', hideSm: true, render: r => fmt.pct(market.fundamentals(r.symbol)?.dividendYield) },
    ]} /><p class="muted small">公司口径是模拟财务数据里的年股息率。</p><//>
  </div>`;
}
