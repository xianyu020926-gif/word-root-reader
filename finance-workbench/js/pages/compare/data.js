// 对比页的数据：取日线、折成同一种货币、对齐日期、截取区间；以及各标签页共用的选择控件。
import { html, useMemo, useRef, useState } from '../../vendor/preact.js';
import { IconButton, Select } from '../../ui/kit.js';
import { colorAt } from '../../charts/basic.js';
import { market, useHistory, useTick } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { align, clip, rangeFrom } from '../../lib/compare.js';

export const MAX = 8;
export const day = t => new Date(t).toISOString().slice(0, 10);
const real = s => s.startsWith('H.');
/** 利率和 VIX 不是能持有的资产，涨跌幅只是数值本身的变化 */
export const isLevel = i => i.type === 'rate' || i.symbol === 'H.VIX';
const noFx = i => isLevel(i) || i.type === 'fx' || i.kind === 'fx';

const PAIR = { CNY: ['USDCNY', true], HKD: ['USDHKD', true], JPY: ['USDJPY', true], EUR: ['EURUSD'], GBP: ['GBPUSD'], AUD: ['AUDUSD'] };
/** 每一天一单位货币值多少美元。模拟标的用模拟汇率，真实历史用真实汇率；早于汇率数据的日子用最早的值 */
function inUsd(ccy, t, hist) {
  const [name, inverse] = PAIR[ccy] ?? [], inst = name && market.get((hist ? 'H.' : '') + name);
  if (!inst) return t.map(() => fx.rate(ccy, 'USD'));
  const s = market.closes(inst.symbol);
  let i = 0;
  return t.map(x => { while (i + 1 < s.t.length && s.t[i + 1] <= x) i++; return inverse ? 1 / s.c[i] : s.c[i]; });
}
function closesIn(inst, base) {
  let s = market.closes(inst.symbol);
  if (s.c.some(x => !(x > 0))) { const keep = [...s.c.keys()].filter(i => s.c[i] > 0); s = { t: keep.map(i => s.t[i]), c: keep.map(i => s.c[i]), cut: s.c.length - keep.length }; }
  if (base === 'local' || inst.currency === base || noFx(inst)) return s;
  const t = Array.from(s.t), h = real(inst.symbol), a = inUsd(inst.currency, t, h), b = inUsd(base, t, h);
  return { ...s, t, c: Array.from(s.c, (x, i) => (x * a[i]) / b[i]) };
}

const ms = (d, none) => (typeof d === 'number' ? d : d ? Date.parse(d) : none);
/** 一组标的在同一区间里的收盘价。区间从共同的最后一天往回数，真实历史样本也能选"1 年" */
export function load(symbols, { base = 'local', range = 'all', from, to } = {}) {
  const all = symbols.map(s => market.get(s)).filter(Boolean).map(inst => ({ inst, ...closesIn(inst, base) })).filter(s => s.t.length > 1);
  const joint = align(all);
  if (!joint.t.length) return { all, t: [], c: [] };
  return { all, ...(range === 'custom' ? clip(joint, ms(from, -Infinity), ms(to, Infinity)) : clip(joint, rangeFrom(range, joint.t[joint.t.length - 1]))) };
}

export function useSeries(symbols, opts) {
  const hist = useHistory(), tick = useTick(60000);
  const slots = useRef({}); // 颜色跟着标的走：删掉一个，其余的不变色
  return useMemo(() => {
    const keep = {};
    for (const s of symbols) if (slots.current[s] != null) keep[s] = slots.current[s];
    for (const s of symbols) if (keep[s] == null) { let k = 0; while (Object.values(keep).includes(k)) k++; keep[s] = k; }
    slots.current = keep;
    const { all, t, c } = load(symbols, opts);
    const first = opts.base !== 'local' && all.some(s => real(s.inst.symbol) && !noFx(s.inst)) ? market.closes('H.USDCNY').t[0] : NaN;
    return {
      cut: all.filter(s => s.cut).map(s => `${s.inst.name}有 ${s.cut} 天收盘价不是正数，算不出涨跌幅，已跳过。`).join(''),
      mixed: all.some(s => real(s.inst.symbol)) && !all.every(s => real(s.inst.symbol)),
      wait: !hist && symbols.some(real), t, c, earlyFx: t[0] < first ? day(first) : '',
      items: all.map(({ inst }) => ({ symbol: inst.symbol, name: inst.name, inst, color: colorAt(keep[inst.symbol]) })),
      spans: all.map(s => ({ name: s.inst.name, from: day(s.t[0]), to: day(s.t[s.t.length - 1]) })),
      missing: symbols.filter(s => !all.some(x => x.inst.symbol === s)),
    };
  }, [symbols.join(), opts.base, opts.range, opts.from, opts.to, hist, tick]);
}

/** 选一对标的，几个标签页共用同一对 */
export function usePair(items) {
  const [pair, set] = useState([]);
  const ok = s => items.some(i => i.symbol === s);
  const a = ok(pair[0]) ? pair[0] : items[0]?.symbol;
  const b = ok(pair[1]) && pair[1] !== a ? pair[1] : items.find(i => i.symbol !== a)?.symbol;
  const options = items.map(i => ({ value: i.symbol, label: i.name }));
  const bar = (la, lb) => html`<span class="cp-two"><${Select} label=${la} value=${a} onChange=${s => set(s === b ? [b, a] : [s, b])} options=${options} /><${IconButton} icon="swap" label="互换" onClick=${() => set([b, a])} /><${Select} label=${lb} value=${b} onChange=${s => set(s === a ? [b, a] : [a, s])} options=${options} /></span>`;
  const ia = items.findIndex(i => i.symbol === a), ib = items.findIndex(i => i.symbol === b);
  return { set, bar, ia, ib, A: items[ia], B: items[ib] };
}
/** 选一个标的 */
export function useOne(items) {
  const [symbol, set] = useState('');
  const i = Math.max(0, items.findIndex(x => x.symbol === symbol));
  return { i, item: items[i], set, bar: html`<${Select} label="标的" value=${items[i]?.symbol} onChange=${set} options=${items.map(x => ({ value: x.symbol, label: x.name }))} />` };
}
export const FREQ = [{ id: 'd', label: '按日' }, { id: 'w', label: '按周' }];
