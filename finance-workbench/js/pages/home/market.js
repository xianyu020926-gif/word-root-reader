import { html, memo, useMemo } from '../../vendor/preact.js';
import { Button, Change, Panel, Sym, Table } from '../../ui/kit.js';
import { ShareBar, Sparkline } from '../../charts/basic.js';
import { market, useQuote, useTick } from '../../core/market.js';
import { fmt, pctDir } from '../../core/format.js';
import { go } from '../../core/router.js';

const BOARD = ['IDX300', 'HKIDX', 'USX500', 'JPX225', 'USDCNY', 'XAU', 'WTIC', 'BTC'];
const Price = memo(({ symbol }) => { const q = useQuote(symbol); return fmt.price(symbol, q.price); });
const Pct = memo(({ symbol }) => { const q = useQuote(symbol); return html`<${Change} pct=${q.pct} />`; });

export function MarketTable() {
  const tick = useTick(60000);
  const rows = useMemo(() => BOARD.filter(s => market.get(s)).map(symbol => {
    const { c } = market.closes(symbol, 31);
    return { symbol, spark: c, month: c[c.length - 1] / c[0] - 1 };
  }), [tick]);
  return html`<${Panel} title="市场" sub="模拟行情，全天交易" actions=${html`<${Button} kind="ghost" size="sm" onClick=${() => go('markets')}>行情中心<//>`}>
    <${Table} class="hm-mk" rows=${rows} rowKey=${r => r.symbol} columns=${[
      { key: 'n', label: '名称', render: r => html`<${Sym} symbol=${r.symbol} />` },
      { key: 'p', label: '最新', align: 'r', render: r => html`<${Price} symbol=${r.symbol} />` },
      { key: 'c', label: '涨跌幅', align: 'r', render: r => html`<${Pct} symbol=${r.symbol} />` },
      { key: 's', label: '近 30 日', align: 'r', render: r => html`<${Sparkline} values=${r.spark} />` },
      { key: 'm', label: '30 日', align: 'r', hideSm: true, render: r => html`<${Change} plain pct=${r.month} />` },
    ]} />
  <//>`;
}

export function Movers() {
  const tick = useTick(5000);
  const { up, down, n } = useMemo(() => {
    const all = market.list({ type: 'stock', source: 'sim' }).map(i => ({ symbol: i.symbol, name: i.name, pct: market.quote(i.symbol).pct })).sort((a, b) => b.pct - a.pct);
    const count = d => all.filter(r => pctDir(r.pct) === d).length;
    return { up: all.slice(0, 9), down: all.slice(-9).reverse(), n: { up: count('up'), flat: count('flat'), down: count('down') } };
  }, [tick]);
  const List = ({ title, rows }) => html`<div><h3>${title}</h3><ol class="hm-list">${rows.map(r => html`<li key=${r.symbol}><button type="button" onClick=${() => go('company', { symbol: r.symbol })}>${r.name}</button><${Change} plain pct=${r.pct} /></li>`)}</ol></div>`;
  return html`<${Panel} title="涨跌榜" actions=${html`<${Button} kind="ghost" size="sm" onClick=${() => go('screener')}>选股器<//>`}>
    <${ShareBar} table=${false} fmt=${v => `${v} 家`} items=${[{ label: '上涨', value: n.up, color: 'var(--rise)' }, { label: '平盘', value: n.flat, color: 'var(--ink-3)' }, { label: '下跌', value: n.down, color: 'var(--fall)' }].filter(x => x.value)} />
    <div class="hm-two"><${List} title="领涨" rows=${up} /><${List} title="领跌" rows=${down} /></div>
  <//>`;
}
