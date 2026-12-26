// 页面重新载入时（工作台更新、误刷新），把所在页面、滚动位置和弹窗里还没保存的内容带到新页面。
// 在 claude.ai 上由 claude.hot 交接；没有交接到时用 sessionStorage 里的那份。
import { go, here } from './router.js';
import { toast } from '../ui/kit.js';

const MAX_AGE = 30 * 60000;
const KEY = 'fw.resume';
const KEPT_AGE = 60000;
const ticks = e => e.type === 'checkbox' || e.type === 'radio';
const label = e => e.getAttribute('aria-label') || e.closest('label')?.textContent.trim() || '';
const fields = d => [...d.querySelectorAll('input,textarea,select')].filter(e => !e.readOnly && !e.disabled && !['password', 'file'].includes(e.type));
const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

function readForm() {
  const d = [...document.querySelectorAll('dialog[open]')].pop();
  if (!d) return null;
  const seen = {};
  const list = fields(d).filter(label).map(e => {
    const key = label(e);
    seen[key] = (seen[key] ?? -1) + 1;
    return { key, nth: seen[key], value: ticks(e) ? e.checked : e.value };
  });
  return list.length ? { title: d.getAttribute('aria-label'), list } : null;
}

export function snapshot() {
  const { id, params } = here();
  const form = readForm();
  const { action, ...rest } = params;
  return { id, params: form && action ? params : rest, y: Math.round(scrollY), form, at: Date.now() };
}

/** 离开页面时留一份，紧接着的重新载入可以取回。换版本时新页面先载入、旧页面后撤走，所以平时每秒也存一次 */
export function keepOnLeave() {
  const save = () => {
    try { sessionStorage.setItem(KEY, JSON.stringify(snapshot())); } catch { /* 没有存储时不留 */ }
  };
  addEventListener('pagehide', save);
  setInterval(() => { if (!document.hidden) save(); }, 1000);
}
export function kept() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return Date.now() - s?.at < KEPT_AGE ? s : null;
  } catch {
    return null;
  }
}

async function fill(d, list) {
  await frame();
  for (const { key, nth, value } of list) {
    // 前面的选择可能改变后面的字段，所以每次都重新找
    const e = fields(d).filter(x => label(x) === key)[nth];
    if (!e || (ticks(e) ? e.checked : e.value) === value) continue;
    if (ticks(e)) e.click();
    else if (e.getAttribute('role') === 'combobox') {
      if (!value) continue;
      e.focus();
      e.value = value.split(' ').pop();
      e.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
      e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    } else {
      e.value = value;
      e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }
    await frame();
  }
}

export async function resume(s) {
  if (!s?.id || !(Date.now() - s.at < MAX_AGE)) return;
  go(s.id, s.params ?? {});
  if (s.form) {
    const find = () => [...document.querySelectorAll('dialog')].find(d => d.getAttribute('aria-label') === s.form.title);
    const watch = new MutationObserver(() => {
      const d = find();
      if (!d) return;
      watch.disconnect();
      fill(d, s.form.list);
    });
    watch.observe(document.body, { childList: true });
    setTimeout(() => watch.disconnect(), MAX_AGE);
    setTimeout(() => { if (!find()) toast(`页面重新载入了。「${s.form.title}」里没保存的内容还在，重新打开就会填回去`, { ms: 9000 }); }, 1500);
  }
  // 页面内容是逐步画出来的，高度够了再滚
  for (let i = 0; s.y > 0 && i < 40; i++) {
    await new Promise(r => setTimeout(r, 75));
    if (document.documentElement.scrollHeight - innerHeight >= s.y) {
      scrollTo(0, s.y);
      return;
    }
  }
}
