// 行情、选股、对比三页共用：分帧计算、实时价格、行菜单、加入自选。
import { html, memo, useEffect, useMemo, useRef, useState } from '../../vendor/preact.js';
import { Button, Change, Field, Icon, Input, Select, openModal, toast } from '../../ui/kit.js';
import { market, useQuote } from '../../core/market.js';
import { store } from '../../core/store.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';

export const Price = memo(({ symbol }) => fmt.price(symbol, useQuote(symbol).price));
export const Pct = memo(({ symbol }) => html`<${Change} pct=${useQuote(symbol).pct} />`);
export const Move = ({ v }) => html`<${Change} plain pct=${v} />`;

/** 分帧跑完一组任务，每帧约 20ms，页面不卡。items 为 null 时不跑；run 返回空值的不收 */
export function useChunks(items, run, deps) {
  const [state, set] = useState({ done: false, progress: 0, out: [] });
  const fn = useRef(run);
  fn.current = run;
  useEffect(() => {
    let timer, i = 0;
    const out = [];
    const step = () => {
      const end = performance.now() + 20;
      while (i < items.length && performance.now() < end) {
        const r = fn.current(items[i++]);
        if (r) out.push(r);
      }
      set({ done: i >= items.length, progress: items.length ? i / items.length : 1, out });
      if (i < items.length) timer = setTimeout(step, 0);
    };
    if (items) {
      set({ done: false, progress: 0, out });
      timer = setTimeout(step, 0);
    } else set({ done: false, progress: 0, out });
    return () => clearTimeout(timer);
  }, deps);
  return state;
}

const warm = new Set();
/** 标的第一次用到时要现算几年日线，几十只一起会卡：先分帧算好，之后都走缓存 → [好了没有, 进度] */
export function useWarm(symbols, fund = false) {
  const key = s => s + (fund ? '+' : '');
  const cold = useMemo(() => symbols.filter(s => !warm.has(key(s))), [symbols.join(), fund]);
  const { done, progress } = useChunks(cold, s => {
    market.bars(s, '1d', { count: 2 });
    if (fund) market.fundamentals(s);
    warm.add(key(s));
  }, [cold]);
  return [done || !cold.length, progress];
}

/** 表头排序按钮：需要自己控制行顺序（如带展开行）的表格用 */
export const SortHead = ({ label, on, dir, onClick }) => html`<button type="button" onClick=${onClick}>${label}<${Icon} name=${on ? (dir === 'asc' ? 'up' : 'down') : 'sort'} size=${12} /></button>`;

export function symbolMenu(symbol, extra = []) {
  const i = market.get(symbol), sim = i?.source === 'sim', trade = sim && !['index', 'rate'].includes(i.type);
  return [
    { label: 'K 线图表', icon: 'candles', onClick: () => go('chart', { symbol }) },
    sim && i.type === 'stock' && { label: '公司研究', icon: 'building', onClick: () => go('company', { symbol }) },
    { label: '加入自选', icon: 'star', onClick: () => addToList([symbol]) },
    i?.type !== 'rate' && { label: '对比走势', icon: 'compare', onClick: () => go('compare', { symbol }) },
    i?.source !== 'history' && { label: '建预警', icon: 'bell', onClick: () => go('alerts', { action: 'new', symbol }) },
    trade && { label: '模拟买卖', icon: 'swap', onClick: () => go('paper', { symbol }) },
    { label: '记笔记', icon: 'note', onClick: () => go('notes', { action: 'new', symbol }) },
    ...extra,
  ];
}

const NEW = '+';
export function addToList(symbols, name = '') {
  function Add({ close }) {
    const lists = [...store.all('watchlists')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const [id, setId] = useState(lists[0]?.id ?? NEW);
    const [title, setTitle] = useState(name);
    const save = e => {
      e.preventDefault();
      close(); // 先关窗，提示条才会落在页面上
      const l = lists.find(x => x.id === id);
      if (l) {
        const before = l.symbols, fresh = symbols.filter(s => !before.includes(s));
        if (fresh.length) store.patch('watchlists', id, { symbols: [...before, ...fresh] });
        toast(fresh.length ? `已把 ${fresh.length} 个标的加入「${l.name}」` : `「${l.name}」里已经有了`, fresh.length ? { action: '撤销', onAction: () => store.patch('watchlists', id, { symbols: before }) } : {});
      } else {
        const made = store.put('watchlists', { name: title.trim(), symbols: [...symbols], order: lists.length });
        toast(`已新建清单「${made.name}」`, { action: '撤销', onAction: () => store.remove('watchlists', made.id) });
      }
    };
    return html`<form class="stack" onSubmit=${save}>
      <${Field} label="放进哪个清单"><${Select} value=${id} onChange=${setId} options=${[...lists.map(l => ({ value: l.id, label: `${l.name}（${l.symbols.length}）` })), { value: NEW, label: '新建清单' }]} /><//>
      ${id === NEW && html`<${Field} label="清单名称"><${Input} value=${title} onInput=${setTitle} placeholder="如：低估值观察" /><//>`}
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit" disabled=${id === NEW && !title.trim()}>加入 ${symbols.length} 个<//></div>
    </form>`;
  }
  openModal(Add, { title: '加入自选', width: 400 });
}
