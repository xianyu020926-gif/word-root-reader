// 预警引擎：页面打开期间后台检查，触发后弹提示并写入 alertlog。
import { market } from './market.js';
import { store } from './store.js';
import { fmt, uid } from './format.js';

export const INDICATOR_ALERTS = [
  { key: 'rsi', name: 'RSI(14)', desc: 'RSI 数值达到设定水平' },
  { key: 'ma20', name: '20 日均线', desc: '价格相对 20 日均线的偏离，填 0 表示触及均线' },
  { key: 'ma60', name: '60 日均线', desc: '价格相对 60 日均线的偏离，填 0 表示触及均线' },
  { key: 'high52', name: '距 52 周高点', desc: '价格相对 52 周最高价的回撤，例如 −10%' },
  { key: 'vol', name: '量比', desc: '今日成交速度相对过去 5 日平均的倍数' },
];

function indicatorValue(key, symbol) {
  const bars = market.bars(symbol, '1d', { count: 380 });
  if (bars.length < 21) return NaN;
  const c = bars.map(b => b.c);
  const last = c[c.length - 1];
  const avg = n => c.slice(-n).reduce((a, x) => a + x, 0) / Math.min(n, c.length);
  if (key === 'ma20') return last / avg(20) - 1;
  if (key === 'ma60') return last / avg(60) - 1;
  if (key === 'high52') return last / Math.max(...bars.filter(b => b.t > bars[bars.length - 1].t - 365 * 86400000).map(b => b.h)) - 1;
  if (key === 'vol') {
    const v = bars.map(b => b.v);
    return v[v.length - 1] / (v.slice(-6, -1).reduce((a, x) => a + x, 0) / 5) / market.elapsed(symbol);
  }
  // Wilder RSI
  let up = 0, dn = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const u = Math.max(d, 0), w = Math.max(-d, 0);
    if (i <= 14) { up += u / 14; dn += w / 14; } else { up = (up * 13 + u) / 14; dn = (dn * 13 + w) / 14; }
  }
  return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
}

/** 当前值与是否满足；页面用它显示"距离触发" */
export function evaluate(alert) {
  const q = market.quote(alert.symbol);
  const v = alert.kind === 'pct' ? q.pct : alert.kind === 'indicator' ? indicatorValue(alert.indicator, alert.symbol) : q.price;
  const up = alert.op === '>=' || alert.op === 'crossUp';
  return { value: v, hit: Number.isFinite(v) && (up ? v >= alert.value : v <= alert.value) };
}

export function describe(alert) {
  const name = market.get(alert.symbol)?.name ?? alert.symbol;
  const op = alert.op === '>=' || alert.op === 'crossUp' ? '高于或等于' : '低于或等于';
  const ind = INDICATOR_ALERTS.find(i => i.key === alert.indicator);
  const what = alert.kind === 'pct' ? '当日涨跌幅' : alert.kind === 'indicator' ? ind?.name ?? '指标' : '价格';
  const val = alert.kind === 'price' ? fmt.price(alert.symbol, alert.value)
    : alert.kind === 'indicator' && (alert.indicator === 'rsi' || alert.indicator === 'vol') ? fmt.num(alert.value, 1) : fmt.pct(alert.value);
  return `${name} ${what}${op} ${val}`;
}

const lastHit = new Map(); // 重复预警要先离开再回来才算新一次
let timer = null;
export function checkAlerts(onHit) {
  for (const a of store.all('alerts')) {
    if (!a.active) continue;
    const { hit, value } = evaluate(a);
    const before = lastHit.get(a.id) ?? false;
    lastHit.set(a.id, hit);
    if (!hit || before) continue;
    if (a.triggeredAt && !a.repeat) continue;
    if (a.triggeredAt && Date.now() - a.triggeredAt < 60000) continue;
    const text = describe(a);
    store.patch('alerts', a.id, { triggeredAt: Date.now(), active: !!a.repeat });
    store.put('alertlog', { id: uid('al'), alertId: a.id, symbol: a.symbol, text, value, t: Date.now() });
    const log = store.all('alertlog');
    if (log.length > 200) store.remove('alertlog', [...log].sort((x, y) => x.t - y.t).slice(0, log.length - 200).map(x => x.id));
    onHit?.(a, text);
  }
}
export function startAlerts(onHit) {
  timer ??= setInterval(() => !document.hidden && checkAlerts(onHit), 5000);
}

/** 预警的当前值，按类型格式化 */
export const alertValue = (a, v) => (a.kind === 'price' ? fmt.price(a.symbol, v) : a.kind === 'pct' ? fmt.spct(v) : a.indicator === 'rsi' ? fmt.num(v, 1) : a.indicator === 'vol' ? `${fmt.num(v, 2)} 倍` : fmt.spct(v, 1));
/** 还差多少触发。gap ≤ 0 表示已满足；不同类型的 gap 折成可比较的小数，用来排序和画进度 */
export function alertGap(a, v) {
  const up = a.op === '>=' || a.op === 'crossUp';
  if (a.kind === 'price') {
    const gap = up ? a.value / v - 1 : 1 - a.value / v;
    return { gap, text: fmt.pct(gap) };
  }
  const d = up ? a.value - v : v - a.value;
  if (a.kind === 'indicator' && a.indicator === 'rsi') return { gap: d / 100, text: fmt.num(d, 1) };
  if (a.kind === 'indicator' && a.indicator === 'vol') return { gap: d / 10, text: `${fmt.num(d, 2)} 倍` };
  return { gap: d, text: `${fmt.num(d * 100, 2)} 个百分点` };
}
