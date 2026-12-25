import { html, useMemo } from '../../vendor/preact.js';
import { Button, Field, IconButton, Loading, Note, NumInput, Panel, Seg, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { fx } from '../../core/fx.js';
import { useDoc } from '../../core/store.js';
import { market, useHistory } from '../../core/market.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';

// 每种货币折成美元的历史序列，来自欧洲央行参考汇率样本
const USD = { USD: null, CNY: ['H.USDCNY', -1], EUR: ['H.EURUSD', 1], JPY: ['H.USDJPY', -1], GBP: ['H.GBPUSD', 1], AUD: ['H.AUDUSD', 1] };
const RANGES = { '1y': 365, '3y': 1096, '10y': 3653, all: 1e9 };
function history(from, to) {
  if (!(from in USD) || !(to in USD) || from === to) return null;
  const side = c => (USD[c] ? new Map(market.bars(USD[c][0], '1d').map(b => [b.t, b.c ** USD[c][1]])) : null);
  const a = side(from), b = side(to);
  const days = [...(a ?? b).keys()].filter(t => (a?.has(t) ?? true) && (b?.has(t) ?? true));
  return { t: days, v: days.map(t => (a?.get(t) ?? 1) / (b?.get(t) ?? 1)) };
}
const show = x => (x >= 100 ? fmt.num(x, 2) : x >= 1 ? fmt.num(x, 4) : fmt.num(x, 5));

export function Convert() {
  useDoc('prefs');
  const [q, set] = useLocal('forex.q', { from: 'CNY', to: 'JPY', amount: 10000, fee: 0.005 });
  const [range, setRange] = useLocal('forex.range', '3y');
  const ready = useHistory();
  const list = fx.list;
  const opts = list.map(c => ({ value: c.code, label: `${c.name} ${c.code}` }));
  const rate = fx.rate(q.from, q.to);
  const info = fx.info();
  const h = useMemo(() => (ready ? history(q.from, q.to) : null), [ready, q.from, q.to]);
  const cut = h && h.t.findIndex(t => t >= h.t[h.t.length - 1] - RANGES[range] * 864e5);
  const v = h?.v.slice(cut);
  return html`
    <div class="fx-big">
      <${Field} label="换出"><div class="row"><${NumInput} label="金额" value=${q.amount} min=${0} onChange=${amount => amount >= 0 && set({ ...q, amount })} /><${Select} label="换出币种" value=${q.from} onChange=${from => set({ ...q, from })} options=${opts} /></div><//>
      <${IconButton} icon="swap" label="对调币种" onClick=${() => set({ ...q, from: q.to, to: q.from, amount: +(q.amount * rate).toFixed(2) })} />
      <${Field} label="换入"><div class="row"><span class="fx-out">${fmt.money(q.amount * rate, q.to)}</span><${Select} label="换入币种" value=${q.to} onChange=${to => set({ ...q, to })} options=${opts} /></div><//>
    </div>
    <${Stats} items=${[
      { label: `1 ${q.from}`, value: `${show(rate)} ${q.to}`, hint: `1 ${q.to} = ${show(1 / rate)} ${q.from}` },
      { label: '扣除银行点差后', value: fmt.money(q.amount * rate * (1 - q.fee), q.to), hint: html`<span class="row">点差 <${NumInput} label="点差" class="op-n" pct dp=${2} value=${q.fee} min=${0} max=${0.2} onChange=${fee => fee >= 0 && set({ ...q, fee })} /></span>` },
      ...(v ? [{ label: '区间最高 / 最低', value: `${show(Math.max(...v))} / ${show(Math.min(...v))}`, hint: `真实历史，截至 ${fmt.date(h.t[h.t.length - 1])}` }, { label: '参考汇率在区间的位置', value: fmt.pct(v.filter(x => x <= rate).length / v.length, 0), hint: '越高表示换出币种越贵' }] : []),
    ]} />
    <p class="small muted">参考汇率：${[info.source, info.date && fmt.date(info.date)].filter(Boolean).join('，')}。实际换汇以银行牌价为准。<button type="button" class="link" onClick=${() => go('prefs')}>修改参考汇率</button></p>
    <${Panel} title=${`${q.from}/${q.to} 历史走势`} sub="欧洲央行参考汇率" actions=${html`<${Seg} label="区间" value=${range} onChange=${setRange} items=${[{ id: '1y', label: '1 年' }, { id: '3y', label: '3 年' }, { id: '10y', label: '10 年' }, { id: 'all', label: '全部' }]} />`}>
      ${!ready ? html`<${Loading} label="正在载入历史汇率" />` : !v ? html`<${Note}>${q.from === q.to ? '请选两种不同的货币。' : '样本里没有这两种货币的历史汇率。'}<//>` : html`<${LineChart} height=${270} x=${h.t.slice(cut)} xType="date" yFmt=${show} series=${[{ name: `1 ${q.from} 折 ${q.to}`, values: v }]} refs=${[{ y: rate, label: '参考' }]} />`}
    <//>
    <${Panel} title="交叉汇率" sub="每行 1 单位折合各列货币">
      <${Table} rows=${list} rowKey=${c => c.code} columns=${[{ key: 'name', label: '货币', render: c => html`<span class="nowrap"><strong>${c.code}</strong> <small class="muted">${c.name}</small></span>` }, ...list.map(t => ({ key: t.code, label: t.code, align: 'r', render: c => (c.code === t.code ? html`<span class="muted">1</span>` : show(fx.rate(c.code, t.code))) }))]} />
    <//>`;
}
