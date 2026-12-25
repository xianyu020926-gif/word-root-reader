// 研究笔记的纯逻辑：搜索、标签、任务、导入导出。
const TASK = /^(\s*[-*•]\s+\[)([ xX])(\]\s+)(.*)$/;
export const mentions = body => [...new Set([...String(body ?? '').matchAll(/\[\[([A-Za-z0-9.^_-]{1,24})\]\]/g)].map(m => m[1].toUpperCase()))];
export const tasks = note => String(note.body ?? '').split('\n').flatMap((line, i) => { const m = TASK.exec(line); return m ? [{ line: i, done: m[2] !== ' ', text: m[4].trim() }] : []; });
export const toggleTask = (body, line) => body.split('\n').map((l, i) => (i === line ? l.replace(TASK, (_, a, x, b, t) => `${a}${x === ' ' ? 'x' : ' '}${b}${t}`) : l)).join('\n');
/** 字数：汉字、假名按个数，西文按单词 */
export function wordCount(text) {
  const s = String(text ?? '');
  return (s.match(/[\u3040-\u30ff\u3400-\u9fff]/g)?.length ?? 0) + (s.match(/[A-Za-z0-9][A-Za-z0-9'’.,%-]*/g)?.length ?? 0);
}
export const plainText = body => String(body ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '').replace(/^\s*(#{1,6}|>|[-*•]\s+\[[ xX]\]|[-*•]|\d+[.)、])\s+/gm, '').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`|]/g, '').replace(/\s+/g, ' ').trim();
export const allTags = notes => { const n = new Map(); for (const t of notes.flatMap(x => x.tags ?? [])) n.set(t, (n.get(t) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')); };

/** 过滤并排序：置顶在前；搜索词用空格分开，全部命中才算 */
export function pickNotes(notes, { q = '', tag = '', symbol = '', sort = 'updated', nameOf = s => s } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const key = { updated: n => n.updatedAt ?? n.createdAt ?? 0, created: n => n.createdAt ?? 0 }[sort];
  return notes.filter(n => (!tag || n.tags?.includes(tag)) && (!symbol || n.symbols?.includes(symbol)) && words.every(w => [n.title, n.body, ...(n.tags ?? []), ...(n.symbols ?? []).flatMap(s => [s, nameOf(s)])].join('\n').toLowerCase().includes(w)))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (key ? key(b) - key(a) : String(a.title).localeCompare(String(b.title), 'zh')));
}
const day = t => (t ? new Date(t).toLocaleDateString('sv-SE') : '');
/** 单条导出，带可以再导回来的头信息 */
export const toMarkdown = n => `---\ntitle: ${String(n.title).replace(/\n/g, ' ')}\ndate: ${day(n.updatedAt ?? n.createdAt)}${n.tags?.length ? `\ntags: ${n.tags.join(', ')}` : ''}${n.symbols?.length ? `\nsymbols: ${n.symbols.join(', ')}` : ''}\n---\n\n${n.body ?? ''}\n`;
export function fromMarkdown(text, fallback = '导入的笔记') {
  const s = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(s), meta = {};
  for (const line of m?.[1].split('\n') ?? []) { const k = /^(\w+):\s*(.*)$/.exec(line); if (k) meta[k[1].toLowerCase()] = k[2].trim().replace(/^["']|["']$/g, ''); }
  let body = (m ? s.slice(m[0].length) : s).trim(), title = meta.title;
  const h1 = /^#\s+(.+)\n*/.exec(body);
  if (!title && h1) { title = h1[1].trim(); body = body.slice(h1[0].length).trim(); }
  const list = x => (x ?? '').replace(/^\[|\]$/g, '').split(/[,，]/).map(y => y.trim().replace(/^#/, '')).filter(Boolean);
  const time = Date.parse(meta.date);
  return { title: title || fallback, body, tags: list(meta.tags), symbols: list(meta.symbols).map(x => x.toUpperCase()), ...(Number.isFinite(time) ? { createdAt: time } : {}) };
}
export const fileName = title => (String(title).replace(/[\\/:*?"<>|\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '笔记');
