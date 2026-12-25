// 持仓：实时行情、排序、分组、行内操作与止损计划。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { daysBetween, dir, fmt, pctDir, today, uid } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { useHoldings } from '../../core/holdings.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { store } from '../../core/store.js';
import { atr } from '../../lib/indicators.js';
import { Button, Empty, Field, Icon, KV, Menu, NumInput, Seg, Sym, openModal, toast, useLocal } from '../../ui/kit.js';
import { Bar, CCY_NAME, GROUPS, Two, openPrice } from './parts.js';
import { openTrade } from './trade-form.js';

const gain = p => p.unrealized + p.realized + p.dividends;
const COLS = [
  { key: 'name', label: '标的', get: p => p.name }, { key: 'price', label: '现价', num: 1, get: p => p.dayPct }, { key: 'qty', label: '数量 / 成本', num: 1, get: p => p.cost },
  { key: 'mv', label: '市值 / 占比', num: 1, get: p => p.marketValue }, { key: 'day', label: '今日盈亏', num: 1, get: p => p.dayChange }, { key: 'pnl', label: '浮动盈亏', num: 1, get: p => p.unrealized },
  { key: 'gain', label: '累计收益', num: 1, get: gain }, { key: 'days', label: '持有', num: 1, get: p => daysBetween(p.first, today()) },
];
const BY = [{ id: '', label: '不分组' }, ...GROUPS.filter(g => ['class', 'sector', 'currency'].includes(g.id))];
const sum = (list, f) => list.reduce((a, p) => a + (f(p) || 0), 0);

function StopPlan({ p, total, base, close }) {
  const range = useMemo(() => {
    const bars = market.bars(p.symbol, '1d', { count: 60 }), x = bars.length > 15 ? atr(bars, 14) : [];
    return x[x.length - 1];
  }, []);
  const [mode, setMode] = useState(range > 0 ? 'atr' : 'pct'), [k, setK] = useState(2), [pct, setPct] = useState(0.08), [px, setPx] = useState(NaN);
  const side = p.qty < 0 ? -1 : 1, dp = market.get(p.symbol)?.dp ?? 2;
  const stop = +(mode === 'atr' ? p.price - side * k * range : mode === 'pct' ? p.price * (1 - side * pct) : px).toFixed(dp), ok = stop > 0 && side * (p.price - stop) > 0;
  const now = fx.convert((stop - p.price) * p.qty, p.currency, base), net = fx.convert((stop - p.avgCost) * p.qty, p.currency, base);
  const save = () => {
    store.put('alerts', { id: uid('al'), symbol: p.symbol, kind: 'price', op: side > 0 ? '<=' : '>=', value: stop, active: true, repeat: false, note: '止损计划' });
    close();
    toast(`已建立止损预警：${p.name} ${fmt.price(p.symbol, stop)}`, { action: '查看', onAction: () => go('alerts') });
  };
  return html`<div class="stack">
    <${Seg} label="止损方式" value=${mode} onChange=${setMode} items=${[...(range > 0 ? [{ id: 'atr', label: '按波动' }] : []), { id: 'pct', label: '按比例' }, { id: 'px', label: '指定价格' }]} />
    <div class="form">
      ${mode === 'atr' && html`<${Field} label="几倍日均波动" hint=${`近 14 天平均每天波动 ${fmt.price(p.symbol, range)}`}><${NumInput} value=${k} onChange=${setK} min=${0.1} step=${0.5} label="几倍日均波动" /><//>`}
      ${mode === 'pct' && html`<${Field} label="离现价多远"><${NumInput} value=${pct} onChange=${setPct} pct min=${0} dp=${1} label="离现价多远" /><//>`}
      ${mode === 'px' && html`<${Field} label="止损价"><${NumInput} value=${px} onChange=${setPx} min=${0} label="止损价" /><//>`}
    </div>
    ${ok ? html`<${KV} cols=${1} items=${[
      ['现价', fmt.price(p.symbol, p.price)], ['止损价', html`<b>${fmt.price(p.symbol, stop)}</b> <span class="muted">${fmt.spct(stop / p.price - 1)}</span>`],
      ['触发后比现在少', html`${fmt.money(Math.abs(now), base)} <span class="muted">占总资产 ${fmt.pct(Math.abs(now) / total)}</span>`], ['这笔持仓最终盈亏', html`<b class=${dir(net)}>${fmt.smoney(net, base)}</b>`],
    ]} />` : html`<p class="muted small">止损价要${side > 0 ? '低于' : '高于'}现价 ${fmt.price(p.symbol, p.price)}。</p>`}
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" icon="bell" disabled=${!ok} onClick=${save}>建立止损预警<//></div>
  </div>`;
}

export function Holdings({ id, show }) {
  const h = useHoldings(id), { base } = h;
  const [sort, setSort] = useLocal('pf.sort', { key: 'mv', dir: 'desc' }), [by, setBy] = useLocal('pf.group', '');
  const col = COLS.find(c => c.key === sort.key) ?? COLS[3], s = sort.dir === 'asc' ? 1 : -1;
  const rows = [...h.positions].sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    if (typeof x === 'string') return x.localeCompare(y, 'zh-CN') * s;
    return (Number.isFinite(y) - Number.isFinite(x)) || (x - y) * s;
  });
  const of = BY.find(g => g.id === by)?.of, groups = new Map();
  for (const p of rows) { const k = of ? of(p) : ''; groups.set(k, [...(groups.get(k) ?? []), p]); }
  const order = [...groups].sort((a, b) => sum(b[1], p => p.marketValue) - sum(a[1], p => p.marketValue));
  const home = symbol => (id === 'all' ? store.all('transactions').findLast?.(t => t.symbol === symbol)?.portfolioId : id);
  const trade = (p, type) => openTrade({ type, symbol: p.symbol, portfolioId: home(p.symbol) });
  const menu = p => [
    { label: '加仓', icon: 'plus', onClick: () => trade(p, 'buy') }, { label: '减仓', icon: 'swap', onClick: () => trade(p, 'sell') }, { label: '记分红', icon: 'receipt', onClick: () => trade(p, 'dividend') },
    { label: '看 K 线', icon: 'chart', onClick: () => go('chart', { symbol: p.symbol }) }, { label: '设预警', icon: 'bell', onClick: () => go('alerts', { action: 'new', symbol: p.symbol }) },
    p.priced && { label: '止损计划', icon: 'shield', onClick: () => openModal(({ close }) => html`<${StopPlan} p=${p} total=${h.total} base=${base} close=${close} />`, { title: `止损计划：${p.name}`, width: 460 }) },
    p.source !== 'sim' && { label: '更新价格', icon: 'edit', onClick: () => openPrice(p.symbol, p.price) }, { label: '看交易', icon: 'table', onClick: () => show('trades', { symbol: p.symbol }) },
  ];
  const m = (x, dp = 0) => fmt.money(x, base, dp), sm = x => html`<span class=${dir(Math.round(x))}>${fmt.smoney(x, base, 0)}</span>`;
  const top = Math.max(...h.positions.map(p => p.weight), ...Object.entries(h.cashByCcy).map(([c, x]) => fx.convert(x, c, base) / h.total));
  const gone = h.all.filter(p => Math.abs(p.qty) < 1e-9), past = sum(gone, p => p.realized) + sum(gone, p => p.dividends);
  const cash = Object.entries(h.cashByCcy).filter(([, x]) => Math.abs(x) > 0.005);
  if (!h.positions.length && !cash.length) return html`<${Empty} title="还没有持仓" desc="记一笔买入，或者导入券商的成交记录。" action=${html`<${Button} kind="primary" onClick=${() => openTrade({ portfolioId: id === 'all' ? undefined : id })}>记一笔交易<//>`} />`;
  return html`<div class="stack">
    <${Seg} label="分组" items=${BY} value=${by} onChange=${setBy} />
    <div class="tbl tbl-pin pf-hold"><table>
      <thead><tr>${COLS.map(c => html`<th key=${c.key} class=${c.num ? 'num' : ''} aria-sort=${sort.key === c.key ? (s > 0 ? 'ascending' : 'descending') : undefined}>
        <button type="button" onClick=${() => setSort({ key: c.key, dir: sort.key === c.key ? (s > 0 ? 'desc' : 'asc') : c.num ? 'desc' : 'asc' })}>${c.label}<${Icon} name=${sort.key === c.key ? (s > 0 ? 'up' : 'down') : 'sort'} size=${12} /></button></th>`)}<th aria-label="操作"></th></tr></thead>
      ${order.map(([name, list]) => html`<tbody key=${name || 'all'}>
        ${of && html`<tr class="pf-group"><th scope="rowgroup">${name} <span class="muted">${list.length}</span></th><td></td><td></td><td class="num">${m(sum(list, p => p.marketValue))}<small>${fmt.pct(sum(list, p => p.weight), 1)}</small></td><td class="num">${sm(sum(list, p => p.dayChange))}</td><td class="num">${sm(sum(list, p => p.unrealized))}</td><td class="num">${sm(sum(list, gain))}</td><td></td><td></td></tr>`}
        ${list.map(p => html`<tr key=${p.symbol}>
          <td><${Sym} symbol=${p.symbol} /></td>
          <td class="num">${p.priced ? html`<${Two} a=${fmt.price(p.symbol, p.price)} b=${fmt.spct(p.dayPct)} tone=${pctDir(p.dayPct)} />` : html`<button type="button" class="link" onClick=${() => openPrice(p.symbol, p.price)}>填价格</button>`}</td>
          <td class="num"><${Two} a=${fmt.trim(p.qty)} b=${fmt.price(p.symbol, p.avgCost)} /></td>
          <td class="num"><${Two} a=${m(p.marketValue)} b=${html`<${Bar} value=${p.weight} max=${top} />`} /></td>
          <td class="num">${sm(p.dayChange)}</td>
          <td class="num"><${Two} a=${sm(p.unrealized)} b=${fmt.spct(p.unrealizedPct)} tone=${pctDir(p.unrealizedPct)} /></td>
          <td class="num"><${Two} a=${sm(gain(p))} b=${p.dividends ? `含分红 ${fmt.int(p.dividends)}` : p.realized ? `含已实现 ${fmt.int(p.realized)}` : ''} /></td>
          <td class="num">${fmt.int(daysBetween(p.first, today()))} 天</td>
          <td><${Menu} label=${`${p.name}：操作`} items=${menu(p)} /></td></tr>`)}
      </tbody>`)}
      <tbody>${cash.map(([c, x]) => html`<tr key=${c}><td><${Two} a="现金" b=${CCY_NAME[c] ?? c} /></td><td></td><td class="num">${c === base ? '' : fmt.money(x, c, 0)}</td><td class="num"><${Two} a=${m(fx.convert(x, c, base))} b=${html`<${Bar} value=${fx.convert(x, c, base) / h.total} max=${top} />`} /></td><td></td><td></td><td></td><td></td><td></td></tr>`)}
        ${gone.length > 0 && html`<tr><td><${Two} a="已清仓" b=${`${gone.length} 只`} /></td><td></td><td></td><td></td><td></td><td></td><td class="num">${sm(past)}</td><td class="num"><button type="button" class="link" onClick=${() => show('closed')}>明细</button></td><td></td></tr>`}</tbody>
      <tfoot><tr><td>合计</td><td></td><td></td><td class="num">${m(h.total)}</td><td class="num">${sm(h.dayChange)}</td><td class="num">${sm(h.unrealized)}</td><td class="num">${sm(sum(h.positions, gain) + past)}</td><td></td><td></td></tr></tfoot>
    </table></div>
  </div>`;
}
