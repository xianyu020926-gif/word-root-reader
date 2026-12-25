// 通用图表的公共零件：测宽、外框（图例和表格切换）、指针与键盘、提示框、坐标轴。
// 只给 basic.js 用；页面请从 basic.js 取组件。

import { html, useState, useRef, useEffect, useLayoutEffect } from '../vendor/preact.js';
import { estimateWidth, fixed, placeTip, tickFormat, tidyLabels } from './basic-math.js';

/* ---------- 测量 ---------- */

let family = 'sans-serif';
let ctx = null;
const widths = new Map();

/** 文字像素宽度。数字按等宽数字算，所以一律换成 0 再量 */
export function measure(text, size = 12, weight = 400) {
  const s = String(text ?? '').replace(/\d/g, '0');
  if (typeof document === 'undefined') return estimateWidth(s, size);
  const key = `${weight}|${size}|${s}`;
  let w = widths.get(key);
  if (w === undefined) {
    ctx ??= document.createElement('canvas').getContext('2d');
    if (!ctx) return estimateWidth(s, size);
    ctx.font = `${weight} ${size}px ${family}`;
    w = ctx.measureText(s).width;
    if (widths.size > 4000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

/** 元素内容区尺寸，随容器变化更新；未知时为 0。容器被隐藏时保留上次的值，网页字体到位后重量一次 */
export function useBox(ref) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const font = getComputedStyle(el).fontFamily;
    if (font && font !== family) {
      family = font;
      widths.clear();
    }
    const read = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      if (w > 0) setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    const refit = () => {
      widths.clear();
      setBox((b) => ({ ...b }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    document.fonts?.addEventListener?.('loadingdone', refit);
    return () => {
      ro.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', refit);
    };
  }, []);
  return box;
}

export const useWidth = (ref) => useBox(ref).w;

/* ---------- 图例 ---------- */

/** 图例和提示框里的颜色标记：line 短线、dash 虚线、dot 圆点、rect 方块 */
export function Key({ kind = 'rect', color }) {
  return html`<i class=${`ch-key ch-key-${kind}`} style=${`--k:${color}`} aria-hidden="true"></i>`;
}

export function Legend({ items }) {
  return html`
    <ul class="ch-legend">
      ${items.map((d, i) => html`<li key=${i}><${Key} kind=${d.kind} color=${d.color} /><span>${d.name}</span></li>`)}
    </ul>`;
}

/** 色阶图例：几个色块加两端数值 */
export function ScaleLegend({ fills, lo, mid, hi, label }) {
  return html`
    <div class="ch-scale">
      ${label && html`<span class="ch-scale-name">${label}</span>`}
      <span class="ch-num">${lo}</span>
      <span class="ch-scale-steps" aria-hidden="true">
        ${fills.map((f, i) => html`<i key=${i} style=${`background:${f}`}></i>`)}
      </span>
      <span class="ch-num">${hi}</span>
      ${mid && html`<span class="ch-scale-name">${mid}</span>`}
    </div>`;
}

/* ---------- 外框 ---------- */

const TableIcon = html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 3.5h12v9H2zM2 6.5h12M2 9.5h12M6.5 3.5v9" /></svg>`;
const ChartIcon = html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.5 2.5v11h11M4.5 10.5l3-3.5 2.5 2 3.5-4.5" /></svg>`;

const MAX_ROWS = 400;

/** 表格要显示哪些行：时间序列从最近的往回数，其他从头数。返回 {rows, note} */
export function pickRows(n, newestFirst, row) {
  const m = Math.min(n, MAX_ROWS);
  const rows = Array.from({ length: m }, (_, k) => row(newestFirst ? n - 1 - k : k));
  const note = n > m ? `仅显示${newestFirst ? '最近' : '前'} ${m} 行，共 ${fixed(n, 0)} 行` : '';
  return { rows, note };
}

function DataTable({ head, rows, note }) {
  return html`
    <div class="ch-table" role="region" aria-label="图表数据表格" tabindex="0">
      <table>
        <thead><tr>${head.map((t, i) => html`<th key=${i} scope="col">${t}</th>`)}</tr></thead>
        <tbody>
          ${rows.map((r, i) => html`
            <tr key=${i}>
              ${r.map((c, j) => (j ? html`<td key=${j}>${c}</td>` : html`<th key=${j} scope="row">${c}</th>`))}
            </tr>`)}
        </tbody>
      </table>
      ${note && html`<p>${note}</p>`}
    </div>`;
}

/**
 * 图表外框。height 是整张图的总高（含图例和横轴），宽度测出来之前就占好位。
 * auto(w) 给出时改为内容决定高度。foot 是图下方的说明（占比条的图例）。children 是 (w, h) => vnode。
 */
export function Frame({ kind, height = 260, auto, legend, foot, tableOf, toggle, empty, children }) {
  const body = useRef(null);
  const { w, h } = useBox(body);
  const [wantTable, setWantTable] = useState(false);
  const canTable = toggle !== false && !empty;
  const asTable = canTable && wantTable;
  const tall = auto ? Math.round(auto(w || 640)) : 0;
  const total = Math.round(height);
  let bodyStyle = `flex:1 0 ${Math.round(total * 0.6)}px`;
  if (auto) bodyStyle = asTable ? `max-height:${Math.max(tall, 240)}px` : `height:${tall}px`;

  let content = null;
  if (empty) content = html`<p class="ch-empty">暂无数据</p>`;
  else if (asTable) content = html`<${DataTable} ...${tableOf()} />`;
  else if (w > 0) content = children(w, auto ? tall : h);

  return html`
    <figure class=${`ch ch-${kind}${auto ? ' is-auto' : ''}${asTable ? ' is-table' : ''}`} style=${auto ? undefined : `min-height:${total}px`}>
      ${(legend || canTable) && html`
        <div class=${`ch-head${legend && !asTable ? '' : ' is-bare'}`}>
          ${!asTable && legend}
          ${canTable && html`
            <button type="button" class="ch-toggle" aria-pressed=${asTable} aria-label=${asTable ? '切换到图表' : '切换到表格'}
              title=${asTable ? '图表' : '表格'} onClick=${() => setWantTable(!asTable)}>
              ${asTable ? ChartIcon : TableIcon}
            </button>`}
        </div>`}
      <div class="ch-body" ref=${body} style=${bodyStyle}>${content}</div>
      ${!asTable && foot}
    </figure>`;
}

/* ---------- 提示框 ---------- */

function Tip({ host, x, y, touch, title, rows = [], note }) {
  const ref = useRef(null);
  const keyed = rows.some((r) => r.color);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = host.current?.getBoundingClientRect();
    if (!el || !box) return;
    // 祖先带 transform 时 fixed 的原点不在视口左上角，先归零量出实际原点再补偿
    el.style.transform = 'none';
    const r = el.getBoundingClientRect();
    const p = placeTip({
      ax: box.left + x, ay: box.top + y, w: r.width, h: r.height, touch,
      vw: document.documentElement.clientWidth, vh: window.innerHeight,
    });
    el.style.transform = `translate(${Math.round(p.x - r.left)}px, ${Math.round(p.y - r.top)}px)`;
  });
  return html`
    <div class="ch-tip" ref=${ref} aria-hidden="true">
      ${title && html`<div class="ch-tip-title">${title}</div>`}
      ${rows.length > 0 && html`
        <div class=${`ch-tip-rows${keyed ? '' : ' no-key'}`}>
          ${rows.map((r, i) => html`
            <div key=${i}>
              ${r.color ? html`<${Key} kind=${r.kind ?? 'line'} color=${r.color} />` : keyed && html`<i></i>`}
              <b>${r.value}</b>
              <span>${r.name}</span>
            </div>`)}
        </div>`}
      ${note && html`<div class="ch-tip-note">${note}</div>`}
    </div>`;
}

/** 键盘操作时朗读的文字：名称在前、数值在后；"3 个，占 1%"这种语序由 say 直接给出 */
const tipText = (t) => [t.title, ...(t.rows ?? []).map((r) => r.say ?? [r.name, r.value].filter(Boolean).join(' ')), t.note].filter(Boolean).join('，');

/* ---------- 绘图区：指针、触屏、键盘 ---------- */

const ARROWS = { ArrowLeft: [-1, 'x'], ArrowRight: [1, 'x'], ArrowUp: [-1, 'y'], ArrowDown: [1, 'y'] };

/**
 * hit(x,y) → 命中的下标或 -1；spot(i) → 该下标的锚点；tip(i) → {title, rows, note}
 * under/over(i) 画在图形下面/上面的悬停层；children 是静态图形，悬停时不重绘。
 * snap='x' 提示框横向吸附锚点，'both' 完全吸附，不传则跟着指针。
 * keys 是本图占用的方向键（'x' 左右、'y' 上下、'xy' 四向），其余方向键留给页面滚动。
 */
export function Plot({ w, h, label, count, hit, spot, tip, under, over, start = 0, step, keys = 'x', snap, onPick, children }) {
  const el = useRef(null);
  const [at, setAt] = useState(null);
  const i = at && at.i < count ? at.i : -1;
  const active = i >= 0;

  const locate = (e) => {
    const r = el.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return { i: hit(x, y), x, y, by: e.pointerType === 'touch' ? 'touch' : 'mouse' };
  };
  const point = (e) => {
    const next = locate(e);
    setAt(next.i >= 0 ? next : null);
  };

  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let next = null;
    if (e.key === 'Escape') {
      if (active) setAt(null);
      return;
    }
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = count - 1;
    else if (keys.includes(ARROWS[e.key]?.[1])) {
      if (!active) next = start;
      else if (step) next = step(i, e.key);
      else next = i + ARROWS[e.key][0] * (e.shiftKey ? 10 : 1);
    } else if ((e.key === 'Enter' || e.key === ' ') && onPick && active) {
      e.preventDefault();
      onPick(i);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    setAt({ i: Math.min(count - 1, Math.max(0, next)), by: 'key' });
  };

  useEffect(() => {
    if (!active) return undefined;
    const away = (e) => {
      if (!el.current?.contains(e.target)) setAt(null);
    };
    // 页面滚动时，指针触发的提示收起，键盘触发的重新定位
    const scrolled = () => setAt((a) => (a?.by === 'key' ? { ...a } : null));
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('scroll', scrolled, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('scroll', scrolled, { capture: true });
    };
  }, [active]);

  const info = active ? tip(i) : null;
  const pin = active ? spot(i) : null;
  const byKey = at?.by === 'key';

  return html`
    <div class=${`ch-plot${onPick ? ' can-pick' : ''}`} ref=${el} role="img" tabindex="0" aria-label=${label}
      onPointerMove=${point}
      onPointerDown=${(e) => e.pointerType === 'touch' && point(e)}
      onPointerLeave=${(e) => e.pointerType !== 'touch' && setAt(null)}
      onPointerCancel=${() => setAt(null)}
      onClick=${(e) => {
        const k = onPick ? locate(e).i : -1;
        if (k >= 0) onPick(k);
      }}
      onKeyDown=${onKeyDown}
      onFocus=${() => !at && el.current.matches(':focus-visible') && count > 0 && setAt({ i: start, by: 'key' })}
      onBlur=${() => setAt(null)}>
      <svg width=${w} height=${h} viewBox=${`0 0 ${w} ${h}`} aria-hidden="true">
        ${active && under?.(i)}
        ${children}
        ${active && over?.(i)}
      </svg>
      ${active && html`
        <${Tip} host=${el} touch=${at.by === 'touch'} ...${info}
          x=${byKey || snap ? pin.x : at.x} y=${byKey || snap === 'both' ? pin.y : at.y} />`}
    </div>
    <span class="ch-sr" aria-live="polite">${active && byKey ? tipText(info) : ''}</span>`;
}

/* ---------- 坐标轴 ---------- */

/** 一组刻度的文字；格式函数只收一个参数（fmt.pct 的第二个参数是小数位，不能传下标） */
export function axisLabels(ticks, fmt) {
  if (!fmt) return ticks.map(tickFormat(ticks));
  return tidyLabels(ticks.map((t) => String(fmt(t))));
}

export const crisp = (v) => Math.round(v) + 0.5;

/** 横向网格线和左侧刻度 */
export function yAxis({ ticks, labels, sy, x0, x1, strong }) {
  return ticks.map((t, i) => {
    const y = crisp(sy(t));
    return html`
      <g key=${`y${i}`}>
        <line class=${t === strong ? 'ch-base' : 'ch-grid'} x1=${x0} x2=${x1} y1=${y} y2=${y} />
        ${labels[i] && html`<text class="ch-t" x=${x0 - 8} y=${y} dy=".35em" text-anchor="end">${labels[i]}</text>`}
      </g>`;
  });
}

/** 横轴文字。marks: [{x 文字中心, at 刻度位置, text 或 lines, major}] */
export function xAxis({ marks, y, tick = true }) {
  return marks.map((m, i) => html`
    <g key=${`x${i}`}>
      ${tick && html`<line class="ch-base" x1=${crisp(m.at)} x2=${crisp(m.at)} y1=${y} y2=${y + 4} />`}
      ${(m.lines ?? [m.text]).map((t, k) => html`
        <text key=${k} class=${m.major ? 'ch-t ch-t-major' : 'ch-t'} x=${m.x} y=${y + 18 + k * 14} text-anchor="middle">${t}</text>`)}
    </g>`);
}
