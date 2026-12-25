// 预警中心：设置、监控进度、触发记录。检查逻辑在 core/alerts.js。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import {
  Badge, Button, Change, Check, DemoNote, Empty, Field, Input, Menu, Note, NumInput, Page, Panel, Seg, Select, Sym, SymbolPicker, Table, Tabs, openModal, toast, useLocal,
} from '../ui/kit.js';
import { store, useCollection } from '../core/store.js';
import { market, useQuote, useTick } from '../core/market.js';
import { INDICATOR_ALERTS, describe, evaluate } from '../core/alerts.js';
import { getSymbol } from '../core/router.js';
import { clamp, fmt } from '../core/format.js';

const showValue = (a, v) => (a.kind === 'price' ? fmt.price(a.symbol, v) : a.kind === 'pct' ? fmt.spct(v) : a.indicator === 'rsi' ? fmt.num(v, 1) : a.indicator === 'vol' ? `${fmt.num(v, 2)} 倍` : fmt.spct(v, 1));
// 距离统一成"还差多少"：价格用百分比，比率用百分点，RSI 和量比用数值
function gapOf(a, v) {
  const up = a.op === '>=' || a.op === 'crossUp';
  if (a.kind === 'price') return { gap: up ? a.value / v - 1 : 1 - a.value / v, text: x => fmt.pct(x) };
  const d = up ? a.value - v : v - a.value;
  if (a.kind === 'indicator' && a.indicator === 'rsi') return { gap: d / 100, text: () => fmt.num(d, 1) };
  if (a.kind === 'indicator' && a.indicator === 'vol') return { gap: d / 10, text: () => `${fmt.num(d, 2)} 倍` };
  return { gap: d, text: x => `${fmt.num(x * 100, 2)} 个百分点` };
}

const TEMPLATES = [
  { name: '突破今日最高', make: q => ({ kind: 'price', op: '>=', value: q.high }) },
  { name: '跌破今日最低', make: q => ({ kind: 'price', op: '<=', value: q.low }) },
  { name: '上涨 5%', make: q => ({ kind: 'price', op: '>=', value: q.price * 1.05 }) },
  { name: '下跌 5%', make: q => ({ kind: 'price', op: '<=', value: q.price * 0.95 }) },
  { name: '当日涨跌超 5%', make: () => ({ kind: 'pct', op: '>=', value: 0.05 }) },
  { name: '跌破 20 日线', make: () => ({ kind: 'indicator', indicator: 'ma20', op: '<=', value: 0 }) },
  { name: 'RSI 超卖', make: () => ({ kind: 'indicator', indicator: 'rsi', op: '<=', value: 30 }) },
  { name: 'RSI 超买', make: () => ({ kind: 'indicator', indicator: 'rsi', op: '>=', value: 70 }) },
  { name: '接近 52 周新高', make: () => ({ kind: 'indicator', indicator: 'high52', op: '>=', value: -0.02 }) },
];

export default function Alerts({ params }) {
  const alerts = useCollection('alerts');
  const log = useCollection('alertlog');
  const [tab, setTab] = useLocal('alerts.tab', 'watch');
  useEffect(() => {
    if (params.action === 'new') editAlert({ symbol: params.symbol, kind: params.kind, op: params.op, value: params.value });
  }, [params]);
  const unread = log.filter(x => !x.read).length;
  return html`<${Page} title="预警中心" desc="页面打开期间每 5 秒检查一次，关闭后不会检查。"
    actions=${html`<${Button} icon="star" onClick=${bulkAlert}>给整个自选建预警<//><${Button} kind="primary" icon="plus" onClick=${() => editAlert()}>新建预警<//>`}>
    <${DemoNote} names=${['alerts', 'alertlog']} />
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'watch', label: '监控', count: alerts.filter(a => a.active).length }, { id: 'log', label: '触发记录', count: unread || undefined }]} />
    ${tab === 'log' ? html`<${Log} log=${log} />` : html`<${WatchTable} alerts=${alerts} />`}
  <//>`;
}

/* ---------- 监控 ---------- */
function WatchTable({ alerts }) {
  useTick(2000);
  const rows = alerts.map(a => {
    const { value } = evaluate(a);
    const { gap, text } = gapOf(a, value);
    return { ...a, now: value, gap, gapText: text(gap), rank: a.active ? gap : 99 + gap };
  });
  if (!rows.length) return html`<${Empty} icon="bell" title="还没有预警" desc="价格、涨跌幅或技术指标到达你设的水平时，这里会提醒。" action=${html`<${Button} kind="primary" onClick=${() => editAlert()}>新建预警<//>`} />`;
  const toggle = a => store.patch('alerts', a.id, { active: !a.active, ...(a.active ? {} : { triggeredAt: null }) });
  return html`<${Table} rows=${rows} sort=${{ key: 'rank', dir: 'asc' }} columns=${[
    { key: 'symbol', label: '标的', sort: r => market.get(r.symbol)?.name ?? r.symbol, render: r => html`<${Sym} symbol=${r.symbol} />` },
    { key: 'rule', label: '条件', render: r => html`<span class="al-rule">${describe(r).replace(`${market.get(r.symbol)?.name ?? r.symbol} `, '')}</span>${r.note && html`<br /><small class="muted">${r.note}</small>`}` },
    { key: 'now', label: '现在', align: 'r', render: r => showValue(r, r.now) },
    { key: 'rank', label: '距离触发', align: 'r', sort: true, render: r => html`<${Gap} row=${r} />` },
    { key: 'state', label: '状态', hideSm: true, render: r => (r.active ? html`<${Badge} tone="teal">${r.repeat ? '重复提醒' : '监控中'}<//>` : r.triggeredAt ? html`<${Badge}>${fmt.ago(r.triggeredAt)}触发<//>` : html`<${Badge}>已暂停<//>`) },
    { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label="预警操作" items=${[
      { label: r.active ? '暂停' : '重新监控', icon: r.active ? 'pause' : 'play', onClick: () => toggle(r) },
      { label: '编辑', icon: 'edit', onClick: () => editAlert(r) },
      { label: '复制一份', icon: 'copy', onClick: () => editAlert({ ...r, id: undefined }) },
      { label: '删除', icon: 'trash', danger: true, onClick: () => toast('已删除预警', { action: '撤销', onAction: store.remove('alerts', r.id) }) },
    ]} />` },
  ]} />`;
}
function Gap({ row }) {
  if (!row.active) return html`<span class="muted">—</span>`;
  if (!Number.isFinite(row.gap)) return html`<span class="muted">数据不足</span>`;
  if (row.gap <= 0) return html`<${Badge} tone="warn">已满足<//>`;
  return html`<span class="al-gap"><i><b style=${`width:${clamp(100 - row.gap * 500, 4, 98)}%`}></b></i><span>${row.gapText}</span></span>`;
}

/* ---------- 触发记录 ---------- */
function Log({ log }) {
  const rows = useMemo(() => [...log].sort((a, b) => b.t - a.t), [log]);
  const [fresh] = useState(() => new Set(log.filter(x => !x.read).map(x => x.id)));
  useEffect(() => {
    const unread = log.filter(x => !x.read && !x.demo);
    if (unread.length) store.putMany('alertlog', unread.map(x => ({ ...x, read: true })));
  }, [log]);
  return html`<${Panel} title="触发记录" sub="最多保留 200 条" actions=${rows.length > 0 && html`<${Button} size="sm" onClick=${() => toast('已清空记录', { action: '撤销', onAction: store.remove('alertlog', rows.map(x => x.id)) })}>清空<//>`}>
    <${Table} rows=${rows} empty="还没有触发过。" columns=${[
      { key: 't', label: '时间', render: r => html`<span class="nowrap">${fmt.dt(r.t)}</span>${fresh.has(r.id) && html` <${Badge} tone="warn">新<//>`}` },
      { key: 'text', label: '内容' },
      { key: 'then', label: '触发后至今', align: 'r', hideSm: true, render: r => html`<${Since} row=${r} />` },
      { key: 's', label: '', align: 'r', render: r => html`<${Sym} symbol=${r.symbol} sub="看走势" />` },
    ]} />
  <//>`;
}
// 触发那天的收盘价到现在的变化，方便回头检验预警有没有用
function Since({ row }) {
  const q = useQuote(row.symbol);
  const base = useMemo(() => market.bars(row.symbol, '1d', { count: 260 }).filter(b => b.t <= row.t).pop()?.c, [row.id]);
  return base ? html`<${Change} pct=${q.price / base - 1} />` : '—';
}

/* ---------- 编辑 ---------- */
export function editAlert(preset = {}) {
  openModal(({ close }) => html`<${Form} preset=${preset} close=${close} />`, { title: preset.id ? '编辑预警' : '新建预警', width: 600 });
}
function Form({ preset, close }) {
  const [v, set] = useState(() => {
    const symbol = preset.symbol ?? getSymbol();
    return { symbol, kind: 'price', op: '>=', indicator: 'rsi', repeat: false, note: '', active: true, ...Object.fromEntries(Object.entries(preset).filter(([, x]) => x !== undefined)), value: preset.value ?? market.quote(symbol).price };
  });
  const put = patch => set(x => ({ ...x, ...patch }));
  const q = useQuote(v.symbol);
  const { value: now, hit } = evaluate(v);
  const plain = v.kind === 'price' || (v.kind === 'indicator' && ['rsi', 'vol'].includes(v.indicator));
  const { gap, text } = gapOf(v, now);
  const setKind = kind => put({ kind, value: kind === 'price' ? q.price : kind === 'pct' ? 0.05 : v.indicator === 'rsi' ? 30 : 0, op: kind === 'indicator' ? '<=' : '>=' });
  const setInd = indicator => put({ indicator, value: { rsi: 30, vol: 2, high52: -0.1 }[indicator] ?? 0, op: indicator === 'vol' ? '>=' : '<=' });
  const dp = market.get(v.symbol)?.dp ?? 2;
  const save = e => {
    e.preventDefault();
    if (!Number.isFinite(v.value)) return;
    const { now: _n, gap: _g, gapText: _t, rank: _r, demo: _d, ...rest } = v;
    store.put('alerts', { ...rest, active: true, triggeredAt: null });
    toast(preset.id ? '预警已更新' : '预警已建立');
    close();
  };
  return html`<form class="stack" onSubmit=${save}>
    <${Field} label="标的"><${SymbolPicker} value=${v.symbol} onChange=${symbol => put({ symbol, value: v.kind === 'price' ? market.quote(symbol).price : v.value })} /><//>
    <div class="al-tpl" role="group" aria-label="常用条件">${TEMPLATES.map(t => html`<button key=${t.name} type="button" onClick=${() => { const x = t.make(q); put({ ...x, value: x.kind === 'price' ? +x.value.toFixed(dp) : x.value }); }}>${t.name}</button>`)}</div>
    <div class="form">
      <${Field} label="看什么"><${Select} value=${v.kind} onChange=${setKind} options=${[{ value: 'price', label: '价格' }, { value: 'pct', label: '当日涨跌幅' }, { value: 'indicator', label: '技术指标' }]} /><//>
      ${v.kind === 'indicator' && html`<${Field} label="指标" hint=${INDICATOR_ALERTS.find(i => i.key === v.indicator)?.desc}><${Select} value=${v.indicator} onChange=${setInd} options=${INDICATOR_ALERTS.map(i => ({ value: i.key, label: i.name }))} /><//>`}
      <${Field} label="方向"><${Seg} value=${v.op === 'crossUp' ? '>=' : v.op === 'crossDown' ? '<=' : v.op} onChange=${op => put({ op })} items=${[{ id: '>=', label: '达到或高于' }, { id: '<=', label: '达到或低于' }]} /><//>
      <${Field} label="数值"><${NumInput} value=${v.value} onChange=${value => put({ value })} pct=${!plain} dp=${v.kind === 'price' ? dp : undefined} step=${v.kind === 'price' ? 10 ** -dp : undefined} suffix=${v.kind === 'price' ? market.get(v.symbol)?.currency : v.indicator === 'vol' && v.kind === 'indicator' ? '倍' : undefined} /><//>
    </div>
    <p class="al-now">现在 <strong class="tnum">${showValue(v, now)}</strong>${Number.isFinite(gap) && (hit ? '，条件已经满足，保存后会马上提醒一次。' : `，还差 ${text(gap)}。`)}</p>
    <${Field} label="备注"><${Input} value=${v.note} onInput=${note => put({ note })} placeholder="触发时要做什么" maxlength="120" /><//>
    <${Check} checked=${v.repeat} onChange=${repeat => put({ repeat })} label="触发后继续监控，离开再回来时重新提醒" />
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit" disabled=${!Number.isFinite(v.value)}>${preset.id ? '保存修改' : '开始监控'}<//></div>
  </form>`;
}

function bulkAlert() {
  function Bulk({ close }) {
    const lists = store.all('watchlists');
    const [id, setId] = useState(lists[0]?.id);
    const [up, setUp] = useState(0.05);
    const [down, setDown] = useState(0.05);
    const list = lists.find(l => l.id === id);
    if (!lists.length) return html`<${Note}>还没有自选清单，先到「自选」里建一个。<//>`;
    const n = list.symbols.length * ((up > 0 ? 1 : 0) + (down > 0 ? 1 : 0));
    return html`<div class="stack">
      <${Field} label="自选清单"><${Select} value=${id} onChange=${setId} options=${lists.map(l => ({ value: l.id, label: `${l.name}（${l.symbols.length}）` }))} /><//>
      <div class="form"><${Field} label="比现价高"><${NumInput} pct value=${up} min=${0} max=${5} onChange=${setUp} /><//><${Field} label="比现价低"><${NumInput} pct value=${down} min=${0} max=${0.99} onChange=${setDown} /><//></div>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!n} onClick=${() => {
        const items = list.symbols.flatMap(symbol => {
          const { price } = market.quote(symbol);
          const dp = market.get(symbol)?.dp ?? 2;
          const one = (op, k) => ({ symbol, kind: 'price', op, value: +(price * k).toFixed(dp), active: true, repeat: false, triggeredAt: null, note: '' });
          return Number.isFinite(price) ? [up > 0 && one('>=', 1 + up), down > 0 && one('<=', 1 - down)].filter(Boolean) : [];
        });
        const made = store.putMany('alerts', items);
        toast(`已建立 ${made.length} 个预警`, { action: '撤销', onAction: () => store.remove('alerts', made.map(x => x.id)) });
        close();
      }}>建立 ${n} 个预警<//></div>
    </div>`;
  }
  openModal(Bulk, { title: '给整个自选建预警', width: 460 });
}
