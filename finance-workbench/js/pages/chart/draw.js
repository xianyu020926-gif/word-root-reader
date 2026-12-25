// 画线：每个标的一块画板，几个画面共用。撤销与重做在这里管，存盘延迟半秒。
import { html, useCallback, useEffect, useRef, useState } from '../../vendor/preact.js';
import { store, useCollection } from '../../core/store.js';
import { IconButton, toast, useSize } from '../../ui/kit.js';
import { TOOLS } from '../../charts/kline.js';

const boards = new Map();

// 图表引擎拖动时会改动画线对象，所以历史和存盘都用 JSON 快照
class Board {
  items = [];
  snap = '[]';
  past = [];
  future = [];
  subs = new Set();
  timer = 0;
  constructor(symbol) {
    this.symbol = symbol;
    this.adopt(store.get('drawings', symbol)?.items);
  }
  adopt(saved) {
    this.saved = saved;
    const snap = JSON.stringify(saved ?? []);
    if (snap === this.snap) return;
    Object.assign(this, { snap, items: JSON.parse(snap), past: [], future: [] });
  }
  show(snap, items = JSON.parse(snap)) {
    Object.assign(this, { snap, items });
    this.subs.forEach(f => f());
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
  }
  set(items) {
    this.past = [...this.past.slice(-99), this.snap];
    this.future = [];
    this.show(JSON.stringify(items), items);
  }
  undo() {
    if (!this.past.length) return;
    this.future.push(this.snap);
    this.show(this.past.pop());
  }
  redo() {
    if (!this.future.length) return;
    this.past.push(this.snap);
    this.show(this.future.pop());
  }
  revert() { this.show(this.snap); }
  /** 换成 list，并给出可以撤销的提示 */
  removeTo(list) {
    const gone = this.items.filter(d => !list.some(x => x.id === d.id));
    this.set(list);
    toast(`已删除 ${gone.length} 条画线`, { action: '撤销', onAction: () => this.set([...this.items, ...gone]) });
  }
  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = 0;
    if (this.items.length) store.put('drawings', { id: this.symbol, items: JSON.parse(this.snap) });
    else if (store.get('drawings', this.symbol)) store.remove('drawings', this.symbol);
  }
}

export function useBoard(symbol) {
  const [, bump] = useState(0);
  const redraw = useCallback(() => bump(n => n + 1), []);
  const saved = useCollection('drawings').find(d => d.id === symbol)?.items;
  if (!boards.has(symbol)) boards.set(symbol, new Board(symbol));
  const board = boards.get(symbol);
  if (!board.timer && saved !== board.saved) board.adopt(saved);
  useEffect(() => {
    board.subs.add(redraw);
    return () => {
      board.subs.delete(redraw);
      board.flush();
    };
  }, [board]);
  return board;
}

export function Rail({ board, tool, onTool, draw, setDraw }) {
  const box = useRef();
  const { h } = useSize(box);
  const flag = (key, icon, label) => html`<${IconButton} icon=${icon} label=${label} pressed=${!!draw[key]} onClick=${() => setDraw({ ...draw, [key]: !draw[key] })} />`;
  return html`<div class="kp-rail" ref=${box} role="group" aria-label="画线工具" style=${`--n:${h && h < 690 ? 2 : 1}`}>
    ${TOOLS.map(t => html`<${IconButton} key=${t.key} icon=${t.icon} label=${t.name} pressed=${tool === t.key} onClick=${() => onTool(tool === t.key ? null : t.key)} />`)}
    <hr />
    ${flag('magnet', 'magnet', '吸附到开高低收')}
    ${flag('keep', 'edit', '连续画，画完不退出工具')}
    ${flag('lock', 'lock', '锁定画线，防止误改')}
    ${flag('hide', 'eyeoff', '隐藏画线')}
    <hr />
    <${IconButton} icon="undo" label="撤销画线（Ctrl+Z）" disabled=${!board.past.length} onClick=${() => board.undo()} />
    <${IconButton} icon="redo" label="重做画线" disabled=${!board.future.length} onClick=${() => board.redo()} />
    <${IconButton} icon="trash" label="删除全部画线" disabled=${!board.items.length || draw.lock} onClick=${() => board.removeTo([])} />
  </div>`;
}
