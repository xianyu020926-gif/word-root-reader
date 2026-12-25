import { fmt } from '../../core/format.js';

export const num = (k, label, def, extra = {}) => ({ k, label, def, type: 'num', ...extra });
export const sel = (k, label, def, options, extra = {}) => ({ k, label, def, type: 'select', options: options.map(o => (Array.isArray(o) ? { value: o[0], label: o[1] } : o)), ...extra });
export const text = (k, label, def, extra = {}) => ({ k, label, def, type: 'text', rows: 5, ...extra });
export const date = (k, label, def, extra = {}) => ({ k, label, def, type: 'date', ...extra });
export const money = x => (Number.isFinite(x) ? fmt.num(x, Math.abs(x) >= 1e5 ? 0 : 2) : '—');
export const n0 = x => fmt.num(x, 0);
export const lines = s => String(s ?? '').split(/\n/).map(x => x.trim()).filter(Boolean);
/** 从自由文本里取数字；千分位逗号（1,000）保留为一个数 */
export const numbers = s => String(s ?? '').replace(/(\d),(?=\d{3}(\D|$))/g, '$1').split(/[\s,，;；、]+/).filter(Boolean).map(Number).filter(Number.isFinite);
