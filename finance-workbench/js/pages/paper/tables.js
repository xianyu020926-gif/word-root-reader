import { html, useState } from '../../vendor/preact.js';
import { Badge, Button, Empty, Menu, Sym, Table, promptBox, toast } from '../../ui/kit.js';
import { paper } from '../../core/paper.js';
import { market } from '../../core/market.js';
import { platform } from '../../core/platform.js';
import { go } from '../../core/router.js';
import { stringify } from '../../lib/csv.js';
import { fmt } from '../../core/format.js';

const qtyText = q => fmt.num(q, q % 1 ? 4 : 0);
const day = t => new Date(t + 8 * 36e5).toISOString().slice(0, 10);
const when = t => new Date(t + 8 * 36e5).toISOString().slice(5, 16).replace('T', ' ');
const say = r => (r.error ? toast(r.error, { tone: 'warn' }) : toast(`已平仓，盈亏 ${fmt.smoney(r.trade.pnl, 'CNY', 0)}`));

export function Positions({ p, onPick }) {
  const ccy = p.account?.currency ?? 'CNY';
  const protect = async (r, kind) => {
    const long = r.qty > 0, text = kind === 'sl' ? '止损价' : '止盈价';
    const x = Number(await promptBox({ title: `${r.name}：设${text}`, label: `现价 ${fmt.price(r.symbol, r.price)}`, value: String(+(r.price * (kind === 'sl' === long ? 0.95 : 1.08)).toFixed(market.get(r.symbol)?.dp ?? 2)) }));
    if (!x) return;
    const o = paper.place({ symbol: r.symbol, side: long ? 'sell' : 'buy', qty: Math.abs(r.qty), reduce: true, tag: kind === 'sl' ? '止损' : '止盈', ...(kind === 'sl' ? { type: 'stop', stop: x } : { type: 'limit', price: x }) });
    toast(o.error || `${text}已挂上`, o.error ? { tone: 'warn' } : {});
  };
  return html`<${Table} rows=${p.positions} rowKey=${r => r.symbol} onRow=${r => onPick(r.symbol)} sort=${{ key: 'value', dir: 'desc' }} empty="还没有持仓。" columns=${[
    { key: 'symbol', label: '标的', render: r => html`<${Sym} symbol=${r.symbol} />${r.qty < 0 && html` <${Badge}>做空<//>`}` }, { key: 'qty', label: '数量', align: 'r', render: r => qtyText(r.qty) },
    { key: 'cost', label: '成本 / 现价', align: 'r', hideSm: true, render: r => html`${fmt.price(r.symbol, r.cost)}<br /><small class="muted">${fmt.price(r.symbol, r.price)}</small>` }, { key: 'value', label: '市值', align: 'r', sort: r => Math.abs(r.value), render: r => fmt.money(r.value, ccy, 0) },
    { key: 'pnl', label: '盈亏', align: 'r', sort: true, render: r => html`<span class=${r.pnl >= 0 ? 'up' : 'down'}>${fmt.smoney(r.pnl, ccy, 0)}</span><br /><small class=${r.pnl >= 0 ? 'up' : 'down'}>${fmt.spct(r.pnlPct, 2)}</small>` },
    { key: 'w', label: '占比', align: 'r', hideSm: true, render: r => fmt.pct(Math.abs(r.value) / p.equity, 0) },
    { key: 'act', label: '', align: 'r', render: r => (p.demo ? null : html`<div class="row nowrap"><${Button} size="sm" onClick=${() => say(paper.close(r.symbol, r.sellable || undefined))}>平仓<//><${Menu} label="持仓操作" items=${[{ label: '平掉一半', onClick: () => { const lot = market.get(r.symbol)?.lot ?? 1, half = Math.floor(Math.abs(r.qty) / 2 / lot) * lot; say(paper.close(r.symbol, +(half || Math.abs(r.qty)).toFixed(6))); } }, { label: '设止损', onClick: () => protect(r, 'sl') }, { label: '设止盈', onClick: () => protect(r, 'tp') }, { label: '跟着最高点止损 5%', onClick: () => { const o = paper.place({ symbol: r.symbol, side: r.qty > 0 ? 'sell' : 'buy', qty: Math.abs(r.qty), type: 'trail', trail: 0.05, reduce: true, tag: '追踪止损' }); toast(o.error || '追踪止损已挂上'); } }]} /></div>`) },
  ]} />`;
}
export function Orders({ p, onPick }) {
  if (!p.orders.length) return html`<${Empty} icon="list" title="没有挂单" desc="限价、止损触发和追踪止损单会显示在这里，关掉页面也会继续等成交。" />`;
  const edit = async o => {
    const key = o.price ? 'price' : o.stop ? 'stop' : 'trail';
    const x = Number(await promptBox({ title: '修改挂单', label: key === 'trail' ? '回落比例（%）' : '价格', value: String(key === 'trail' ? o.trail * 100 : o[key]) }));
    if (x > 0) { paper.modify(o.id, { [key]: key === 'trail' ? Math.min(0.9, x / 100) : x }); toast('挂单已修改'); }
  };
  return html`<${Table} rows=${p.orders} onRow=${o => onPick(o.symbol)} columns=${[
    { key: 'symbol', label: '标的', render: o => html`<${Sym} symbol=${o.symbol} />` }, { key: 'side', label: '方向', render: o => html`<span class=${`nowrap ${o.side === 'buy' ? 'up' : 'down'}`}>${o.side === 'buy' ? '买入' : '卖出'}</span> <small class="muted">${o.tag ?? { limit: '限价', stop: '触发', trail: '追踪' }[o.type]}${o.group ? '（联动）' : ''}</small>` },
    { key: 'qty', label: '数量', align: 'r', render: o => qtyText(o.qty) }, { key: 'price', label: '价格', align: 'r', render: o => (o.type === 'trail' ? html`回落 ${fmt.pct(o.trail, 1)}<br /><small class="muted">现在约 ${fmt.price(o.symbol, o.peak * (o.side === 'sell' ? 1 - o.trail : 1 + o.trail))}</small>` : fmt.price(o.symbol, o.price ?? o.stop)) },
    { key: 'gap', label: '离现价', align: 'r', render: o => { const now = market.quote(o.symbol).price, x = o.price ?? o.stop ?? o.peak * (o.side === 'sell' ? 1 - o.trail : 1 + o.trail); return fmt.spct(x / now - 1, 2); } },
    { key: 'note', label: '理由', hideSm: true, render: o => html`<span class="muted">${o.note}</span>` },
    { key: 'act', label: '', align: 'r', render: o => (p.demo ? null : html`<div class="row nowrap"><${Button} size="sm" onClick=${() => edit(o)}>改价<//><${Button} size="sm" onClick=${() => { paper.cancel(o.id); toast('已撤单'); }}>撤单<//></div>`) },
  ]} />`;
}
export function Trades({ p }) {
  const [only, setOnly] = useState(false);
  const ccy = p.account?.currency ?? 'CNY';
  const rows = [...p.trades].reverse().filter(t => !only || Number.isFinite(t.pnl));
  const journal = t => go('journal', { action: 'new', symbol: t.symbol, side: t.dir > 0 ? 'long' : 'short', openDate: day(t.opened), closeDate: day(t.t), entry: +t.entry.toFixed(4), exit: +t.price.toFixed(4), qty: t.closed, fee: t.fee, note: t.note });
  const save = () => platform.saveFile('模拟交易成交记录.csv', stringify(rows.map(t => ({ ...t, name: market.get(t.symbol)?.name, time: `${day(t.t).slice(0, 4)}-${when(t.t)}`, side: t.side === 'buy' ? '买入' : '卖出' })), [{ key: 'time', label: '时间' }, { key: 'symbol', label: '代码' }, { key: 'name', label: '名称' }, { key: 'side', label: '方向' }, { key: 'qty', label: '数量' }, { key: 'price', label: '价格' }, { key: 'fee', label: '费用' }, { key: 'pnl', label: '盈亏' }, { key: 'note', label: '理由' }], { bom: true }), 'text/csv');
  if (!p.trades.length) return html`<${Empty} icon="swap" title="还没有成交" desc="在上面下第一笔单试试。" />`;
  return html`<div class="stack"><div class="spread"><label class="check"><input type="checkbox" checked=${only} onChange=${e => setOnly(e.currentTarget.checked)} /><span>只看平仓</span></label><${Button} size="sm" icon="download" onClick=${save}>导出表格<//></div>
    <${Table} rows=${rows} max=${30} columns=${[
      { key: 't', label: '时间', render: t => html`<span class="nowrap">${when(t.t)}</span>` }, { key: 'symbol', label: '标的', render: t => html`<${Sym} symbol=${t.symbol} />` },
      { key: 'side', label: '方向', render: t => html`<span class=${`nowrap ${t.side === 'buy' ? 'up' : 'down'}`}>${t.side === 'buy' ? '买入' : '卖出'}</span>${t.reason && html`<br /><small class="muted">${t.reason}</small>`}` }, { key: 'qty', label: '数量', align: 'r', hideSm: true, render: t => qtyText(t.qty) },
      { key: 'price', label: '成交价', align: 'r', render: t => fmt.price(t.symbol, t.price) }, { key: 'pnl', label: '盈亏', align: 'r', sort: true, render: t => (Number.isFinite(t.pnl) ? html`<span class=${t.pnl >= 0 ? 'up' : 'down'}>${fmt.smoney(t.pnl, ccy, 0)}</span><br /><small class="muted">${fmt.spct(t.ret, 1)}</small>` : html`<span class="muted">—</span>`) },
      { key: 'note', label: '理由', hideSm: true, render: t => html`<span class="muted">${t.note}</span>` },
      { key: 'act', label: '', align: 'r', hideSm: true, render: t => (Number.isFinite(t.pnl) ? html`<${Button} size="sm" onClick=${() => journal(t)}>写进日志<//>` : null) },
    ]} /></div>`;
}
