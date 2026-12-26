// 路由只用 #页面名。参数放内存，当前标的另存，刷新后仍在。
import { useEffect, useReducer } from '../vendor/preact.js';

const HOME = 'home';
const subs = new Set();
let params = {};
let known = null;
let symbol = 'XLBD';
try {
  symbol = localStorage.getItem('fw.ui.symbol') || symbol;
} catch { /* 忽略 */ }

const read = () => {
  const id = location.hash.replace(/^#/, '');
  return /^[a-z][a-z0-9-]*$/.test(id) && (!known || known.has(id)) ? id : HOME;
};
let id = typeof location === 'undefined' ? HOME : read();
let version = 0;
const emit = () => { version++; subs.forEach(fn => fn()); };

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const next = read();
    if (next !== id) {
      id = next;
      params = pending ?? {};
    }
    pending = null;
    emit();
  });
}
let pending = null;

export const setPages = ids => {
  known = new Set(ids);
  id = read();
};

export function setSymbol(s) {
  if (!s || s === symbol) return;
  symbol = s;
  try { localStorage.setItem('fw.ui.symbol', s); } catch { /* 忽略 */ }
  emit();
}
export const getSymbol = () => symbol;
export const here = () => ({ id, params });

export function go(next, p = {}) {
  if (p.symbol) setSymbol(p.symbol);
  if (next === id) {
    params = p;
    emit();
    return;
  }
  pending = p;
  location.hash = next;
}

function useRouter() {
  const [, force] = useReducer(x => x + 1, 0);
  const seen = version;
  useEffect(() => {
    // 画完到开始监听之间的跳转也要跟上（启动时恢复上次的页面就在这个空档里）
    if (version !== seen) force();
    subs.add(force);
    return () => subs.delete(force);
  }, []);
}
export function useRoute() {
  useRouter();
  return { id, params };
}
export function useSymbol() {
  useRouter();
  return [symbol, setSymbol];
}
