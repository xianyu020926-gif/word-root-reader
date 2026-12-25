// AI 解读：任何页面放一个按钮，把当前页面的数据交给 AI 说明。没有 AI 能力时按钮不出现。
import { html, useEffect, useRef, useState } from '../vendor/preact.js';
import { platform, usePlatform } from '../core/platform.js';
import { market, useQuote } from '../core/market.js';
import { fmt } from '../core/format.js';
import { go } from '../core/router.js';
import { Button, Icon, Note, openModal, toast } from './kit.js';

const SYSTEM = `你是一名严谨的金融分析助手，为个人用户解读他们自己工作台里的数据。
要求：
- 用简体中文，先给结论，再给依据；引用数据时写出具体数字。
- 只依据提供的数据，不编造新闻、公司消息或外部事实；数据不足就直说。
- 行情里标为"模拟"的价格和公司都是虚构的，不要当成真实市场。
- 不给出"买入/卖出"指令，可以列出值得检查的风险和问题。
- 不要使用表情符号。可用 Markdown 的小标题、列表、加粗；数字对比较多时可用一张小表格。`;

/** [[代码]]：显示名称和现价，点开看图 */
function Ref({ code }) {
  const q = useQuote(code), inst = market.get(code);
  if (!inst) return html`<code>${code}</code>`;
  return html`<button type="button" class="md-ref" onClick=${() => go('chart', { symbol: inst.symbol })}>${inst.name}${q && html` <span class=${q.pct > 0 ? 'up' : q.pct < 0 ? 'down' : 'flat'}>${fmt.price(inst.symbol, q.price)} ${fmt.spct(q.pct)}</span>`}</button>`;
}
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(x => x.trim().replaceAll('\\|', '|'));
const NUMERIC = /^[-+−¥$€£]?[\d,.]+\s*(%|万|亿|倍|x|bp)?$/;

/** 安全的 Markdown 子集：只产生 Preact 节点，不碰 innerHTML。onTask(行号) 用来勾选任务 */
export function Markdown({ text, onTask }) {
  const out = [], lines = String(text ?? '').split('\n');
  let list = null, code = null;
  const flush = () => {
    if (list) out.push(html`<${list.tag} class=${list.task ? 'md-tasks' : ''}>${list.items}<//>`);
    list = null;
  };
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (/^```/.test(line)) {
      if (code) {
        out.push(html`<pre>${code.join('\n')}</pre>`);
        code = null;
      } else {
        flush();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    if (/^\s*\|.*\|/.test(line) && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[n + 1] ?? '')) {
      flush();
      const head = cells(line), rows = [];
      let k = n + 2;
      for (; /^\s*\|/.test(lines[k] ?? ''); k++) rows.push(cells(lines[k]));
      const right = head.map((_, c) => rows.length > 0 && rows.every(r => !r[c] || NUMERIC.test(r[c].replaceAll('*', ''))));
      out.push(html`<div class="tbl-wrap"><table class="tbl"><thead><tr>${head.map((h, c) => html`<th class=${right[c] ? 'r' : ''}>${inline(h)}</th>`)}</tr></thead><tbody>${rows.map(r => html`<tr>${head.map((_, c) => html`<td class=${right[c] ? 'r' : ''}>${inline(r[c] ?? '')}</td>`)}</tr>`)}</tbody></table></div>`);
      n = k - 1;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)/.exec(line), task = /^\s*[-*•]\s+\[([ xX])\]\s+(.*)/.exec(line), li = /^\s*([-*•]|\d+[.)、])\s+(.*)/.exec(line);
    if (h) {
      flush();
      out.push(h[1].length < 3 ? html`<h3>${inline(h[2])}</h3>` : html`<h4>${inline(h[2])}</h4>`);
    } else if (li) {
      const tag = /\d/.test(li[1]) ? 'ol' : 'ul';
      if (list?.tag !== tag || list.task !== !!task) {
        flush();
        list = { tag, items: [], task: !!task };
      }
      const done = task && task[1] !== ' ', at = n;
      list.items.push(task ? html`<li class=${done ? 'done' : ''}><label><input type="checkbox" checked=${done} disabled=${!onTask} onChange=${() => onTask?.(at)} /><span>${inline(task[2])}</span></label></li>` : html`<li>${inline(li[2])}</li>`);
    } else if (/^\s*>\s?/.test(line)) {
      flush();
      out.push(html`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`);
    } else if (/^\s*(---|\*\*\*)\s*$/.test(line)) {
      flush();
      out.push(html`<hr />`);
    } else if (line.trim()) {
      flush();
      out.push(html`<p>${inline(line)}</p>`);
    } else flush();
  }
  flush();
  if (code) out.push(html`<pre>${code.join('\n')}</pre>`);
  return html`<div class="md">${out}</div>`;
}
export const Inline = ({ text }) => inline(String(text ?? ''));
function inline(s) {
  const parts = [];
  const re = /(\[\[[A-Za-z0-9.^_-]{1,24}\]\]|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*[^*\s][^*]*\*)/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) parts.push(s.slice(last, m.index));
    const x = m[0];
    if (x.startsWith('[[')) parts.push(html`<${Ref} code=${x.slice(2, -2).toUpperCase()} />`);
    else if (x.startsWith('**')) parts.push(html`<strong>${x.slice(2, -2)}</strong>`);
    else if (x.startsWith('`')) parts.push(html`<code>${x.slice(1, -1)}</code>`);
    else if (x.startsWith('[')) {
      const [, label, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(x);
      parts.push(html`<a href=${url} target="_blank" rel="noopener noreferrer">${label}</a>`);
    } else parts.push(html`<em>${x.slice(1, -1)}</em>`);
    last = m.index + x.length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return parts;
}

function round(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? +v.toPrecision(6) : null;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
  return v;
}

export function AiPane({ prompt, data, webSearch = false }) {
  const [text, setText] = useState('');
  const [state, setState] = useState('run');
  const [error, setError] = useState('');
  const [sources, setSources] = useState([]);
  const ctl = useRef(null);
  const run = async () => {
    ctl.current?.abort();
    const c = (ctl.current = new AbortController());
    setText('');
    setError('');
    setSources([]);
    setState('run');
    const payload = data === undefined ? prompt : `${prompt}\n\n数据（JSON）：\n${JSON.stringify(round(typeof data === 'function' ? data() : data))}`;
    try {
      const r = await platform.ai.ask(payload, { system: SYSTEM, onText: t => !c.signal.aborted && setText(t), signal: c.signal, webSearch });
      if (c.signal.aborted) return;
      setText(r.text);
      setSources(r.sources);
      setState('done');
    } catch (e) {
      if (c.signal.aborted) return;
      if (e.partial) setText(e.partial);
      setError(e.message);
      setState('done');
    }
  };
  useEffect(() => {
    run();
    return () => ctl.current?.abort();
  }, []);
  return html`<div class="ai-pane">
    ${text ? html`<${Markdown} text=${text} />` : state === 'run' && html`<p class="muted ai-wait">正在分析…</p>`}
    ${error && html`<${Note} tone="warn">${error}<//>`}
    ${sources.length > 0 && html`<div class="ai-src"><strong>来源</strong>${sources.map(s => html`<a key=${s.url} href=${s.url} target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>`)}</div>`}
    <div class="row ai-act">
      ${state === 'run'
        ? html`<${Button} size="sm" icon="stop" onClick=${() => { ctl.current?.abort(); setState('done'); }}>停止<//>`
        : html`<${Button} size="sm" icon="refresh" onClick=${run}>重新分析<//>
          <${Button} size="sm" icon="copy" onClick=${async () => (await platform.copy(text)) && toast('已复制')}>复制<//>`}
      <span class="small muted">AI 生成，可能有误，不构成投资建议。</span>
    </div>
  </div>`;
}

export function askAI({ title = 'AI 解读', prompt, data, webSearch }) {
  openModal(() => html`<${AiPane} prompt=${prompt} data=${data} webSearch=${webSearch} />`, { title, width: 680 });
}

export function AskAI({ title = 'AI 解读', prompt, data, webSearch, size = 'sm', kind = 'default' }) {
  const p = usePlatform();
  if (!p.ai) return null;
  return html`<${Button} size=${size} kind=${kind} icon="spark" onClick=${() => askAI({ title, prompt, data, webSearch })}>${title}<//>`;
}
export { Icon };
