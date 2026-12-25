// AI 分析师的纯逻辑：会话裁剪、标题、数据压缩、离线提示词。
export const SYSTEM = `你是一名严谨的金融分析助手，正在一个个人金融工作台里回答主人的问题。
- 用简体中文，先给结论，再给依据；引用数据时写出具体数字。
- 问题附带的「数据」来自工作台，优先依据它回答；数据里没有的内容要说明是一般知识，不编造新闻、公司消息或数字。
- 数据里标为“模拟”的行情、公司和财报都是虚构的，用来练习，不要当成真实市场，也不要替它联网找资料。
- 不给买入、卖出指令，也不预测涨跌；可以列出值得检查的风险、要核实的问题和可以做的计算。
- 涉及税务、法律时提醒以官方规定为准。
- 不用表情符号。可用 Markdown 小标题、列表、加粗，数字对比多时可用一张表格。能短就短。`;

export const titleOf = text => { const s = String(text ?? '').replace(/\s+/g, ' ').trim(); return s.length > 22 ? `${s.slice(0, 22)}…` : s || '新对话'; };

/** 数字留 5 位有效数字，去掉空值，减少发送的字数 */
export function compact(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? +v.toPrecision(5) : undefined;
  if (Array.isArray(v)) return v.map(compact).filter(x => x !== undefined);
  if (v && typeof v === 'object') { const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, compact(x)]).filter(([, x]) => x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && !x.length))); return Object.keys(o).length ? o : undefined; }
  return v ?? undefined;
}
export const withData = (question, data) => { const d = compact(data); return d ? `${question}\n\n数据（JSON，来自工作台）：\n${JSON.stringify(d)}` : question; };

/** 发给模型的消息：较早的只带文字，数据只跟最新一问，超过字数从最旧的删起，且必须从用户消息开始 */
export function history(messages, limit = 24000) {
  const list = messages.filter(m => m.content && !m.error).map(m => ({ role: m.role, content: m.content }));
  let size = 0, from = list.length;
  while (from > 0 && size + list[from - 1].content.length <= limit) size += list[--from].content.length;
  if (from === list.length && list.length) from--;
  while (from < list.length && list[from].role !== 'user') from++;
  // 连续同角色合并，避免停止后重发时出现两条用户消息
  return list.slice(from).reduce((a, m) => { const p = a.at(-1); if (p?.role === m.role) p.content += `\n\n${m.content}`; else a.push({ ...m }); return a; }, []);
}
/** 单个会话存储上限，超出时删掉最早的几轮 */
export function trimChat(messages, max = 120000) {
  let list = messages, size = list.reduce((s, m) => s + (m.content?.length ?? 0), 0);
  while (size > max && list.length > 2) { size -= list[0].content.length; list = list.slice(1); if (list[0]?.role === 'assistant') { size -= list[0].content.length; list = list.slice(1); } }
  return list;
}
export const chatToMarkdown = c => `# ${c.title}\n\n${c.messages.map(m => `**${m.role === 'user' ? '我' : 'AI 分析师'}**\n\n${m.content}${m.sources?.length ? `\n\n来源：\n${m.sources.map(s => `- [${s.title || s.url}](${s.url})`).join('\n')}` : ''}`).join('\n\n---\n\n')}\n`;
export const offlinePrompt = (question, data) => `${SYSTEM}\n\n---\n\n${withData(question, data)}`;
