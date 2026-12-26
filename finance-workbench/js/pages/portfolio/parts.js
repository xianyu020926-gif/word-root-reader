// 投资组合各页共用：币种、分类口径、慢速持仓、单元格、自建标的与手动报价。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { clamp, fmt, today } from '../../core/format.js';
import { holdings } from '../../core/holdings.js';
import { market, TYPE_NAME, useTick } from '../../core/market.js';
import { useCollection, useDoc } from '../../core/store.js';
import { UNIVERSE } from '../../core/universe.js';
import { Button, DateInput, Field, Input, NumInput, Select, openModal, toast } from '../../ui/kit.js';

export const CCY_NAME = { CNY: '人民币', HKD: '港元', USD: '美元', JPY: '日元', EUR: '欧元', GBP: '英镑' };
export const CCY_OPTIONS = Object.entries(CCY_NAME).map(([value, label]) => ({ value, label: `${label} ${value}` }));
export const INDEXES = UNIVERSE.filter(x => x.type === 'index');
export const nameOf = symbol => market.get(symbol)?.name ?? symbol;

const RAW = new Map(UNIVERSE.map(x => [x.symbol, x]));
export const rawOf = symbol => RAW.get(symbol);
/** ETF 跟踪的指数或商品；不是跟踪型 ETF 时为 undefined */
export const trackOf = symbol => RAW.get(symbol)?.sim?.track;

const CLASS = { stock: '股票', index: '股票', bond: '债券', rate: '债券', commodity: '商品', crypto: '加密资产', fx: '外汇' };
const REGION = { CNY: '中国内地', HKD: '中国香港', USD: '美国', JPY: '日本', EUR: '欧元区', GBP: '英国' };
export function assetClass(symbol) {
  const type = market.get(trackOf(symbol) ?? symbol)?.type;
  if (type === 'etf' && RAW.has(symbol)) return RAW.get(symbol).sim?.rateBeta ? '债券' : '股票';
  return CLASS[type] ?? TYPE_NAME[type] ?? '其他';
}
/** 穿透到跟踪标的后的币种：用人民币买的美股 ETF 算美元 */
export const lookCurrency = p => market.get(trackOf(p.symbol))?.currency ?? p.currency;
export const GROUPS = [
  { id: 'class', label: '资产类别', of: p => assetClass(p.symbol) },
  { id: 'sector', label: '行业', of: p => p.sector || assetClass(p.symbol) },
  { id: 'currency', label: '币种', of: p => CCY_NAME[p.currency] ?? p.currency },
  { id: 'region', label: '地区', of: p => (['商品', '加密资产', '外汇'].includes(assetClass(p.symbol)) ? '全球' : REGION[lookCurrency(p)] ?? '其他') },
  { id: 'symbol', label: '单个标的', of: p => p.name || p.symbol },
];

/** 不需要每秒跳动的页签用这个：默认 5 秒刷新一次 */
export function useSlowHoldings(id, ms = 5000) {
  const tick = useTick(ms), a = useCollection('transactions'), b = useCollection('portfolios'), c = useCollection('instruments'), [prefs] = useDoc('prefs');
  return useMemo(() => holdings(id), [id, tick, a, b, c, prefs]);
}

export const Two = ({ a, b, tone = 'muted' }) => html`<span class="pf-two"><span class=${typeof a === 'string' && a.length <= 10 && !a.includes(' ') ? 'nowrap' : ''}>${a}</span><small class=${tone}>${b}</small></span>`;
export const Bar = ({ value, max = 1 }) => html`<span class="pf-bar"><i style=${`width:${clamp(value / max || 0, 0, 1) * 100}%`}></i><b>${fmt.pct(value, 1)}</b></span>`;

/* ───────────── 自建标的与手动报价 ───────────── */

const KINDS = ['stock', 'etf', 'fund', 'bond', 'crypto'].map(value => ({ value, label: TYPE_NAME[value] ?? value }));
export const KIND_OPTIONS = KINDS;
/** 自建标的的默认字段：基金净值 4 位小数，ETF 3 位，其余 2 位 */
export const KIND_BASE = type => ({ sector: '', lot: 1, dp: { fund: 4, etf: 3 }[type] ?? 2 });
export const guessKind = (name = '') => (/ETF/i.test(name) ? 'etf' : /基金|混合|联接|货币|指数[AC]?$/.test(name) ? 'fund' : /债/.test(name) ? 'bond' : 'stock');

function InstrumentForm({ close, onDone }) {
  const [f, setF] = useState({ symbol: '', name: '', type: 'stock', currency: 'CNY', price: NaN }), [tried, setTried] = useState(false);
  const set = patch => setF(x => ({ ...x, ...patch })), symbol = f.symbol.trim().toUpperCase();
  const error = !symbol ? '请填写代码' : market.get(symbol) ? '这个代码已经存在' : '';
  const save = () => {
    setTried(true);
    if (error) return;
    market.addCustom({ symbol, name: f.name.trim() || symbol, type: f.type, currency: f.currency, ...KIND_BASE(f.type) });
    if (f.price > 0) market.setManualPrice(symbol, f.price, { date: today(), source: '手动' });
    close();
    onDone?.(symbol);
  };
  return html`<div class="form">
    <${Field} label="代码" error=${tried && error}><${Input} value=${f.symbol} onInput=${v => set({ symbol: v })} placeholder="例如 600519" /><//>
    <${Field} label="名称"><${Input} value=${f.name} onInput=${v => set({ name: v })} /><//>
    <${Field} label="类型"><${Select} value=${f.type} onChange=${v => set({ type: v })} options=${KINDS} label="类型" /><//>
    <${Field} label="币种"><${Select} value=${f.currency} onChange=${v => set({ currency: v })} options=${CCY_OPTIONS} label="币种" /><//>
    <${Field} label="最新价" hint="之后可以在持仓里随时更新，也可以在数据页导入历史价格。"><${NumInput} value=${f.price} onChange=${v => set({ price: v })} min=${0} label="最新价" /><//>
  </div><div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${save}>建立标的<//></div>`;
}
export const openInstrument = onDone => openModal(({ close }) => html`<${InstrumentForm} close=${close} onDone=${onDone} />`, { title: '自建标的', width: 480 });

function PriceForm({ symbol, price, close }) {
  const [v, setV] = useState(price), [date, setDate] = useState(today());
  const ok = v > 0 && date && date <= today();
  const save = () => {
    if (!ok) return;
    market.setManualPrice(symbol, v, { date, source: '手动' });
    close();
    toast(`${nameOf(symbol)} 的价格已更新`);
  };
  return html`<div class="form">
    <${Field} label=${`价格（${market.get(symbol)?.currency ?? ''}）`}><${NumInput} value=${v} onChange=${setV} min=${0} label="价格" /><//>
    <${Field} label="价格日期" error=${date > today() && '日期不能晚于今天'}><${DateInput} value=${date} onChange=${setDate} max=${today()} /><//>
  </div><div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!ok} onClick=${save}>更新价格<//></div>`;
}
export const openPrice = (symbol, price) => openModal(({ close }) => html`<${PriceForm} symbol=${symbol} price=${price} close=${close} />`, { title: `更新价格：${nameOf(symbol)}`, width: 420 });
