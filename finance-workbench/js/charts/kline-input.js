// 手势与键盘：把鼠标、触屏、滚轮、键盘事件翻译成对图表的操作。
import { clamp, fmt, barText } from './kline-scale.js';
import { toolOf, translate, reshape } from './kline-tools.js';
import { MAIN, OVER } from './kline-draw.js';

const HOLD = 320; // 长按多少毫秒出现十字光标
const CURSOR = { plot: 'crosshair', axis: 'ns-resize', time: 'ew-resize', sep: 'row-resize', line: 'ns-resize', drawing: 'move', none: 'default' };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class Input {
  constructor(chart) {
    this.chart = chart;
    this.host = chart.host;
    this.touch = false; // 最近一次操作是不是手指
    this.fingers = new Map();
    this.press = null; // 按着的指针 {id, from, hit, touch, act}，act = {move, end}，动起来才有
    this.pinch = null;
    this.tapAt = null; // 上一次轻点，用来识别双击
    this.drewAt = 0;
    this.off = new AbortController();
    const on = (type, fn, opts) => this.host.addEventListener(type, fn, { signal: this.off.signal, ...opts });
    on('pointerdown', (e) => this.#down(e));
    on('pointermove', (e) => this.#move(e));
    on('pointerup', (e) => this.#up(e, false));
    on('pointercancel', (e) => this.#up(e, true));
    on('pointerleave', (e) => { if (e.pointerType !== 'touch' && !this.press) this.#leave(); });
    on('dblclick', (e) => { if (!this.touch) this.#double(this.#at(e)); });
    on('wheel', (e) => this.#wheel(e), { passive: false });
    // 长按看价、拖线、画线时不让页面跟着滚；普通横向平移交给 touch-action
    on('touchmove', (e) => { if ((this.pinch || (this.press?.act && !this.press.act.pan)) && e.cancelable) e.preventDefault(); }, { passive: false });
    on('contextmenu', (e) => { if (this.touch) e.preventDefault(); });
    on('keydown', (e) => this.#key(e));
    // 焦点框只给键盘用户看，点按得到的焦点不画
    on('focus', () => this.host.classList.toggle('kl-keys', !this.pointing));
    on('blur', () => { if (chart.cross?.src === 'key') chart.setCross(null); });
  }

  destroy() {
    this.off.abort();
    clearTimeout(this.press?.timer);
    this.press = this.pinch = null;
  }

  /** 事件位置 → 图内坐标，页面被 CSS 缩放时也对得上 */
  #at(e) {
    const r = this.host.getBoundingClientRect();
    const k = r.width ? this.host.offsetWidth / r.width : 1;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, shift: e.shiftKey };
  }

  #cursor(hit, grabbing) {
    this.host.style.cursor = grabbing ? 'grabbing' : hit.part === 'body' ? 'pointer' : CURSOR[hit.kind];
  }

  /* ---------- 指针 ---------- */

  #down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { chart } = this;
    const p = this.#at(e);
    this.touch = e.pointerType === 'touch';
    this.pointing = true;
    this.host.focus({ preventScroll: true });
    this.pointing = false;
    this.host.classList.remove('kl-keys');
    if (this.touch) {
      this.fingers.set(e.pointerId, p);
      if (this.fingers.size === 2) this.#startPinch();
      if (this.fingers.size >= 2) return;
    }
    const hit = chart.hit(p.x, p.y, this.touch ? 14 : 5);
    if (hit.kind === 'none') return;
    if (!this.touch) this.host.setPointerCapture(e.pointerId);
    const press = (this.press = { id: e.pointerId, from: p, hit, touch: this.touch, act: null });
    if (chart.o.tool && hit.kind === 'plot' && hit.pane.id === 'main') press.act = this.#draw(p);
    else if (this.touch) press.timer = setTimeout(() => this.#hold(), HOLD);
  }

  #move(e) {
    const { press, chart } = this;
    const p = this.#at(e);
    if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, p);
    if (this.pinch) {
      this.#movePinch();
      return;
    }
    if (!press) {
      if (e.pointerType !== 'touch') this.#hover(p);
      return;
    }
    if (e.pointerId !== press.id) return;
    if (!press.act) {
      if (dist(p, press.from) < (press.touch ? 8 : 3)) return;
      clearTimeout(press.timer);
      press.act = this.#begin(press);
      if (press.act.pan) this.#cursor(press.hit, true);
    }
    press.act.move(p);
    if (!press.touch && !press.act.quiet) chart.cross = { x: p.x, y: p.y, src: 'mouse' };
  }

  #up(e, cancelled) {
    this.fingers.delete(e.pointerId);
    if (this.pinch) {
      if (this.fingers.size < 2) this.pinch = null;
      return;
    }
    const { press } = this;
    if (!press || e.pointerId !== press.id) return;
    this.press = null;
    clearTimeout(press.timer);
    const p = this.#at(e);
    if (press.act) press.act.end?.(p, cancelled);
    else if (!cancelled) this.#tap(press, p);
    if (!press.touch) this.#hover(p);
  }

  #leave() {
    this.chart.hovered = null;
    this.chart.sepAt = 0;
    this.chart.setCross(null);
  }

  #hover(p) {
    const { chart } = this;
    const f = chart.frame;
    if (!f || p.x < 0 || p.y < 0 || p.x >= f.w || p.y >= f.h) {
      this.#leave();
      return;
    }
    const hit = chart.hit(p.x, p.y);
    chart.hovered = hit.kind === 'drawing' ? hit.id : null;
    chart.sepAt = hit.kind === 'sep' ? hit.k : 0;
    if (chart.pending?.points.length) chart.pending.cur = this.#anchor(p);
    chart.setCross(p.x < f.plotW && p.y < f.plotH ? { x: p.x, y: p.y, src: 'mouse' } : null);
    this.#cursor(hit);
  }

  /** 没有拖动的按下与抬起 */
  #tap(press, p) {
    const { chart, tapAt } = this;
    const now = performance.now();
    this.tapAt = { ...p, now };
    if (press.touch && tapAt && now - tapAt.now < 320 && dist(p, tapAt) < 28) {
      this.tapAt = null;
      this.#double(p);
      return;
    }
    if (press.hit.kind === 'drawing') {
      chart.select(press.hit.id);
      return;
    }
    const had = chart.selected;
    chart.select(null);
    if (press.touch && !had && press.hit.kind === 'plot') chart.setCross(chart.cross ? null : { x: p.x, y: p.y, src: 'touch' });
  }

  #double(p) {
    const { chart } = this;
    if (chart.o.tool || performance.now() - this.drewAt < 500) return;
    const hit = chart.hit(p.x, p.y, this.touch ? 14 : 5);
    if (hit.kind === 'axis' && hit.pane) chart.autoScale(hit.pane);
    else if (hit.kind === 'sep') chart.resetPanes();
    else if (hit.kind === 'drawing') chart.editText(hit.id);
    else if (hit.kind === 'plot' || hit.kind === 'time') {
      if (this.touch) chart.setCross(null);
      chart.reset();
    }
  }

  /** 长按：价格轴上变成拖动缩放，其余位置变成移动十字光标 */
  #hold() {
    const { press, chart } = this;
    if (!press || press.act) return;
    if (press.hit.kind === 'axis') press.act = this.#begin(press);
    else {
      press.act = { move: (q) => chart.setCross({ x: q.x, y: q.y, src: 'touch' }) };
      press.act.move(press.from);
    }
  }

  /* ---------- 拖动 ---------- */

  #begin({ hit, from, touch }) {
    const { chart } = this;
    const { vp } = chart;
    let last = from;
    const step = (fn) => (q) => {
      fn(q.x - last.x, q.y - last.y);
      last = q;
    };
    if (hit.kind === 'axis') {
      const { scale } = hit.pane;
      return { quiet: true, move: step((dx, dy) => {
        scale.zoom(Math.exp(dy * 0.006));
        chart.invalidate(MAIN);
      }) };
    }
    if (hit.kind === 'time') return { quiet: true, move: step((dx) => chart.zoom(Math.exp(-dx * 0.005), vp.w)) };
    if (hit.kind === 'sep') return { quiet: true, ...this.#resize(hit.k, from) };
    if (hit.kind === 'line') return { quiet: true, ...this.#dragLine(hit.grip, from) };
    if (hit.kind === 'drawing') return this.#edit(hit, from);
    if (touch) chart.setCross(null);
    return { pan: true, move: step((dx, dy) => {
      vp.pan(dx);
      if (!touch && hit.pane?.scale.manual) hit.pane.scale.shift(dy); // 价格轴手动缩放后，纵向也能拖
      chart.touchView();
    }) };
  }

  #resize(k, from) {
    const { chart } = this;
    const { panes, plotH } = chart.frame;
    const hs = panes.map((p) => p.h);
    const min = (i) => Math.min(hs[i], i ? 40 : Math.max(80, plotH * 0.25));
    return { move: (q) => {
      const dy = clamp(q.y - from.y, min(k - 1) - hs[k - 1], hs[k] - min(k));
      panes.forEach((p, i) => { if (i) chart.share.set(p.id, (hs[i] + (i === k ? -dy : i === k - 1 ? dy : 0)) / plotH); });
      chart.invalidate(MAIN);
    } };
  }

  #dragLine(grip, from) {
    const { chart } = this;
    const pane = chart.frame.panes[0];
    const offset = grip.lineY == null ? 0 : grip.lineY - from.y;
    const emit = (price, done) => {
      const line = chart.o.lines.find((l, i) => (l.id ?? i) === grip.id) ?? grip.line; // 取最新一次渲染的回调
      line.onDrag?.(price, done);
    };
    chart.setCross(null);
    return {
      move: (q) => {
        const price = +pane.scale.p(clamp(q.y + offset, pane.top + 2, pane.bottom - 2)).toFixed(chart.dp);
        const first = !chart.dragLine;
        if (price === chart.dragLine?.price) return;
        chart.dragLine = { id: grip.id, line: grip.line, price };
        chart.invalidate(first ? MAIN : OVER); // 第一下要把主画布上的原线擦掉
        emit(price, false);
      },
      end: (q, cancelled) => {
        const price = cancelled ? grip.line.price : chart.dragLine?.price;
        chart.dragLine = null;
        chart.invalidate(MAIN);
        if (price != null) emit(price, true);
      },
    };
  }

  #edit(hit, from) {
    const { chart } = this;
    const d = chart.drawings.find((x) => x.id === hit.id);
    chart.select(hit.id);
    return {
      move: (q) => {
        chart.draft = hit.part === 'handle'
          ? reshape(d, hit.index, chart.snap(q.x, q.y))
          : translate(d, Math.round((q.x - from.x) / chart.vp.spacing), q.y - from.y, chart.projection());
        chart.invalidate(OVER);
      },
      end: (q, cancelled) => {
        const next = chart.draft;
        chart.draft = null;
        if (next && !cancelled) chart.commit(chart.drawings.map((x) => (x.id === next.id ? next : x)));
        else chart.invalidate(OVER);
      },
    };
  }

  /** 按住 Shift 时与上一点保持同价，方便画水平的线 */
  #anchor(p) {
    const { chart } = this;
    const q = chart.snap(p.x, clamp(p.y, 2, chart.frame.panes[0].bottom - 2));
    const prev = chart.pending?.points.at(-1);
    return p.shift && prev ? { ...q, p: prev.p } : q;
  }

  /** 画线：既可以逐点单击，也可以按住拖出前两点 */
  #draw(from) {
    const { chart } = this;
    const type = chart.o.tool;
    const need = toolOf(type)?.points ?? 0;
    const first = !chart.pending;
    const pen = (chart.pending ??= { type, points: [], cur: null });
    if (first && need > 1) pen.points.push(this.#anchor(from));
    let dragged = false;
    const move = (q) => {
      dragged ||= dist(q, from) > 5;
      pen.cur = this.#anchor(q);
      chart.invalidate(OVER);
    };
    move(from);
    return { move, end: (q, cancelled) => {
      if (chart.pending !== pen) return; // 中途换了工具
      if (cancelled) {
        if (first) chart.pending = null;
        chart.invalidate(OVER);
        return;
      }
      move(q);
      const prev = pen.points.at(-1);
      const repeat = prev && prev.t === pen.cur.t && prev.p === pen.cur.p;
      if (repeat || (first && need > 1 && !dragged)) return; // 只点了一下，等下一点
      pen.points.push(pen.cur);
      pen.cur = null;
      if (pen.points.length < need) return;
      this.drewAt = performance.now();
      chart.finish(type, pen.points);
    } };
  }

  /* ---------- 双指 ---------- */

  #startPinch() {
    const { chart } = this;
    clearTimeout(this.press?.timer);
    this.press?.act?.end?.(this.press.from, true);
    this.press = null;
    chart.setCross(null);
    this.pinch = this.#span();
  }

  #span() {
    const [a, b] = [...this.fingers.values()];
    return { x: (a.x + b.x) / 2, d: Math.max(20, dist(a, b)) };
  }

  #movePinch() {
    const { chart, pinch } = this;
    const now = this.#span();
    chart.vp.pan(now.x - pinch.x);
    chart.vp.zoomAt(now.x, now.d / pinch.d);
    chart.touchView();
    this.pinch = now;
  }

  /* ---------- 滚轮与键盘 ---------- */

  #wheel(e) {
    const { chart, host } = this;
    const zooming = e.ctrlKey || e.metaKey;
    if (chart.o.compact && !zooming && document.activeElement !== host) return; // 小图不抢页面滚动
    e.preventDefault();
    const p = this.#at(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 240 : 1;
    let dx = e.deltaX * unit, dy = clamp(e.deltaY * unit, -160, 160);
    if (e.shiftKey && !dx) [dx, dy] = [dy, 0];
    const hit = chart.hit(p.x, p.y);
    if (hit.kind === 'axis' && hit.pane && !zooming) {
      hit.pane.scale.zoom(Math.exp(dy * 0.001));
      chart.invalidate(MAIN);
    } else if (!zooming && Math.abs(dx) > Math.abs(dy)) {
      chart.vp.pan(-dx);
      chart.touchView();
    } else chart.zoom(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016)), Math.min(p.x, chart.vp.w));
  }

  #key(e) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.target !== this.host) return;
    const { chart } = this;
    const { vp } = chart;
    const pan = (dir) => {
      vp.pan(dir * vp.spacing * Math.max(1, Math.round(vp.span / 16)));
      chart.touchView();
    };
    const actions = {
      ArrowLeft: () => (e.shiftKey ? this.#walk(-1) : pan(1)),
      ArrowRight: () => (e.shiftKey ? this.#walk(1) : pan(-1)),
      '+': () => chart.zoom(1.25),
      '=': () => chart.zoom(1.25),
      '-': () => chart.zoom(0.8),
      _: () => chart.zoom(0.8),
      Home: () => chart.toEdge(false),
      End: () => chart.toEdge(true),
      0: () => chart.reset(),
      Delete: chart.selected && (() => chart.remove(chart.selected)),
      Backspace: chart.selected && (() => chart.remove(chart.selected)),
      Escape: this.#escape(),
    };
    const act = Object.hasOwn(actions, e.key) && actions[e.key];
    if (!act) return;
    this.host.classList.add('kl-keys');
    e.preventDefault();
    e.stopPropagation();
    act();
  }

  /** Esc 依次：放弃没画完的 → 退出工具 → 取消选中 → 收起十字光标；都没有时不拦截，留给外层弹窗 */
  #escape() {
    const { chart } = this;
    if (chart.o.tool) return () => chart.cancelTool();
    if (chart.selected) return () => chart.select(null);
    if (chart.cross) return () => chart.setCross(null);
    return null;
  }

  /** 键盘逐根移动十字光标，走到边上时画面跟着走，并朗读当前这根 */
  #walk(dir) {
    const { chart } = this;
    const { vp, bars, at, dp } = chart;
    if (!bars.length) return;
    const [a, b] = vp.inside();
    const i = clamp(at ? at.i + dir : b, 0, bars.length - 1);
    if (i < a || i > b) {
      vp.right += i < a ? i - a : i - b;
      vp.clamp();
      chart.touchView();
    }
    const bar = bars[i], prev = bars[i - 1];
    chart.setCross({ t: bar.t, src: 'key' });
    chart.live.textContent = `${barText(bar.t, chart.o.interval)}，收 ${fmt.num(bar.c, dp)}${prev ? `，${fmt.spct(bar.c / prev.c - 1)}` : ''}`;
  }
}
