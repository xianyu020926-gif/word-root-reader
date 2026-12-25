// 编辑器：标题、标签、标的、工具栏、并排预览，停下来 0.6 秒自动保存。
import { html, useEffect, useMemo, useRef, useState } from '../../vendor/preact.js';
import { Badge, Button, IconButton, Input, Menu, Seg, Sym, SymbolPicker, toast, useLocal } from '../../ui/kit.js';
import { Markdown, askAI } from '../../ui/ai.js';
import { fileName, mentions, toMarkdown, toggleTask, wordCount } from '../../lib/notes.js';
import { store } from '../../core/store.js';
import { platform, usePlatform } from '../../core/platform.js';
import { fmt, uid } from '../../core/format.js';

const TOOLS = [['标题', '## ', 'line'], ['加粗', '**', 'wrap'], ['列表', '- ', 'line'], ['任务', '- [ ] ', 'line'], ['引用', '> ', 'line'], ['表格', '\n| 项目 | 数值 |\n|---|---|\n|  |  |\n', 'insert']];
const AI = [
  ['挑毛病', '你是一个友善但不留情面的投资讨论对手。读这篇笔记，找出论证里最弱的 3 到 5 处：没有依据的判断、被忽略的反面证据、可能的认知偏差、缺少的证伪条件。每处引用原话，再给出一个具体该去核实的问题。不要总结全文，不要夸奖。'],
  ['总结要点', '用不超过 5 条要点概括这篇笔记，最后单独一行写出它的结论。保留关键数字。'],
  ['提取待办', '把笔记里提到要做、要核实、要等待的事情整理成待办清单，每条用「- [ ] 」开头，写清楚动作和时间。只依据原文。'],
];

/** 改写选区并保留浏览器自带的撤销 */
function edit(el, kind, mark) {
  const { selectionStart: a, selectionEnd: b, value } = el;
  let from = a, to = b, text;
  if (kind === 'wrap') text = `${mark}${value.slice(a, b) || '文字'}${mark}`;
  else if (kind === 'insert') text = mark;
  else {
    from = value.lastIndexOf('\n', a - 1) + 1;
    const lines = value.slice(from, b).split('\n'), on = lines.every(l => l.startsWith(mark));
    text = lines.map(l => (on ? l.slice(mark.length) : mark + l.replace(/^(#{1,4} |- \[[ xX]\] |[-*] |> )/, ''))).join('\n');
  }
  el.focus();
  el.setSelectionRange(from, to);
  if (!document.execCommand('insertText', false, text)) { el.setRangeText(text, from, to, 'end'); el.dispatchEvent(new Event('input', { bubbles: true })); }
  if (kind === 'wrap') el.setSelectionRange(from + mark.length, from + text.length - mark.length);
}
/** 回车时延续列表，空项则结束列表 */
function onKey(e) {
  const el = e.currentTarget;
  if ((e.metaKey || e.ctrlKey) && e.key === 'b') { e.preventDefault(); return edit(el, 'wrap', '**'); }
  if (e.key !== 'Enter' || e.isComposing || e.shiftKey || el.selectionStart !== el.selectionEnd) return;
  const from = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1, m = /^(\s*)([-*•]\s(?:\[[ xX]\]\s)?|\d+[.)、]\s?|>\s)(.*)$/.exec(el.value.slice(from, el.selectionStart));
  if (!m) return;
  e.preventDefault();
  if (!m[3].trim()) { el.setSelectionRange(from, el.selectionStart); return document.execCommand('delete'); }
  const n = /^(\d+)(.*)$/.exec(m[2]);
  document.execCommand('insertText', false, `\n${m[1]}${n ? `${+n[1] + 1}${n[2]}` : m[2].replace(/\[[xX]\]/, '[ ]')}`);
}

export function Editor({ note, onBack, onGone, tags, names }) {
  const [draft, setDraft] = useState(note), [saved, setSaved] = useState(true), [view, setView] = useLocal('nt-view', 'split'), [tagText, setTagText] = useState(''), [link, setLink] = useState(false);
  const area = useRef(), live = useRef({ draft, dirty: false }), ai = usePlatform().ai;
  live.current.draft = draft;
  const flush = () => {
    if (!live.current.dirty) return;
    live.current.dirty = false;
    const { demo, ...n } = live.current.draft, symbols = [...new Set([...(n.symbols ?? []), ...mentions(n.body)])];
    store.put('notes', { ...n, title: n.title.trim() || '未命名', symbols, updatedAt: Date.now() });
    setSaved(true);
  };
  const set = patch => { live.current.dirty = true; setSaved(false); setDraft(d => ({ ...d, ...patch })); };
  useEffect(() => { const t = setTimeout(flush, 600); return () => clearTimeout(t); }, [draft]);
  useEffect(() => { const h = () => document.visibilityState === 'hidden' && flush(); document.addEventListener('visibilitychange', h); return () => { document.removeEventListener('visibilitychange', h); flush(); }; }, []);
  // 别处（另一台设备、勾选待办）改了这条笔记，而这里没有未保存的改动时，跟上最新内容
  useEffect(() => { if (!live.current.dirty) setDraft(note); }, [note]);
  const addTag = t => { const v = t.trim().replace(/^#/, ''); if (v && !draft.tags?.includes(v)) set({ tags: [...(draft.tags ?? []), v] }); setTagText(''); };
  const remove = () => { live.current.dirty = false; const undo = store.remove('notes', note.id); toast('已删除笔记', { action: '撤销', onAction: undo }); onGone(); };
  const copy = () => { flush(); const { demo, ...n } = live.current.draft; const id = uid('n'); store.put('notes', { ...n, id, title: `${n.title} 副本`, pinned: false, createdAt: Date.now(), updatedAt: Date.now() }); onGone(id); };
  const words = useMemo(() => wordCount(draft.body), [draft.body]);
  const insertSym = s => { setLink(false); if (!s) return; set({ symbols: [...new Set([...(draft.symbols ?? []), s])] }); const el = area.current; if (el) edit(el, 'insert', `[[${s}]]`); };
  return html`<article class="nt-ed">
    <div class="nt-top"><${Button} class="nt-back" size="sm" icon="left" onClick=${onBack}>全部笔记<//>
      <span class="muted small" role="status">${saved ? `已保存，${fmt.date(note.updatedAt ?? note.createdAt)}` : '正在输入…'}，${fmt.int(words)} 字</span>
      <span class="nt-act">
        <${IconButton} icon="pin" label=${draft.pinned ? '取消置顶' : '置顶'} class=${draft.pinned ? 'on' : ''} onClick=${() => set({ pinned: !draft.pinned })} />
        ${ai && html`<${Menu} label="AI" icon="spark" size="sm" items=${AI.map(([label, prompt]) => ({ label, onClick: () => askAI({ title: `AI：${label}`, prompt: `${prompt}\n\n笔记标题：${draft.title}\n\n笔记正文：\n${draft.body.slice(0, 12000)}` }) }))} />`}
        <${Menu} label="更多" size="sm" items=${[
          { label: '复制全文', icon: 'copy', onClick: async () => (await platform.copy(`${draft.title}\n\n${draft.body}`)) && toast('已复制') },
          { label: '导出 Markdown', icon: 'download', onClick: () => platform.saveFile(`${fileName(draft.title)}.md`, toMarkdown(draft), 'text/markdown') },
          { label: '建一个副本', icon: 'plus', onClick: copy }, { label: '删除', icon: 'trash', danger: true, onClick: remove }]} />
      </span></div>
    <input class="nt-title" value=${draft.title} onInput=${e => set({ title: e.currentTarget.value })} placeholder="标题" aria-label="标题" maxlength="120" />
    <div class="nt-meta">
      ${(draft.symbols ?? []).map(s => html`<span class="nt-chip" key=${s}><${Sym} symbol=${s} /><${IconButton} icon="x" size=${14} label=${`移除 ${names(s)}`} onClick=${() => set({ symbols: draft.symbols.filter(y => y !== s), body: draft.body })} /></span>`)}
      ${(draft.tags ?? []).map(t => html`<span class="nt-chip" key=${`#${t}`}><${Badge}>${t}<//><${IconButton} icon="x" size=${14} label=${`移除标签 ${t}`} onClick=${() => set({ tags: draft.tags.filter(y => y !== t) })} /></span>`)}
      <form onSubmit=${e => { e.preventDefault(); addTag(tagText); }}><${Input} class="nt-tag" value=${tagText} onInput=${setTagText} label="加标签" placeholder="加标签" list="nt-tags" enterkeyhint="done" onBlur=${() => addTag(tagText)} /><datalist id="nt-tags">${tags.map(([t]) => html`<option value=${t} />`)}</datalist></form>
    </div>
    <div class="nt-bar">
      ${view !== 'read' && html`<div class="nt-tools" role="toolbar" aria-label="格式">${TOOLS.map(([label, mark, kind]) => html`<button key=${label} type="button" onMouseDown=${e => e.preventDefault()} onClick=${() => area.current && edit(area.current, kind, mark)}>${label}</button>`)}<button type="button" aria-expanded=${link} onClick=${() => setLink(!link)}>标的</button></div>`}
      <${Seg} label="视图" value=${view} onChange=${setView} items=${[{ id: 'write', label: '编辑' }, { id: 'split', label: '并排' }, { id: 'read', label: '阅读' }]} />
    </div>
    ${link && html`<div class="nt-link"><${SymbolPicker} autoFocus value="" onChange=${insertSym} label="插入标的" placeholder="输入代码或名称，插入后显示现价" /></div>`}
    <div class=${`nt-body ${view}`}>
      ${view !== 'read' && html`<textarea ref=${area} class="nt-text" value=${draft.body} onInput=${e => set({ body: e.currentTarget.value })} onKeyDown=${onKey} aria-label="正文" placeholder="支持 Markdown。输入 [[XLBD]] 会显示这只标的的现价。" spellcheck="false"></textarea>`}
      ${view !== 'write' && html`<div class="nt-prev" aria-label="预览">${draft.body.trim() ? html`<${Markdown} text=${draft.body} onTask=${line => set({ body: toggleTask(draft.body, line) })} />` : html`<p class="muted">还没有内容。</p>`}</div>`}
    </div></article>`;
}
