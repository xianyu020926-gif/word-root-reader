// 汇率换算。所有页面的跨币种折算都走这里，不用模拟市场里会跳动的汇率。
import { CURRENCIES, REF_DATE } from './currencies.js';
import { store } from './store.js';

const base = Object.fromEntries(CURRENCIES.map(c => [c.code, c.perUSD]));

function table() {
  const saved = store.getDoc('prefs').fx;
  return saved?.rates ? { ...base, ...saved.rates } : base;
}

export const fx = {
  list: CURRENCIES,
  /** 1 单位 from 等于多少 to */
  rate(from, to) {
    if (from === to) return 1;
    const t = table();
    return t[to] / t[from];
  },
  convert(x, from, to) {
    return from === to ? x : x * fx.rate(from, to);
  },
  info() {
    const saved = store.getDoc('prefs').fx;
    return saved?.rates
      ? { source: saved.source || '手动设置', date: saved.date || '', sourceUrl: saved.url || '' }
      : { source: '欧洲央行参考汇率（内置，新台币为估计值）', date: REF_DATE, sourceUrl: '' };
  },
  /** rates：{CNY: 7.0, …}，每 1 美元折合 */
  setRates(rates, { source = '手动设置', date = '', url = '' } = {}) {
    const clean = {};
    for (const [code, v] of Object.entries(rates)) {
      if (base[code] !== undefined && Number.isFinite(v) && v > 0) clean[code] = v;
    }
    clean.USD = 1;
    const prev = store.getDoc('prefs').fx?.rates ?? {};
    store.setDoc('prefs', { fx: { rates: { ...prev, ...clean }, source, date, url } });
  },
  reset() {
    store.setDoc('prefs', { fx: null });
  },
};
