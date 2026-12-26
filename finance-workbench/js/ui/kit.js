// 通用组件。页面只用这里的控件，保证外观、触屏尺寸和无障碍行为一致。
import {
  html, render, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from '../vendor/preact.js';
import { fmt, dir, pctDir, clamp, today } from '../core/format.js';
import { market, TYPE_NAME, useHistory } from '../core/market.js';
import { store, useCollection } from '../core/store.js';
import { go } from '../core/router.js';
import { ICONS } from './icons.js';

const cx = (...a) => a.filter(Boolean).join(' ');

/* ---------- 图标与按钮 ---------- */
export function Icon({ name, size = 18, class: c }) {
  return html`<svg class=${cx('ico', c)} viewBox="0 0 24 24" width=${size} height=${size} aria-hidden="true"><path d=${ICONS[name] ?? ''} /></svg>`;
}
export function Button({ kind = 'default', size, icon, onClick, disabled, type = 'button', title, children, class: c, pressed, ...rest }) {
  return html`<button type=${type} class=${cx('btn', `btn-${kind}`, size && `btn-${size}`, c)} onClick=${onClick} disabled=${disabled} title=${title} aria-pressed=${pressed} ...${rest}>
    ${icon && html`<${Icon} name=${icon} size=${size === 'sm' ? 15 : 17} />`}${children != null && children !== '' && html`<span>${children}</span>`}
  </button>`;
}
export function IconButton({ icon, label, onClick, pressed, disabled, size = 18, class: c, ...rest }) {
  return html`<button type="button" class=${cx('ibtn', c)} aria-label=${label} title=${label} aria-pressed=${pressed} disabled=${disabled} onClick=${onClick} ...${rest}><${Icon} name=${icon} size=${size} /></button>`;
}

/* ---------- 版式 ---------- */
export function Page({ title, desc, actions, children, class: c }) {
  return html`<div class=${cx('page', c)}>
    <header class="page-h">
      <div><h1>${title}</h1>${desc && html`<p>${desc}</p>`}</div>
      ${actions && html`<div class="page-a">${actions}</div>`}
    </header>
    ${children}
  </div>`;
}
export function Panel({ title, sub, actions, children, class: c, id }) {
  return html`<section class=${cx('panel', c)} id=${id}>
    ${(title || actions) && html`<header class="panel-h">
      <div>${title && html`<h2>${title}</h2>`}${sub && html`<p>${sub}</p>`}</div>
      ${actions && html`<div class="panel-a">${actions}</div>`}
    </header>`}
    ${children}
  </section>`;
}
export function Stats({ items, class: c }) {
  return html`<dl class=${cx('stats', c)}>${items.filter(Boolean).map(s => html`<div key=${s.label}>
    <dt>${s.label}</dt>
    <dd class=${s.dir && !s.delta ? s.dir : ''}>${s.value}</dd>
    ${s.delta != null && html`<dd class=${cx('stat-d', s.dir)}>${s.delta}</dd>`}
    ${s.hint && html`<dd class="stat-h">${s.hint}</dd>`}
  </div>`)}</dl>`;
}
export function KV({ items, cols = 2 }) {
  return html`<dl class="kv" style=${`--cols:${cols}`}>${items.filter(Boolean).map(([k, v]) => html`<div key=${k}><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

function useArrows(ids, value, onChange) {
  return e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = ids[(ids.indexOf(value) + step + ids.length) % ids.length];
    onChange(next);
    const box = e.currentTarget;
    requestAnimationFrame(() => box.querySelector('[aria-selected=true],[aria-checked=true]')?.focus());
  };
}
export function Tabs({ items, value, onChange, class: c }) {
  const box = useRef();
  useEffect(() => {
    const el = box.current?.querySelector('[aria-selected=true]');
    if (el && box.current.scrollWidth > box.current.clientWidth) box.current.scrollLeft = el.offsetLeft - 24;
  }, [value]);
  const onKey = useArrows(items.map(i => i.id), value, onChange);
  return html`<div class=${cx('tabs', c)} role="tablist" ref=${box} onKeyDown=${onKey}>${items.map(i => html`<button key=${i.id} type="button" role="tab" aria-selected=${i.id === value} tabindex=${i.id === value ? 0 : -1} onClick=${() => onChange(i.id)}>${i.label}${i.count != null && html`<i>${i.count}</i>`}</button>`)}</div>`;
}
const norm = items => items.map(i => (typeof i === 'object' ? { ...i, id: i.id ?? i.value } : { id: i, label: i }));
export function Seg({ items, value, onChange, label }) {
  const list = norm(items);
  const ctx = useContext(FieldLabel);
  const onKey = useArrows(list.map(i => i.id), value, onChange);
  return html`<div class="seg" role="radiogroup" aria-label=${label ?? ctx} onKeyDown=${onKey}>${list.map(i => html`<button key=${i.id} type="button" role="radio" aria-checked=${i.id === value} tabindex=${i.id === value ? 0 : -1} title=${i.title} onClick=${() => onChange(i.id)}>${i.label}</button>`)}</div>`;
}

/* ---------- 表单 ---------- */
const FieldLabel = createContext('');
export function Field({ label, hint, error, children, class: c }) {
  const ref = useRef();
  return html`<${FieldLabel.Provider} value=${label}><div class=${cx('field', c)} ref=${ref}>
    ${label && html`<span class="field-l" onClick=${() => ref.current.querySelector('input,select,textarea')?.focus()}>${label}</span>`}
    ${children}
    ${error ? html`<span class="field-e" role="alert">${error}</span>` : hint && html`<span class="field-h">${hint}</span>`}
  </div><//>`;
}
export function Input({ value, onInput, onEnter, label, class: c, type = 'text', inputRef, ...rest }) {
  const ctx = useContext(FieldLabel);
  return html`<input class=${cx('in', c)} type=${type} value=${value ?? ''} aria-label=${label ?? ctx} ref=${inputRef}
    onInput=${e => onInput?.(e.currentTarget.value)} onKeyDown=${e => { if (e.key === 'Enter' && !e.isComposing && onEnter) onEnter(e); }} ...${rest} />`;
}
export function Textarea({ value, onInput, label, rows = 4, class: c, ...rest }) {
  const ctx = useContext(FieldLabel);
  return html`<textarea class=${cx('in', c)} rows=${rows} aria-label=${label ?? ctx} value=${value ?? ''} onInput=${e => onInput?.(e.currentTarget.value)} ...${rest}></textarea>`;
}

const UNIT = { 万: 1e4, 亿: 1e8, k: 1e3, w: 1e4, m: 1e6, b: 1e9 };
/** 宽松解析：全角数字、千分位、货币符号、"1.2万" */
export function parseNum(raw) {
  const s = String(raw).trim().replace(/[０-９．－，％]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[,\s¥$€£%]/g, '').replace(/−/g, '-');
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([万亿kwmb]?)$/i.exec(s);
  return m ? +m[1] * (UNIT[m[2].toLowerCase()] ?? 1) : NaN;
}
export function NumInput({ value, onChange, min = -Infinity, max = Infinity, step, prefix, suffix, pct, dp, label, class: c, ...rest }) {
  const ctx = useContext(FieldLabel);
  const k = pct ? 100 : 1;
  const show = v => (Number.isFinite(v) ? String(+(v * k).toFixed(dp ?? (pct ? 4 : 8))) : '');
  const [text, setText] = useState(() => show(value));
  const [bad, setBad] = useState(false);
  const editing = useRef(false);
  useLayoutEffect(() => {
    if (!editing.current) {
      setText(show(value));
      setBad(false);
    }
  }, [value]);
  const push = raw => {
    setText(raw);
    if (!raw.trim()) {
      setBad(false);
      onChange(NaN);
      return;
    }
    const v = parseNum(raw) / k;
    const good = Number.isFinite(v) && v >= min && v <= max;
    setBad(!good);
    if (good) onChange(+v.toPrecision(14));
  };
  const nudge = d => {
    const s = (step ?? (pct ? 0.001 : 1)) * d;
    const base = Number.isFinite(value) ? value : 0;
    const v = clamp(+(base + s).toPrecision(12), min, max);
    setText(show(v));
    setBad(false);
    onChange(v);
  };
  return html`<span class=${cx('numin', bad && 'bad', c)}>
    ${prefix && html`<i>${prefix}</i>`}
    <input type="text" inputmode="decimal" autocomplete="off" value=${text} aria-label=${label ?? ctx} aria-invalid=${bad}
      onFocus=${() => { editing.current = true; }}
      onInput=${e => push(e.currentTarget.value)}
      onBlur=${() => {
        editing.current = false;
        const v = parseNum(text) / k;
        if (Number.isFinite(v) && (v < min || v > max)) {
          const fixed = clamp(v, min, max);
          onChange(fixed);
          setText(show(fixed));
        } else setText(show(value));
        setBad(false);
      }}
      onKeyDown=${e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          nudge((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
        }
      }} ...${rest} />
    ${(suffix || pct) && html`<i>${suffix ?? '%'}</i>`}
  </span>`;
}
export function Select({ value, onChange, options, label, class: c, ...rest }) {
  const ctx = useContext(FieldLabel);
  const list = options.map(o => (typeof o === 'object' ? o : { value: o, label: o }));
  const i = list.findIndex(o => o.value === value);
  return html`<span class=${cx('sel', c)}><select aria-label=${label ?? ctx} value=${String(i)} onChange=${e => onChange(list[+e.currentTarget.value].value)} ...${rest}>
    ${i < 0 && html`<option value="-1" disabled>请选择</option>`}
    ${list.map((o, k) => html`<option key=${k} value=${String(k)} selected=${k === i}>${o.label}</option>`)}
  </select><${Icon} name="down" size=${14} /></span>`;
}
export function DateInput({ value, onChange, label, ...rest }) {
  const ctx = useContext(FieldLabel);
  return html`<input class="in" type="date" value=${value ?? ''} aria-label=${label ?? ctx} onInput=${e => e.currentTarget.value && onChange(e.currentTarget.value)} ...${rest} />`;
}
export function Check({ checked, onChange, label, disabled }) {
  return html`<label class="check"><input type="checkbox" checked=${checked} disabled=${disabled} onChange=${e => onChange(e.currentTarget.checked)} /><span>${label}</span></label>`;
}
export function Switch({ checked, onChange, label, disabled }) {
  return html`<label class="switch"><input type="checkbox" role="switch" checked=${checked} disabled=${disabled} onChange=${e => onChange(e.currentTarget.checked)} /><b></b><span>${label}</span></label>`;
}
export function Slider({ value, onChange, min = 0, max = 1, step = 0.01, fmt: f = String, label }) {
  const ctx = useContext(FieldLabel);
  const p = clamp(((value - min) / (max - min)) * 100, 0, 100);
  return html`<span class="slider"><input type="range" min=${min} max=${max} step=${step} value=${value} style=${`--p:${p}%`} aria-label=${label ?? ctx} aria-valuetext=${f(value)} onInput=${e => onChange(+e.currentTarget.value)} /><output>${f(value)}</output></span>`;
}

/* ---------- 表格 ---------- */
export function Table({ columns, rows, rowKey, onRow, sort, empty = '暂无数据', max = 200, foot, stack, class: c }) {
  const [order, setOrder] = useState(sort ?? null);
  const [limit, setLimit] = useState(max);
  const cols = columns.filter(Boolean);
  const sorted = useMemo(() => {
    if (!order) return rows;
    const col = cols.find(x => x.key === order.key);
    if (!col) return rows;
    const get = typeof col.sort === 'function' ? col.sort : r => r[col.key];
    const s = order.dir === 'asc' ? 1 : -1;
    const blank = v => v == null || (typeof v === 'number' && !Number.isFinite(v));
    return rows.map((r, i) => [get(r), i, r]).sort((a, b) => {
      if (blank(a[0]) || blank(b[0])) return blank(a[0]) - blank(b[0]) || a[1] - b[1];
      const d = typeof a[0] === 'string' ? a[0].localeCompare(b[0], 'zh-CN') : a[0] - b[0];
      return d * s || a[1] - b[1];
    }).map(x => x[2]);
  }, [rows, order, columns]);
  const click = col => setOrder(o => (o?.key !== col.key ? { key: col.key, dir: col.align === 'r' ? 'desc' : 'asc' } : { key: col.key, dir: o.dir === 'desc' ? 'asc' : 'desc' }));
  const key = rowKey ?? ((r, i) => r.id ?? r.symbol ?? i);
  // 日期和短词不拆成两行
  const whole = x => typeof x === 'string' && x.length <= 10 && !/\s/.test(x);
  const cls = col => cx(col.align === 'r' && 'num', col.align === 'c' && 'c', col.hideSm && 'hide-sm', col.class);
  if (!rows.length) return typeof empty === 'string' ? html`<p class="tbl-empty">${empty}</p>` : empty;
  return html`<div class=${cx('tbl', stack && 'tbl-stack', sorted.length <= 300 && 'tbl-pin', c)}>
    <table>
      <thead><tr>${cols.map(col => html`<th key=${col.key} class=${cls(col)} style=${col.width ? `width:${typeof col.width === 'number' ? `${col.width}px` : col.width}` : undefined} aria-sort=${order?.key === col.key ? (order.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
        ${col.sort ? html`<button type="button" onClick=${() => click(col)}>${col.label}<${Icon} name=${order?.key === col.key ? (order.dir === 'asc' ? 'up' : 'down') : 'sort'} size=${12} /></button>` : col.label}
      </th>`)}</tr></thead>
      <tbody>${sorted.slice(0, limit).map((r, i) => html`<tr key=${key(r, i)} class=${onRow ? 'hit' : ''} tabindex=${onRow ? 0 : undefined}
        onClick=${onRow && (e => { if (!e.target.closest('button,a,input,select,label')) onRow(r); })}
        onKeyDown=${onRow && (e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); })}>
        ${cols.map(col => {
          const x = col.render ? col.render(r, i) : r[col.key];
          return html`<td key=${col.key} class=${cx(cls(col), whole(x) && 'nowrap')} data-l=${typeof col.label === 'string' ? col.label : undefined}>${stack && x != null && x !== '' && x !== false ? html`<span class="cell">${x}</span>` : x}</td>`;
        })}
      </tr>`)}</tbody>
      ${foot && html`<tfoot>${foot}</tfoot>`}
    </table>
    ${sorted.length > limit && html`<button type="button" class="tbl-more" onClick=${() => setLimit(limit + max)}>再显示 ${Math.min(max, sorted.length - limit)} 行（共 ${sorted.length}）</button>`}
  </div>`;
}

/* ---------- 行情小件 ---------- */
export function Change({ value, pct, dp = 2, plain, currency }) {
  const d = Number.isFinite(pct) ? pctDir(pct) : dir(value);
  const mark = plain || d === 'flat' ? '' : d === 'up' ? '▲' : '▼';
  return html`<span class=${cx('chg', d)}>${mark && html`<i aria-hidden="true">${mark}</i>`}${value !== undefined && html`<span>${currency ? fmt.smoney(value, currency) : fmt.signed(value, dp)}</span>`}${pct !== undefined && html`<span>${fmt.spct(pct)}</span>`}</span>`;
}
export function SourceTag({ source }) {
  const t = { sim: '模拟', history: '真实历史', manual: '手动', csv: '导入', ai: 'AI 检索', live: '公开行情', custom: '自定义' }[source];
  return t ? html`<span class=${cx('src', `src-${source}`)}>${t}</span>` : null;
}
export function Sym({ symbol, sub, to = 'chart', tag }) {
  const i = market.get(symbol);
  return html`<button type="button" class="sym" onClick=${() => go(to, { symbol })} title=${`打开 ${i?.name ?? symbol}`}>
    <span>${i?.name ?? symbol}${tag && html`<${SourceTag} source=${i?.source} />`}</span><small>${sub ?? symbol}</small>
  </button>`;
}

export function SymbolPicker({ value, onChange, types, multi, placeholder = '输入代码或名称', history: withHistory, label, autoFocus, exclude }) {
  const ctx = useContext(FieldLabel);
  if (withHistory) useHistory();
  useCollection('instruments');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef();
  const id = useId();
  const chosen = multi ? value ?? [] : [];
  const list = useMemo(() => {
    if (!open) return [];
    const skip = new Set([...chosen, ...(exclude ?? [])]);
    const s = q.trim().toLowerCase();
    const rank = i => (i.symbol.toLowerCase() === s ? 0 : i.symbol.toLowerCase().startsWith(s) ? 1 : i.name.toLowerCase().startsWith(s) ? 2 : 3);
    return market.list({ q, type: types }).filter(i => (withHistory || i.source !== 'history') && !skip.has(i.symbol)).sort((a, b) => rank(a) - rank(b)).slice(0, 40);
  }, [q, open, value, types]);
  const pick = i => {
    if (!i) return;
    onChange(multi ? [...chosen, i.symbol] : i.symbol);
    setQ('');
    setAt(0);
    if (!multi) {
      setOpen(false);
      box.current.querySelector('input').blur();
    }
  };
  useEffect(() => {
    if (!open) return;
    const off = e => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [open]);
  const cur = !multi && value ? market.get(value) : null;
  return html`<div class="picker" ref=${box}>
    <div class="picker-in">
      ${chosen.map(s => html`<span class="chip" key=${s}>${market.get(s)?.name ?? s}<button type="button" aria-label=${`移除 ${market.get(s)?.name ?? s}`} onClick=${() => onChange(chosen.filter(x => x !== s))}><${Icon} name="x" size=${12} /></button></span>`)}
      <input type="text" role="combobox" aria-expanded=${open} aria-controls=${id} aria-label=${label ?? ctx ?? '选择标的'} autocomplete="off" autofocus=${autoFocus}
        value=${open ? q : cur ? `${cur.name} ${cur.symbol}` : q} placeholder=${open && cur ? `${cur.name} ${cur.symbol}` : placeholder}
        onFocus=${() => { setOpen(true); setQ(''); setAt(0); }}
        onInput=${e => { setQ(e.currentTarget.value); setOpen(true); setAt(0); }}
        onKeyDown=${e => {
          if (e.isComposing) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setAt(a => clamp(a + (e.key === 'ArrowDown' ? 1 : -1), 0, list.length - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(list[at]);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
            e.currentTarget.blur();
          } else if (e.key === 'Backspace' && multi && !q && chosen.length) onChange(chosen.slice(0, -1));
        }} />
    </div>
    ${open && html`<ul class="picker-l" id=${id} role="listbox">
      ${list.length === 0 && html`<li class="none">没有匹配的标的。可在「数据中心」添加自定义标的。</li>`}
      ${list.map((i, k) => html`<li key=${i.symbol} role="option" aria-selected=${k === at} onPointerDown=${e => { e.preventDefault(); pick(i); }} onPointerMove=${() => k !== at && setAt(k)}>
        <span>${i.name}</span><small>${i.symbol}</small><small>${i.sector || TYPE_NAME[i.type]}</small>
      </li>`)}
    </ul>`}
  </div>`;
}

/* ---------- 状态与提示 ---------- */
export const Badge = ({ tone = 'mute', children }) => html`<span class=${`badge badge-${tone}`}>${children}</span>`;
export const Note = ({ tone = 'info', children }) => html`<div class=${`note note-${tone}`} role=${tone === 'warn' ? 'alert' : undefined}><${Icon} name=${tone === 'warn' ? 'warn' : 'info'} size=${16} /><div>${children}</div></div>`;
export const Empty = ({ icon = 'info', title, desc, action }) => html`<div class="empty"><${Icon} name=${icon} size=${28} /><strong>${title}</strong>${desc && html`<p>${desc}</p>`}${action}</div>`;
export function Progress({ value, max = 1, tone, label }) {
  const p = clamp((value / max) * 100 || 0, 0, 100);
  return html`<div class=${cx('prog', tone && `prog-${tone}`)} role="progressbar" aria-valuenow=${Math.round(p)} aria-valuemin="0" aria-valuemax="100" aria-label=${label}><i style=${`width:${p}%`}></i></div>`;
}
export const Loading = ({ label = '载入中', progress }) => html`<div class="loading" role="status"><span>${label}…</span>${progress != null && html`<${Progress} value=${progress} label=${label} />`}</div>`;
export function Disclosure({ title, open, children }) {
  return html`<details class="disc" open=${open}><summary><${Icon} name="right" size=${14} />${title}</summary><div>${children}</div></details>`;
}
export function DemoNote({ names }) {
  useCollection(names?.[0] ?? 'transactions');
  if (!store.hasDemo(names)) return null;
  const mixed = store.hasMine(names);
  return html`<div class=${cx('demo', mixed && 'demo-mix')}><span>${mixed ? '你录入的内容已保存。它现在和示例数据一起显示，合计里也算上了示例。' : '当前显示的是示例数据，用来演示功能，不会保存。'}</span><button type="button" onClick=${async () => {
    if (await confirmBox({ title: '清除全部示例数据', desc: `示例组合、账本、笔记等会一起清除，你自己录入的内容不受影响。${mixed ? '你用过的示例账户会留下，期初余额归零。' : ''}之后可在「偏好设置」恢复。`, ok: '清除示例' })) {
      store.clearDemo();
      toast('示例数据已清除');
    }
  }}>${mixed ? '清除示例，只留我的' : '清除示例，用自己的数据'}</button></div>`;
}

export function Menu({ label, icon = 'more', items, kind = 'ghost', size }) {
  const [pos, setPos] = useState(null);
  const ref = useRef();
  const pop = useRef();
  const close = useCallback(() => setPos(null), []);
  useLayoutEffect(() => {
    if (!pos) return;
    const m = pop.current.getBoundingClientRect();
    pop.current.style.left = `${clamp(pos.r - m.width, 8, innerWidth - m.width - 8)}px`;
    pop.current.style.top = `${pos.b + m.height + 8 > innerHeight && pos.t - m.height > 8 ? pos.t - m.height - 4 : pos.b + 4}px`;
    pop.current.querySelector('button')?.focus();
    const off = e => { if (!pop.current?.contains(e.target) && !ref.current?.contains(e.target)) close(); };
    document.addEventListener('pointerdown', off);
    addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', off);
      removeEventListener('scroll', close, true);
    };
  }, [pos]);
  const toggle = () => {
    const b = ref.current.getBoundingClientRect();
    setPos(p => (p ? null : { r: b.right, t: b.top, b: b.bottom }));
  };
  return html`<span class="menu" ref=${ref}>
    ${label && icon === 'more' ? html`<${IconButton} icon="more" label=${label} onClick=${toggle} aria-expanded=${!!pos} />` : html`<${Button} kind=${kind} size=${size} icon=${icon} onClick=${toggle} aria-expanded=${!!pos}>${label}<//>`}
    ${pos && html`<div class="menu-l" role="menu" ref=${pop} onKeyDown=${e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); ref.current.querySelector('button').focus(); }
      const all = [...pop.current.querySelectorAll('button')];
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d) { e.preventDefault(); all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); }
    }}>${items.filter(Boolean).map(i => html`<button key=${i.label} type="button" role="menuitem" class=${i.danger ? 'danger' : ''} disabled=${i.disabled} onClick=${() => { close(); i.onClick(); }}>${i.icon && html`<${Icon} name=${i.icon} size=${16} />`}${i.label}</button>`)}</div>`}
  </span>`;
}

/* ---------- 弹层 ---------- */
function layer(cls) {
  const el = document.createElement('div');
  el.className = cls;
  document.body.append(el);
  return el;
}
function Dialog({ title, width, onClose, children, plain }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.open && d.close();
  }, []);
  return html`<dialog ref=${ref} class="dlg" style=${`--w:${width}px`} aria-label=${title}
    onCancel=${e => { e.preventDefault(); onClose(); }}
    onPointerDown=${e => { ref.current._down = e.target === ref.current; }}
    onClick=${e => { if (e.target === ref.current && ref.current._down) onClose(); }}>
    <div class="dlg-b">
      ${!plain && html`<header><h2>${title}</h2><${IconButton} icon="x" label="关闭" onClick=${onClose} /></header>`}
      ${children}
    </div>
  </dialog>`;
}
export function openModal(view, { title = '', width = 560, plain, onClose } = {}) {
  const host = layer('dlg-host');
  let done = false;
  const close = value => {
    if (done) return;
    done = true;
    render(null, host);
    host.remove();
    onClose?.(value);
  };
  render(html`<${Dialog} title=${title} width=${width} plain=${plain} onClose=${() => close()}><${view} close=${close} /><//>`, host);
  return close;
}
const asView = (f, resolve) => ({ close }) => f(v => { resolve(v); close(v); });
export function confirmBox({ title, desc, ok = '继续', danger }) {
  return new Promise(resolve => {
    openModal(asView(done => html`<div class="stack">
      ${desc && html`<p>${desc}</p>`}
      <div class="dlg-f"><${Button} onClick=${() => done(false)}>取消<//><${Button} kind=${danger ? 'danger' : 'primary'} onClick=${() => done(true)}>${ok}<//></div>
    </div>`, resolve), { title, width: 420, onClose: () => resolve(false) });
  });
}
export function promptBox({ title, label, value = '', placeholder, ok = '保存', multiline }) {
  function Ask({ done }) {
    const [v, set] = useState(value);
    const ref = useRef();
    useEffect(() => { ref.current?.select?.(); }, []);
    const submit = e => {
      e?.preventDefault();
      if (v.trim()) done(v.trim());
    };
    return html`<form class="stack" onSubmit=${submit}>
      <${Field} label=${label}>${multiline ? html`<${Textarea} value=${v} onInput=${set} placeholder=${placeholder} />` : html`<${Input} value=${v} onInput=${set} placeholder=${placeholder} inputRef=${ref} autofocus />`}<//>
      <div class="dlg-f"><${Button} onClick=${() => done(null)}>取消<//><${Button} kind="primary" type="submit" disabled=${!v.trim()}>${ok}<//></div>
    </form>`;
  }
  return new Promise(resolve => {
    openModal(asView(done => html`<${Ask} done=${done} />`, resolve), { title, width: 420, onClose: () => resolve(null) });
  });
}
export function textBox({ title, desc, text }) {
  openModal(() => html`<div class="stack">${desc && html`<p class="muted">${desc}</p>`}<textarea class="in mono" rows="14" readonly onFocus=${e => e.currentTarget.select()}>${text}</textarea></div>`, { title, width: 640 });
}

let toasts = null;
export function toast(text, { tone = 'ok', action, onAction, ms } = {}) {
  toasts ??= layer('toasts');
  toasts.setAttribute('aria-live', 'polite');
  // 弹窗在顶层时，提示要放进弹窗里才看得见
  const top = [...document.querySelectorAll('dialog[open]')].pop();
  (top ?? document.body).append(toasts);
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  toasts.append(el);
  const close = () => {
    render(null, el);
    el.remove();
  };
  const timer = setTimeout(close, ms ?? (action ? 7000 : 3600));
  render(html`<span>${text}</span>${action && html`<button type="button" onClick=${() => { clearTimeout(timer); onAction?.(); close(); }}>${action}</button>`}`, el);
  while (toasts.children.length > 3) toasts.firstChild.remove();
}

/* ---------- Hooks ---------- */
export function useLocal(key, initial) {
  const k = `fw.ui.${key}`;
  const [v, set] = useState(() => {
    try {
      const raw = localStorage.getItem(k);
      return raw == null ? initial : JSON.parse(raw);
    } catch { return initial; }
  });
  return [v, next => set(cur => {
    const x = typeof next === 'function' ? next(cur) : next;
    try { localStorage.setItem(k, JSON.stringify(x)); } catch { /* 忽略 */ }
    return x;
  })];
}
export function useSize(ref) {
  const [s, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      set(p => (p.w === w && p.h === h ? p : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return s;
}
export function useInterval(fn, ms) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms == null) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}
export function useDebounced(v, ms = 250) {
  const [out, set] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => set(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return out;
}
export { cx, today };
