// 估值模型：汇总、现金流折现、现价隐含假设、同行倍数、股利与剩余收益、我的估值。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { Button, Change, DemoNote, Page, SymbolPicker, Tabs, useLocal } from '../ui/kit.js';
import { market, useTick } from '../core/market.js';
import { useCollection } from '../core/store.js';
import { go } from '../core/router.js';
import { fmt } from '../core/format.js';
import { assume, factsFrom, factsFromForm, summary } from '../lib/valuation-page.js';
import { peersOf } from './company/shared.js';
import { askFacts } from './valuation/company.js';
import { Assumptions, DcfTab } from './valuation/dcf.js';
import { ReverseTab } from './valuation/reverse.js';
import { RelativeTab } from './valuation/relative.js';
import { EquityTab } from './valuation/equity.js';
import { SavedTab, SummaryTab, saveValuation } from './valuation/summary.js';

const RF = { CNY: 'CN10Y', USD: 'US10Y', HKD: 'US10Y', JPY: 'JP10Y' };
const env = ccy => ({ rf: +((market.quote(RF[ccy] ?? 'US10Y')?.price ?? 2.5) / 100).toFixed(4) });
const EXTRA = 'fw.ui.co-extra'; // 公司研究页用 useLocal('co-extra') 存的同行名单
const extraPeers = symbol => { try { return JSON.parse(localStorage.getItem(EXTRA) ?? '{}')[symbol] ?? []; } catch { return []; } };
const factsOf = (symbol, form) => { const st = symbol && market.statements(symbol); return st ? factsFrom({ inst: market.get(symbol), f: market.fundamentals(symbol), st, closes: market.closes(symbol).c }) : form ? factsFromForm(form) : null; };

export default function Valuation({ params }) {
  const saved = useCollection('valuations'), tick = useTick(15000);
  const [tab, setTab] = useLocal('va-tab', 'sum'), [cur, setCur] = useLocal('va-cur', { symbol: 'XLBD', over: {}, form: null });
  useEffect(() => { if (params?.symbol && market.statements(params.symbol)) setCur(c => (c.symbol === params.symbol ? c : { symbol: params.symbol, over: {}, form: null })); if (params?.tab) setTab(params.tab); }, [params]);
  const valid = cur.symbol ? !!market.statements(cur.symbol) : !!cur.form, symbol = valid ? cur.symbol : 'XLBD', form = valid ? cur.form : null, over = valid ? cur.over : {};
  const f = useMemo(() => factsOf(symbol, form), [symbol, form, tick]), peers = useMemo(() => (symbol ? peersOf(symbol, extraPeers(symbol)) : []), [symbol, tick]), a = useMemo(() => assume(f, over, env(f.currency)), [f, over]);
  const set = patch => setCur({ symbol, form, over: { ...over, ...patch } }), reset = () => setCur({ symbol, form, over: {} });
  const custom = () => askFacts(form ?? {}, x => { setCur({ symbol: '', form: x, over: {} }); });
  const resolve = v => { const vf = factsOf(v.symbol, v.inputs?.form); if (!vf) return { center: NaN, price: NaN }; const p = v.symbol ? peersOf(v.symbol, extraPeers(v.symbol)) : []; return { center: summary(vf, assume(vf, v.inputs?.a ?? {}, env(vf.currency)), p).center, price: vf.price }; };
  const formView = html`<${Assumptions} f=${f} a=${a} set=${set} reset=${reset} changed=${Object.keys(over).length > 0} />`;
  const quote = symbol && market.quote(symbol);
  return html`<${Page} title="估值模型" actions=${html`<${Button} icon="edit" onClick=${custom}>${symbol ? '估真实公司' : '修改公司数据'}<//>`}>
    <${DemoNote} names=${['valuations']} />
    <div class="co-head"><div class="co-pick"><${SymbolPicker} types=${['stock']} value=${symbol} placeholder=${form ? form.name || '自定义公司' : undefined} onChange=${s => s && market.statements(s) && setCur({ symbol: s, over: {}, form: null })} label="选择公司" /></div>
      <div class="co-id"><span class="co-px"><b class="num">${fmt.num(f.price, f.price >= 1000 ? 0 : 2)}</b> ${quote ? html`<${Change} value=${quote.change} pct=${quote.pct} />` : f.currency}</span><span class="muted">${symbol ? `${f.name}，市值 ${fmt.compact(f.price * f.shares * 1e8, 1)} ${f.currency}，模拟公司` : `${f.name}，数据由你填写`}</span></div>
      <div class="row co-act">${symbol && html`<${Button} size="sm" icon="building" onClick=${() => go('company', { symbol })}>看财报<//>`}</div></div>
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'sum', label: '汇总' }, { id: 'dcf', label: '现金流折现' }, { id: 'rev', label: '现价隐含了什么' }, { id: 'rel', label: '同行倍数' }, { id: 'eq', label: '股利与剩余收益' }, { id: 'mine', label: '我的估值', count: saved.length || undefined }]} />
    ${tab === 'dcf' ? html`<${DcfTab} f=${f} a=${a} set=${set} form=${formView} />` : tab === 'rev' ? html`<${ReverseTab} f=${f} a=${a} peers=${peers} form=${formView} />` : tab === 'rel' ? html`<${RelativeTab} key=${symbol} f=${f} a=${a} set=${set} peers=${peers} />` : tab === 'eq' ? html`<${EquityTab} f=${f} a=${a} set=${set} />`
      : tab === 'mine' ? html`<${SavedTab} resolve=${resolve} onOpen=${v => { setCur({ symbol: v.symbol, form: v.inputs?.form ?? null, over: v.inputs?.a ?? {} }); setTab('sum'); }} />` : html`<${SummaryTab} f=${f} a=${a} set=${set} peers=${peers} onSave=${() => saveValuation({ f, a, over, form, peers })} />`}
  <//>`;
}
