// K 线图表
import { html, useCallback, useEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import { Button, Change, cx, IconButton, Menu, Seg, Select, SourceTag, SymbolPicker, toast, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { market, useHistory, useQuote } from '../core/market.js';
import { store, useCollection, useDoc } from '../core/store.js';
import { go, useSymbol } from '../core/router.js';
import { dir, fmt, uid } from '../core/format.js';
import { editAlert } from './alerts.js';
import { countSince, normalizeView, rangeInterval, RANGES, rangeStart, TYPES } from '../lib/chart.js';
import { closeOnly, effective, forgetBars, intervalsOf, Pane, useBars } from './chart/pane.js';
import { Rail, useBoard } from './chart/draw.js';
import { editCompare, TemplateMenu } from './chart/studies.js';
import { AI_PROMPT, chartSummary, saveCsv, savePng } from './chart/share.js';
import { Side } from './chart/side.js';

function Quote({ symbol }) {
  const q = useQuote(symbol);
  const p = x => fmt.price(symbol, x);
  const cells = [['开', p(q.open), dir(q.open - q.prevClose)], ['高', p(q.high), dir(q.high - q.prevClose)], ['低', p(q.low), dir(q.low - q.prevClose)], q.volume > 0 && ['量', fmt.compact(q.volume)], q.volume > 0 && ['额', fmt.compact(q.turnover)]];
  return html`<div class="kp-q"><b class=${dir(q.change)}>${p(q.price)}</b><${Change} value=${q.change} pct=${q.pct} dp=${market.get(symbol)?.dp ?? 2} /></div>
    ${!closeOnly(symbol) && html`<dl class="kp-cells">${cells.filter(Boolean).map(([k, v, c]) => html`<div key=${k}><dt>${k}</dt><dd class=${c}>${v}</dd></div>`)}</dl>`}`;
}

function useWatchlist() {
  const lists = [...useCollection('watchlists')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const [id] = useLocal('watch.list', null);
  return lists.find(l => l.id === id) ?? lists[0];
}

export default function Chart() {
  useHistory();
  const [symbol, setSymbol] = useSymbol();
  const [doc, set] = useDoc('chart', {});
  const saved = JSON.stringify(doc);
  const view = useMemo(() => normalizeView(doc), [saved]);
  const [side, setSide] = useLocal('chart.side', true);
  const [tab, setTab] = useLocal('chart.tab', 'book');
  const [rail, setRail] = useLocal('chart.rail', innerWidth > 1060);
  const [draw, setDraw] = useLocal('chart.draw', { magnet: false, keep: false, lock: false, hide: false });
  const [tool, setTool] = useState(null);
  const [full, setFull] = useState(false);
  const [ranges, setRanges] = useState({});
  const apis = useRef([0, 1, 2, 3].map(() => ({ current: null }))).current;
  const bus = useRef(new Set()).current;
  const watch = useWatchlist();

  const active = Math.min(view.active, view.grid === 1 ? 3 : view.grid - 1);
  const inst = market.get(symbol);
  const interval = effective(symbol, view.panes[active].interval);
  const bars = useBars(symbol, interval);
  const board = useBoard(symbol);
  const lineOnly = closeOnly(symbol);
  useEffect(() => forgetBars, []);

  /* ---------- 画面 ---------- */
  const setPane = part => set({ panes: view.panes.map((p, i) => (i === active ? { ...p, ...part } : p)) });
  const pickInterval = id => {
    setPane({ interval: id });
    setRanges(r => ({ ...r, [active]: null }));
  };
  const pickRange = id => {
    const daily = market.bars(symbol, '1d');
    if (!daily.length) return;
    const next = rangeInterval(countSince(daily, rangeStart(id, daily[daily.length - 1].t)), interval);
    if (next !== interval) setPane({ interval: next });
    setRanges(r => ({ ...r, [active]: { id } }));
  };
  const setGrid = n => {
    let panes = view.panes.map((p, i) => ({ ...p, symbol: i === active ? symbol : p.symbol ?? symbol })), at = active;
    if (n > 1 && at >= n) {
      panes = [panes[at], ...panes.filter((_, i) => i !== at)];
      at = 0;
    }
    set({ grid: n, panes, active: at });
  };
  const activate = k => {
    const panes = view.panes.map((p, i) => (i === active ? { ...p, symbol } : p));
    set({ active: k, panes });
    if (!view.syncSymbol && panes[k].symbol && panes[k].symbol !== symbol) setSymbol(panes[k].symbol);
  };
  const live = useRef({});
  live.current = { active, sync: view.syncCross && view.grid > 1 };
  const onHover = useCallback((k, h) => {
    if (live.current.sync) apis.forEach((a, i) => { if (i !== k) a.current?.hover(h?.bar?.t ?? null); });
    if (k === live.current.active) bus.forEach(f => f(h?.index ?? null));
  }, []);

  /* ---------- 自选与画线 ---------- */
  const near = d => {
    const list = watch?.symbols ?? [], i = list.indexOf(symbol);
    return list.length ? list[i < 0 ? 0 : (i + d + list.length) % list.length] : null;
  };
  const step = d => { if (near(d)) setSymbol(near(d)); };
  const starred = !!watch?.symbols?.includes(symbol);
  const star = () => {
    if (!watch) store.put('watchlists', { id: uid('w'), name: '自选', symbols: [symbol], order: 0 });
    else store.patch('watchlists', watch.id, { symbols: starred ? watch.symbols.filter(s => s !== symbol) : [...watch.symbols, symbol] });
    toast(`${starred ? '已移出' : '已加入'}「${watch?.name ?? '自选'}」`, watch && { action: '撤销', onAction: () => store.patch('watchlists', watch.id, { symbols: watch.symbols }) });
  };
  const pickTool = t => {
    setTool(t);
    if (t && draw.hide) setDraw({ ...draw, hide: false });
  };

  const keys = useRef();
  keys.current = e => {
    if (e.defaultPrevented || e.target.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('.dlg-host')) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() !== 'z') return;
      if (e.shiftKey) board.redo();
      else board.undo();
    } else if (e.altKey) return;
    else if (e.key === '[') step(-1);
    else if (e.key === ']') step(1);
    else if (e.key.toLowerCase() === 'f') setFull(!full);
    else if (e.key === 'Escape' && full) setFull(false);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = e => keys.current(e);
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const nameOf = s => market.get(s)?.name ?? s;
  const check = (label, on, onClick) => ({ label, icon: on ? 'check' : undefined, onClick });
  const chip = (label, on, onClick) => html`<button key=${label} type="button" class="kp-chip" aria-pressed=${on} onClick=${onClick}>${label}</button>`;
  const shown = view.grid === 1 ? [active] : [0, 1, 2, 3].slice(0, view.grid);
  const api = apis[active];
  return html`<div class=${cx('kp', side && 'side', rail && 'rail', full && 'full')}>
    <header class="kp-top">
      <h1 class="sr">K 线图表</h1>
      <div class="kp-sym">
        <${IconButton} icon="left" label=${near(-1) ? `上一个自选：${nameOf(near(-1))}` : '上一个自选'} disabled=${!near(-1)} onClick=${() => step(-1)} />
        <${SymbolPicker} value=${symbol} onChange=${setSymbol} history label="换一个标的" />
        <${IconButton} icon="right" label=${near(1) ? `下一个自选：${nameOf(near(1))}` : '下一个自选'} disabled=${!near(1)} onClick=${() => step(1)} />
        <${SourceTag} source=${inst?.source} />
      </div>
      <${Quote} symbol=${symbol} />
      <div class="kp-acts">
        <${IconButton} icon="star" label=${starred ? `移出「${watch.name}」` : '加入自选'} pressed=${starred} onClick=${star} />
        <${Button} icon="bell" title="建预警" onClick=${() => editAlert({ symbol, kind: 'price', op: '>=', value: market.quote(symbol).price })}>建预警<//>
        <${Button} icon="swap" title="模拟买卖" onClick=${() => go('paper', { symbol })}>模拟买卖<//>
        ${inst?.type === 'stock' && inst.source === 'sim' && html`<${Button} icon="building" title="公司研究" onClick=${() => go('company', { symbol })}>公司研究<//>`}
      </div>
    </header>
    <div class="kp-bar">
      <${Seg} label="周期" items=${intervalsOf(symbol)} value=${interval} onChange=${pickInterval} />
      <${Select} label="图形" value=${lineOnly && view.type !== 'area' ? 'line' : view.type} options=${lineOnly ? TYPES.filter(t => t.value === 'line' || t.value === 'area') : TYPES} onChange=${type => set({ type })} />
      <${Button} kind="ghost" size="sm" icon="sliders" onClick=${() => { setSide(true); setTab('study'); }}>指标<//>
      <${Button} kind="ghost" size="sm" icon="compare" onClick=${() => editCompare(symbol)}>对比${view.compare.length ? ` ${view.compare.length}` : ''}<//>
      <${TemplateMenu} view=${view} set=${set} />
      <${Menu} label=${{ 1: '单图', 2: '双图', 4: '四图' }[view.grid]} icon="grid" size="sm" items=${[
        check('单图', view.grid === 1, () => setGrid(1)), check('双图', view.grid === 2, () => setGrid(2)), check('四图', view.grid === 4, () => setGrid(4)),
        view.grid > 1 && check('十字线同步', view.syncCross, () => set({ syncCross: !view.syncCross })), view.grid > 1 && check('标的同步', view.syncSymbol, () => set({ syncSymbol: !view.syncSymbol })),
      ]} />
      <span class="kp-gap"></span>
      ${bars.length > 1 && html`<${AskAI} title="解读走势" kind="ghost" prompt=${AI_PROMPT} data=${() => chartSummary({ symbol, interval, bars, view })} />
      <${Menu} label="导出" icon="download" size="sm" items=${[{ label: '导出图片（PNG）', icon: 'chart', onClick: () => savePng(api.current, symbol, interval) }, { label: '导出看得见的 K 线（CSV）', icon: 'table', onClick: () => saveCsv(api.current, bars, symbol, interval) }]} />`}
      <${IconButton} icon="edit" label=${rail ? '收起画线工具' : '打开画线工具'} pressed=${rail} onClick=${() => setRail(!rail)} />
      <${IconButton} icon="table" label=${side ? '收起侧栏' : '打开侧栏'} pressed=${side} onClick=${() => setSide(!side)} />
      <${IconButton} icon=${full ? 'shrink' : 'expand'} label=${full ? '退出全屏（F）' : '全屏（F）'} onClick=${() => setFull(!full)} />
    </div>
    <div class="kp-body">
      <${Rail} board=${board} tool=${tool} onTool=${pickTool} draw=${draw} setDraw=${setDraw} />
      <div class=${`kp-panes g${view.grid}`}>${shown.map(k => html`<${Pane} key=${k} index=${k} active=${k === active} view=${view} range=${ranges[k]} draw=${draw} tool=${tool} onTool=${setTool}
        symbol=${k === active || view.syncSymbol ? symbol : view.panes[k].symbol ?? symbol} interval=${view.panes[k].interval} onActivate=${() => activate(k)} onHover=${onHover} apiRef=${apis[k]} />`)}</div>
      ${side && html`<${Side} tab=${tab} onTab=${setTab} symbol=${symbol} interval=${interval} view=${view} set=${set} bus=${bus} api=${api} />`}
    </div>
    <footer class="kp-foot">
      <span role="group" aria-label="时间范围">${RANGES.map(r => chip(r.label, ranges[active]?.id === r.id, () => pickRange(r.id)))}</span>
      <span role="group" aria-label="显示">${chip('对数坐标', view.log, () => set({ log: !view.log }))}${chip('成交点', view.trades, () => set({ trades: !view.trades }))}${chip('预警线', view.alerts, () => set({ alerts: !view.alerts }))}</span>
      <span class="muted">${inst?.source === 'history' ? `真实历史，${inst.from} 至 ${inst.to}` : inst?.source === 'sim' ? '价格由模拟市场生成，不是真实行情' : ''}</span>
    </footer>
  </div>`;
}
