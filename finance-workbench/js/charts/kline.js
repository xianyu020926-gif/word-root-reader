// 专业 K 线图。引擎（KLineChart）负责画布和手势，这里包成 Preact 组件，并补上画线工具条、文字输入、回到最新等界面。
import { html, useEffect, useId, useLayoutEffect, useRef, useState } from '../vendor/preact.js';
import { ICONS } from '../ui/icons.js';
import { KLineChart, DEFAULTS } from './kline-engine.js';
import { TOOLS, DRAW_COLORS, toolOf } from './kline-tools.js';

export { KLineChart, TOOLS, DRAW_COLORS };

// 工具图标并入图标表，工具栏可以直接写 <IconButton icon=${tool.icon} />
TOOLS.forEach((t) => { ICONS[t.icon] = t.path; });

const Glyph = ({ d }) => html`<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d=${d} /></svg>`;
const NO_COLOR = ['measure', 'longpos', 'shortpos']; // 用涨跌色表示方向，不能改色

/** 选中画线后的工具条：颜色、粗细、改字、删除 */
function DrawBar({ sel, chart }) {
  const ref = useRef();
  const [w, setW] = useState(0);
  useLayoutEffect(() => setW(ref.current.offsetWidth), [sel.type]);
  const { box } = sel;
  const x = Math.max(4, Math.min(sel.w - w - 4, (box.x0 + box.x1 - w) / 2));
  const above = Math.min(box.y0, sel.h) - 56;
  const y = above >= 4 ? above : Math.max(4, Math.min(sel.h - 48, box.y1 + 16));
  return html`<div class="kl-bar" ref=${ref} role="toolbar" aria-label=${`${toolOf(sel.type).name}设置`} style=${`transform:translate(${Math.round(x)}px,${Math.round(y)}px)`}>
    ${!NO_COLOR.includes(sel.type) && html`
      ${DRAW_COLORS.map((c) => html`<button key=${c.key} type="button" class="kl-dot" title=${c.name} aria-label=${`颜色：${c.name}`} aria-pressed=${sel.color === c.key}
        style=${`--dot:var(--${c.key})`} onClick=${() => chart().update(sel.id, { color: c.key })}></button>`)}
      ${sel.type !== 'text' && html`<button type="button" title="粗细" aria-label=${`粗细 ${sel.width}，点按切换`} onClick=${() => chart().update(sel.id, { width: (sel.width % 3) + 1 })}><i class="kl-w" style=${`height:${sel.width}px`}></i></button>`}`}
    ${sel.type === 'text' && html`<button type="button" title="修改文字" aria-label="修改文字" onClick=${() => chart().editText(sel.id)}><${Glyph} d=${ICONS.edit} /></button>`}
    <button type="button" title="删除" aria-label="删除画线" onClick=${() => { chart().remove(sel.id); chart().host.focus(); }}><${Glyph} d=${ICONS.trash} /></button>
  </div>`;
}

/** 没有传 onTextRequest 时的就地输入框 */
function TextBox({ ask, close }) {
  const ref = useRef();
  const done = useRef(false);
  const finish = (value) => {
    if (done.current) return;
    done.current = true;
    ask.done(value);
    close();
  };
  useEffect(() => {
    ref.current.focus();
    ref.current.select();
    return () => finish(null);
  }, []);
  return html`<input class="kl-edit" ref=${ref} defaultValue=${ask.value} maxlength="200" placeholder="输入文字，回车完成" aria-label="标注文字"
    style=${`left:clamp(4px, ${Math.round(ask.x)}px, calc(100% - 224px));top:${Math.max(4, Math.round(ask.y) - 18)}px`}
    onKeyDown=${(e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') finish(e.currentTarget.value);
      if (e.key === 'Escape') { e.stopPropagation(); finish(null); }
    }}
    onBlur=${(e) => finish(e.currentTarget.value)} />`;
}

/** 属性见 ARCHITECTURE.md 第 7 节；另有 name、dp、volume、magnet、onTextRequest */
export function KLine({ height = 460, apiRef, class: cls, ...props }) {
  const box = useRef();
  const ref = useRef();
  const help = useId();
  const [sel, setSel] = useState(null);
  const [step, setStep] = useState(-1);
  const [view, setView] = useState({ pinned: true });
  const [ask, setAsk] = useState(null);

  // 按完整清单取值，某个属性这次没传就回到默认值
  const options = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, props[k]]));
  Object.assign(options, {
    onSelect: setSel, onStep: setStep,
    onView: (v) => setView((old) => (old.pinned === v.pinned && (v.pinned || (old.plotW === v.plotW && old.mainH === v.mainH)) ? old : v)),
    onTextEdit: (value, at) => new Promise((done) => setAsk({ value, ...at, done })),
  });

  useLayoutEffect(() => {
    const chart = new KLineChart(box.current, options);
    ref.current = chart;
    if (apiRef) apiRef.current = chart.api;
    return () => {
      chart.destroy();
      if (apiRef) apiRef.current = null;
    };
  }, []);
  useLayoutEffect(() => ref.current.set(options));

  const tool = toolOf(props.tool);
  return html`<div class=${`kl${cls ? ` ${cls}` : ''}`} style=${`height:${typeof height === 'number' ? `${height}px` : height}`}>
    <div class="kl-host" ref=${box} aria-describedby=${help}></div>
    <span id=${help} class="kl-sr">左右方向键平移，加减号缩放，Home 和 End 跳到首尾，Shift 加方向键逐根查看，数字 0 复位。</span>
    ${tool && step >= 0 && html`<div class="kl-hint" role="status"><span>${tool.name}：${step ? '再点' : '点'}选${tool.steps[Math.min(step, tool.steps.length - 1)]}</span>
      <button type="button" onClick=${() => { ref.current.pending = null; ref.current.cancelTool(); }}>取消</button></div>`}
    ${!view.pinned && html`<button type="button" class="kl-latest" title="回到最新" aria-label="回到最新" style=${`left:${view.plotW - 44}px;top:${view.mainH - 44}px`} onClick=${() => ref.current.toEdge()}><${Glyph} d="M5 6l6 6-6 6M12 6l6 6-6 6" /></button>`}
    ${sel && !ask && html`<${DrawBar} key=${sel.id} sel=${sel} chart=${() => ref.current} />`}
    ${ask && html`<${TextBox} ask=${ask} close=${() => setAsk(null)} />`}
  </div>`;
}
