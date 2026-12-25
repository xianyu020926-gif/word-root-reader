// 指标的增删改与当前数值、叠加对比、模板。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Check, cx, Field, IconButton, Input, Menu, NumInput, openModal, promptBox, SymbolPicker, toast } from '../../ui/kit.js';
import { store, useCollection, useDoc } from '../../core/store.js';
import { barLabel } from '../../core/market.js';
import { fmt, uid } from '../../core/format.js';
import { indicator, INDICATORS } from '../../lib/indicators.js';
import { defaultStudies, makeStudy, normalizeView, studiesFor, studyTitle, TEMPLATES, templateStudies } from '../../lib/chart.js';
import { intervalLabel, isMain, useBars } from './pane.js';

const COLORS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];

function valueText(symbol, main, v) {
  if (main) return fmt.price(symbol, v);
  const a = Math.abs(v);
  return a >= 1e5 ? fmt.compact(v) : fmt.num(v, a > 0 && a < 1 ? 4 : 2);
}

function Editor({ study, single, onPatch, onMove, first, last }) {
  const def = indicator(study.key);
  const set = (key, v) => { if (Number.isFinite(v)) onPatch({ params: { ...study.params, [key]: v } }); };
  return html`<div class="kp-edit">
    <p>${def.desc}</p>
    ${def.params.length > 0 && html`<div class="kp-params">${def.params.map(p => html`<label key=${p.key}><span>${p.label}</span><${NumInput} label=${p.label} value=${study.params[p.key]} min=${p.min} max=${p.max} step=${p.step} onChange=${v => set(p.key, v)} /></label>`)}</div>`}
    ${single && html`<div class="kp-colors" role="group" aria-label="颜色">${COLORS.map((c, i) => html`<button key=${c} type="button" aria-label=${`颜色 ${i + 1}`} aria-pressed=${study.color === c} style=${`--c:var(--${c})`} onClick=${() => onPatch({ color: study.color === c ? undefined : c })}></button>`)}</div>`}
    <div class="row"><${Button} size="sm" icon="up" disabled=${first} onClick=${() => onMove(-1)}>上移<//><${Button} size="sm" icon="down" disabled=${last} onClick=${() => onMove(1)}>下移<//></div>
  </div>`;
}

function AddList({ onPick }) {
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const hit = INDICATORS.filter(d => !s || `${d.key} ${d.name} ${d.desc}`.toLowerCase().includes(s));
  const group = (name, main) => {
    const list = hit.filter(d => isMain(d) === main);
    return list.length > 0 && html`<h4>${name}</h4>${list.map(d => html`<button key=${d.key} type="button" onClick=${() => onPick(d.key)}><b>${d.name}</b><small>${d.desc}</small></button>`)}`;
  };
  return html`<div class="kp-add"><${Input} value=${q} onInput=${setQ} label="搜索指标" placeholder="搜索，例如 均线、RSI" autofocus />
    <div>${group('主图', true)}${group('副图', false)}${!hit.length && html`<p class="muted">没有叫这个名字的指标</p>`}</div></div>`;
}

export function Studies({ symbol, interval, view, set, bus }) {
  const bars = useBars(symbol, interval);
  const [hover, setHover] = useState(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    bus.add(setHover);
    return () => bus.delete(setHover);
  }, [bus]);
  const list = studiesFor(view, interval);
  const at = Math.min(hover ?? Infinity, bars.length - 1);
  const lines = useMemo(() => new Map(list.map(s => [s.id, indicator(s.key).calc(bars, s.params).lines])), [list, bars]);
  const save = next => set(view.split ? { byInterval: { ...view.byInterval, [interval]: next } } : { studies: next });
  const patch = (s, part) => save(list.map(x => (x.id === s.id ? { ...x, ...part } : x)));
  const drop = (next, text) => {
    const before = list;
    save(next);
    toast(text, { action: '撤销', onAction: () => save(before) });
  };
  const add = key => {
    const s = makeStudy(key);
    save([...list, s]);
    setAdding(false);
    setOpen(s.id);
  };
  const group = main => {
    const rows = list.filter(s => isMain(s) === main);
    return rows.length > 0 && html`<h3>${main ? '主图' : '副图'}</h3><ul class="kp-studies">${rows.map((s, i) => html`<li key=${s.id} class=${cx(s.hidden && 'off')}>
      <div class="kp-study"><button type="button" aria-expanded=${open === s.id} title="设置参数" onClick=${() => setOpen(open === s.id ? null : s.id)}>${studyTitle(s)}</button>
        <${IconButton} size=${16} icon=${s.hidden ? 'eyeoff' : 'eye'} label=${s.hidden ? '显示' : '隐藏'} onClick=${() => patch(s, { hidden: !s.hidden })} />
        <${IconButton} size=${16} icon="x" label=${`移除 ${studyTitle(s)}`} onClick=${() => drop(list.filter(x => x !== s), `已移除 ${studyTitle(s)}`)} /></div>
      ${!s.hidden && html`<dl class="kp-vals">${lines.get(s.id)?.map(l => html`<div key=${l.key}><dt>${l.name}</dt><dd>${valueText(symbol, main, l.values[at])}</dd></div>`)}</dl>`}
      ${open === s.id && html`<${Editor} study=${s} single=${lines.get(s.id)?.filter(l => !l.tone).length === 1} first=${!i} last=${i === rows.length - 1} onPatch=${p => patch(s, p)}
        onMove=${d => save(list.map(x => (x === s ? rows[i + d] : x === rows[i + d] ? s : x)))} />`}
    </li>`)}</ul>`;
  };
  return html`<div class="spread"><${Button} size="sm" icon=${adding ? 'x' : 'plus'} onClick=${() => setAdding(!adding)}>${adding ? '收起' : '添加指标'}<//>
      <span class="muted">${bars.length ? `${barLabel(bars[at].t, interval)} 的数值` : ''}</span></div>
    ${adding ? html`<${AddList} onPick=${add} />` : html`${group(true)}${group(false)}
      ${!list.length && html`<p class="muted">还没有指标，图上只画价格。</p>`}
      <div class="kp-study-f"><${Check} checked=${view.split} onChange=${split => set({ split })} label="各周期分开设置" />
        <${Button} size="sm" kind="ghost" onClick=${() => drop(defaultStudies(), '已恢复默认指标')}>恢复默认<//></div>
      ${view.split && html`<p class="muted">现在改动的只是「${intervalLabel(interval)}」。</p>`}`}`;
}

function CompareBox({ symbol }) {
  const [doc, setDoc] = useDoc('chart', {});
  const { compare } = normalizeView(doc);
  return html`<div class="stack">
    <${Field} label="叠加哪些标的（最多 4 个）"><${SymbolPicker} multi history value=${compare} exclude=${compare.length >= 4 ? undefined : [symbol]} onChange=${v => setDoc({ compare: v.slice(0, 4) })} /><//>
    <p class="muted">叠加后纵轴改成涨跌幅，每条线都从画面左端的那一天算起。</p>
    ${compare.length > 0 && html`<div><${Button} size="sm" onClick=${() => setDoc({ compare: [] })}>全部移除<//></div>`}
  </div>`;
}
export const editCompare = symbol => openModal(() => html`<${CompareBox} symbol=${symbol} />`, { title: '叠加对比', width: 460 });

function ManageLayouts() {
  const list = useCollection('layouts').filter(l => l.kind === 'chart');
  if (!list.length) return html`<p class="muted">还没有自己的模板。</p>`;
  return html`<ul class="kp-layouts">${list.map(l => html`<li key=${l.id}>
    <${Input} value=${l.name} label="模板名称" onInput=${name => { if (name.trim()) store.patch('layouts', l.id, { name: name.trim() }); }} />
    <${IconButton} icon="trash" label=${`删除模板 ${l.name}`} onClick=${() => { const undo = store.remove('layouts', l.id); toast(`已删除模板「${l.name}」`, { action: '撤销', onAction: undo }); }} />
  </li>`)}</ul>`;
}

export function TemplateMenu({ view, set }) {
  const mine = useCollection('layouts').filter(l => l.kind === 'chart');
  const use = (name, next) => {
    set(next);
    toast(`已换成「${name}」`, { action: '撤销', onAction: () => set(view) });
  };
  const load = l => {
    const v = normalizeView(l.setup);
    // 单画面的模板沿用现在的标的；多画面的把其余画面的标的一起换回来
    if (v.grid === 1) use(l.name, { ...v, active: view.active, panes: view.panes.map((p, i) => (i === view.active ? { ...p, interval: v.panes[v.active].interval } : p)) });
    else use(l.name, { ...v, panes: v.panes.map((p, i) => (i === v.active ? { ...p, symbol: null } : p)) });
  };
  const save = async () => {
    const name = await promptBox({ title: '存为模板', label: '模板名称', placeholder: '例如 短线看盘' });
    if (!name) return;
    const old = mine.find(l => l.name === name);
    store.put('layouts', { ...(old ?? { id: uid('ly') }), name, kind: 'chart', setup: view });
    toast(`已${old ? '更新' : '保存'}模板「${name}」`);
  };
  const builtin = new Set(TEMPLATES.map(t => t.name));
  return html`<${Menu} label="模板" icon="layers" size="sm" items=${[
    ...TEMPLATES.map(t => ({ label: t.name, onClick: () => use(t.name, { type: t.type, studies: templateStudies(t), split: false }) })),
    ...mine.map(l => ({ label: builtin.has(l.name) ? `${l.name}（自己的）` : l.name, icon: 'star', onClick: () => load(l) })),
    { label: '把现在的设置存为模板', icon: 'plus', onClick: save },
    mine.length > 0 && { label: '重命名或删除模板', icon: 'edit', onClick: () => openModal(ManageLayouts, { title: '自己的模板', width: 420 }) },
  ]} />`;
}
