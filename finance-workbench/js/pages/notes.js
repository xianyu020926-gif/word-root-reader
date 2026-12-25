// 研究笔记：列表、编辑、待办、导入导出。
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import { Button, DemoNote, Empty, Field, Icon, Input, Menu, Page, Panel, Select, SymbolPicker, Tabs, openModal, toast, useLocal } from '../ui/kit.js';
import { Inline } from '../ui/ai.js';
import { allTags, fromMarkdown, pickNotes, plainText, tasks, toMarkdown, toggleTask } from '../lib/notes.js';
import { store, useCollection } from '../core/store.js';
import { market } from '../core/market.js';
import { platform } from '../core/platform.js';

import { fmt, today, uid } from '../core/format.js';
import { TEMPLATES } from './notes/templates.js';
import { Editor } from './notes/editor.js';

const names = s => market.get(s)?.name ?? s;
const create = patch => { const id = uid('n'), now = Date.now(); store.put('notes', { id, title: '', body: '', tags: [], symbols: [], pinned: false, createdAt: now, updatedAt: now, ...patch }); return id; };

function NewNote({ close, symbol: preset }) {
  const [symbol, setSymbol] = useState(preset ?? '');
  return html`<div class="stack"><${Field} label="相关标的" hint="可不填。个股研究和买入前检查会用到"><${SymbolPicker} value=${symbol} onChange=${setSymbol} /><//>
    <ul class="nt-tpl">${TEMPLATES.map(t => html`<li key=${t.id}><button type="button" onClick=${() => close(create({ ...t.make(symbol || undefined), ...(t.id === 'blank' && symbol ? { symbols: [symbol] } : {}) }))}><strong>${t.name}</strong><small>${t.desc}</small></button></li>`)}</ul></div>`;
}

function Todo({ notes, onOpen }) {
  const rows = notes.map(n => ({ n, list: tasks(n) })).filter(x => x.list.length), open = rows.flatMap(r => r.list).filter(t => !t.done).length;
  const [all, setAll] = useState(false);
  if (!rows.length) return html`<${Empty} icon="check" title="笔记里还没有任务" desc="在正文里写「- [ ] 要做的事」，就会汇总到这里。" />`;
  const flip = (n, line) => { const { demo, ...x } = n; store.put('notes', { ...x, body: toggleTask(n.body, line), updatedAt: Date.now() }); };
  return html`<${Panel} title=${open ? `${open} 件没做完` : '全部做完了'} actions=${html`<${Button} size="sm" onClick=${() => setAll(!all)}>${all ? '隐藏已完成' : '显示已完成'}<//>`}>
    ${rows.map(({ n, list }) => ({ n, list: all ? list : list.filter(t => !t.done) })).filter(r => r.list.length).map(({ n, list }) => html`<section class="nt-todo" key=${n.id}><h3><button type="button" class="link" onClick=${() => onOpen(n.id)}>${n.title}</button></h3>
      <ul class="md-tasks">${list.map(t => html`<li key=${t.line} class=${t.done ? 'done' : ''}><label><input type="checkbox" checked=${t.done} onChange=${() => flip(n, t.line)} /><span>${t.text ? html`<${Inline} text=${t.text} />` : '（空）'}</span></label></li>`)}</ul></section>`)}<//>`;
}

export default function Notes({ params }) {
  const notes = useCollection('notes'), file = useRef();
  const [tab, setTab] = useLocal('nt-tab', 'notes'), [openId, setOpen] = useState(null), [q, setQ] = useState(''), [tag, setTag] = useState(''), [symbol, setSymbol] = useState(''), [sort, setSort] = useLocal('nt-sort', 'updated');
  const wide = typeof matchMedia === 'function' && matchMedia('(min-width: 1081px)').matches;
  const start = preset => openModal(({ close }) => html`<${NewNote} close=${close} symbol=${preset} />`, { title: '新建笔记', width: 520, onClose: id => { if (typeof id === 'string') { setTab('notes'); setOpen(id); } } });
  useEffect(() => {
    if (!params) return;
    if (params.id) { setTab('notes'); setOpen(params.id); }
    else if (params.action === 'new') { if (params.title || params.body) { setTab('notes'); setOpen(create({ title: params.title ?? '', body: params.body ?? '', symbols: params.symbol ? [params.symbol] : [], tags: params.tags ?? [] })); } else start(params.symbol); }
    else if (params.symbol) { setTab('notes'); setSymbol(params.symbol); setOpen(null); }
  }, [params]);
  const tags = useMemo(() => allTags(notes), [notes]);
  const list = useMemo(() => pickNotes(notes, { q, tag, symbol, sort, nameOf: names }), [notes, q, tag, symbol, sort]);
  const current = notes.find(n => n.id === openId) ?? (wide ? list[0] : null);
  const importFiles = async e => {
    const files = [...e.currentTarget.files]; e.currentTarget.value = '';
    const made = [];
    for (const f of files) { if (f.size > 200000) { toast(`${f.name} 超过 200 KB，没有导入`); continue; } made.push(create({ ...fromMarkdown(await f.text(), f.name.replace(/\.(md|markdown|txt)$/i, '')) })); }
    if (made.length) { toast(`已导入 ${made.length} 条笔记`, { action: '撤销', onAction: () => store.remove('notes', made) }); setOpen(made[0]); }
  };
  const exportAll = () => platform.saveFile(`研究笔记 ${today()}.md`, list.map(toMarkdown).join('\n\n'), 'text/markdown');
  const open = notes.flatMap(tasks).filter(t => !t.done).length;
  return html`<${Page} title="研究笔记" actions=${html`
      <${Menu} label="导入导出" icon="download" kind="default" items=${[{ label: '导入 Markdown 文件', icon: 'upload', onClick: () => file.current.click() }, { label: `导出列出的 ${list.length} 条`, icon: 'download', onClick: exportAll }]} />
      <input ref=${file} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple hidden onChange=${importFiles} />
      <${Button} kind="primary" icon="plus" onClick=${() => start(symbol || undefined)}>新建笔记<//>`}>
    <${DemoNote} names=${['notes']} />
    ${notes.length === 0 ? html`<${Empty} icon="note" title="还没有笔记" desc="把买入理由、复盘和读书摘录写下来，半年后回头看最有用。" action=${html`<${Button} kind="primary" onClick=${() => start()}>写第一条<//>`} />` : html`
    <${Tabs} items=${[{ id: 'notes', label: '笔记', count: notes.length }, { id: 'todo', label: '待办', count: open || undefined }]} value=${tab} onChange=${setTab} />
    ${tab === 'todo' ? html`<${Todo} notes=${notes} onOpen=${id => { setTab('notes'); setOpen(id); }} />` : html`<div class=${`nt-main${openId && notes.some(n => n.id === openId) ? ' open' : ''}`}>
      <div class="nt-side">
        <div class="nt-find"><${Input} type="search" value=${q} onInput=${setQ} label="搜索笔记" placeholder="搜索标题、正文、标签、标的" /><${Select} label="排序" value=${sort} onChange=${setSort} options=${[{ value: 'updated', label: '最近修改' }, { value: 'created', label: '最近创建' }, { value: 'title', label: '标题' }]} /></div>
        ${(tags.length > 0 || symbol) && html`<div class="nt-tags" role="group" aria-label="按标签筛选">${symbol && html`<button type="button" aria-pressed="true" onClick=${() => setSymbol('')}>${names(symbol)}<${Icon} name="x" size=${13} /></button>`}${tags.slice(0, 10).map(([t, n]) => html`<button key=${t} type="button" aria-pressed=${tag === t} onClick=${() => setTag(tag === t ? '' : t)}>${t}<small>${n}</small></button>`)}</div>`}
        ${list.length ? html`<ul class="nt-list">${list.map(n => { const left = tasks(n).filter(t => !t.done).length; return html`<li key=${n.id}><button type="button" aria-current=${current?.id === n.id ? 'true' : undefined} onClick=${() => setOpen(n.id)}>
          <strong>${n.pinned && html`<${Icon} name="pin" size=${14} />`}${n.title || '未命名'}</strong><span>${plainText(n.body.replace(/\[\[([^\]]+)\]\]/g, (_, c) => names(c.toUpperCase()))).slice(0, 90) || '没有正文'}</span>
          <small>${fmt.date(n.updatedAt ?? n.createdAt)}${n.symbols?.length ? `，${n.symbols.slice(0, 2).map(names).join('、')}` : ''}${left ? `，${left} 件待办` : ''}</small></button></li>`; })}</ul>`
          : html`<${Empty} icon="search" title="没有找到" desc="换个词，或者清掉筛选。" action=${html`<${Button} size="sm" onClick=${() => { setQ(''); setTag(''); setSymbol(''); }}>清掉筛选<//>`} />`}
      </div>
      ${current && html`<${Editor} key=${current.id} note=${current} tags=${tags} names=${names} onBack=${() => setOpen(null)} onGone=${id => setOpen(id ?? null)} />`}
    </div>`}`}
  <//>`;
}
