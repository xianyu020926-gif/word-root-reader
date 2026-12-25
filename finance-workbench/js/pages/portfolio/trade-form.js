// 记一笔交易：自动带出价格和费用，保存前就能看到成交后的持仓与现金。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { priceAt } from '../../core/curve.js';
import { estimateFees, feePreset, marketOf } from '../../core/fees.js';
import { fmt, today, uid } from '../../core/format.js';
import { market } from '../../core/market.js';
import { store, useCollection, useDoc } from '../../core/store.js';
import { positions } from '../../lib/portfolio.js';
import { cashEffect } from '../../lib/portfolio-page.js';
import { Button, Check, DateInput, Disclosure, Field, Input, KV, NumInput, Seg, Select, SymbolPicker, openModal, toast } from '../../ui/kit.js';
import { newPortfolio } from './edit.js';
import { CCY_OPTIONS, nameOf, openInstrument } from './parts.js';

export const TYPES = { buy: '买入', sell: '卖出', dividend: '分红', split: '送转拆股', deposit: '入金', withdraw: '出金', fee: '费用', interest: '利息' };
const RATES = [['rate', '佣金', true], ['min', '最低佣金', false], ['stampBuy', '买入税', true], ['stampSell', '卖出税', true], ['other', '过户等规费', true]];
const EMPTY = { symbol: '', qty: NaN, price: NaN, fee: NaN, tax: NaN, amount: NaN, ratio: NaN, note: '' };
const num = v => (v === undefined || v === null || v === '' ? NaN : Number(v));

function TradeForm({ preset, close, onSaved }) {
  const portfolios = useCollection('portfolios'), all = useCollection('transactions'), [prefs, setPrefs] = useDoc('prefs');
  const editing = !!preset.id;
  const [f, setF] = useState(() => {
    const p = { type: 'buy', date: today(), currency: '', ...EMPTY, ...preset };
    for (const k of ['qty', 'price', 'fee', 'tax', 'amount', 'ratio']) p[k] = num(p[k]);
    return { ...p, portfolioId: portfolios.some(x => x.id === p.portfolioId) ? p.portfolioId : portfolios[0]?.id ?? '' };
  });
  // 用户改过的格子不再自动带出
  const [own, setOwn] = useState({ price: num(preset.price) > 0, fee: editing, tax: editing });
  const [tried, setTried] = useState(false), [short, setShort] = useState(false), [fund, setFund] = useState(false);
  const set = patch => setF(x => ({ ...x, ...patch })), mark = k => setOwn(x => ({ ...x, [k]: true }));

  const { type, symbol, date } = f, trade = type === 'buy' || type === 'sell', needs = trade || type === 'dividend' || type === 'split';
  const pf = portfolios.find(p => p.id === f.portfolioId), inst = needs && symbol ? market.get(symbol) : null, lot = inst?.lot || 1;
  const currency = (needs && inst?.currency) || f.currency || pf?.currency || prefs.currency || 'CNY';
  const shown = useMemo(() => (symbol ? (date >= today() ? market.quote(symbol)?.price : priceAt(symbol, date)) : NaN), [symbol, date]);
  const price = own.price ? f.price : Number.isFinite(shown) ? +shown.toFixed(inst?.dp ?? 4) : NaN;
  const est = trade && inst && f.qty > 0 && price > 0 ? estimateFees(inst, type, f.qty, price) : { fee: NaN, tax: NaN };
  const fee = own.fee ? f.fee : est.fee, tax = own.tax ? f.tax : est.tax;

  const draft = {
    id: f.id ?? 'draft', portfolioId: f.portfolioId, date, type, currency, note: f.note.trim(), ...(needs && { symbol }),
    ...(trade && { qty: f.qty, price, fee, tax }), ...(type === 'split' && { ratio: f.ratio }), ...(type === 'dividend' && { tax: f.tax }), ...(!trade && type !== 'split' && { amount: f.amount }),
  };
  for (const k of ['fee', 'tax']) if (!Number.isFinite(draft[k])) delete draft[k];
  const errors = {
    symbol: needs && !symbol && '请选择标的', date: !date ? '请选择日期' : date > today() && '日期不能晚于今天', currency: !currency && '请选择币种',
    qty: trade && !(f.qty > 0) && '数量要大于 0', price: trade && !(price > 0) && '请填写价格', ratio: type === 'split' && !(f.ratio > 0) && '请填写比例', amount: 'amount' in draft && !(f.amount > 0) && '金额要大于 0',
  };
  const valid = !Object.values(errors).some(Boolean);

  const mine = useMemo(() => all.filter(t => t.portfolioId === f.portfolioId), [all, f.portfolioId]);
  const others = useMemo(() => mine.filter(t => t.id !== f.id), [mine, f.id]);
  const opts = { method: pf?.method ?? 'avg', currency: pf?.currency };
  const before = useMemo(() => positions(others, { ...opts, asOf: date || undefined }), [others, date, pf]);
  const next = editing ? mine.map(t => (t.id === f.id ? draft : t)) : [...others, draft];
  const after = valid ? positions(next, { ...opts, asOf: date }) : null;
  const known = new Set(positions(others, opts).warnings.filter(w => w.kind === 'short').map(w => w.id));
  const shorts = valid ? positions(next, opts).warnings.filter(w => w.kind === 'short' && !known.has(w.id)) : [];
  const row = r => r?.list.find(p => p.symbol === symbol), a = row(before), b = row(after), held = a?.qty ?? 0;
  const funded = mine.some(t => t.type === 'deposit') || type === 'deposit', cash = before.cash[currency] ?? 0, left = after?.cash[currency] ?? 0;
  const lack = funded && after && left < -0.005 && left < cash ? -left : 0;
  const heldList = before.list.filter(p => p.qty > 0).slice(0, 10);

  const whole = q => +(Math.floor(q / lot + 1e-9) * lot).toFixed(8);
  const spend = () => {
    let q = whole(cash / price);
    for (let i = 0; i < 20 && q > 0; i++, q = whole(q - lot)) { const e = estimateFees(inst, 'buy', q, price); if (q * price + e.fee + e.tax <= cash) break; }
    return q;
  };
  const quick = type === 'sell' && held > 0 ? [['一半', whole(held / 2) || held], ['全部', held]] : type === 'buy' && funded && inst && cash > 0 && price > 0 && spend() > 0 ? [['用完现金', spend()]] : [];

  const save = again => {
    setTried(true);
    if (!valid || (shorts.length && !short)) return;
    let portfolioId = f.portfolioId;
    if (!pf) {
      const made = newPortfolio();
      store.put('portfolios', made);
      portfolioId = made.id;
    }
    const id = f.id ?? uid('t');
    if (lack && fund) store.put('transactions', { id: uid('t'), portfolioId, date, type: 'deposit', amount: Math.ceil(lack * 100) / 100, currency, note: '' });
    store.put('transactions', { ...draft, id, portfolioId });
    toast(`${editing ? '已更新' : '已记录'}：${TYPES[type]}${needs ? ` ${nameOf(symbol)}` : ''}${trade ? ` ${fmt.trim(f.qty)}` : ''}`);
    onSaved?.(portfolioId);
    if (!again) return close();
    setF(x => ({ ...x, ...EMPTY, id: undefined, portfolioId }));
    setOwn({}); setTried(false); setShort(false); setFund(false);
  };
  const err = k => (tried || (k === 'date' && date)) && errors[k];
  const rates = inst && feePreset(marketOf(inst)), key = marketOf(inst);
  const setRate = (k, v) => setPrefs({ fees: { ...prefs.fees, [key]: { ...prefs.fees?.[key], [k]: Number.isFinite(v) ? v : 0 } } });
  const arrow = (x, y) => html`${x} <span class="muted">→</span> <b>${y}</b>`, money = x => fmt.money(x, currency);

  return html`<div class="stack pf-trade">
    <${Seg} label="交易类型" items=${Object.entries(TYPES).map(([id, label]) => ({ id, label }))} value=${type} onChange=${t => set({ type: t })} />
    <div class="form">
      ${portfolios.length > 1 && html`<${Field} label="组合"><${Select} value=${f.portfolioId} onChange=${portfolioId => set({ portfolioId })} options=${portfolios.map(p => ({ value: p.id, label: p.name }))} label="组合" /><//>`}
      <${Field} label=${type === 'dividend' ? '到账日期' : '日期'} error=${err('date')}><${DateInput} value=${date} onChange=${d => set({ date: d })} max=${today()} /><//>
      ${needs && html`<${Field} label="标的" class="wide" error=${err('symbol')}>
        <${SymbolPicker} value=${symbol} onChange=${s => { set({ symbol: s, price: NaN }); setOwn(x => ({ ...x, price: false })); }} types=${['stock', 'etf', 'fund', 'bond', 'commodity', 'crypto', 'fx']} placeholder="代码或名称" label="标的" />
        <span class="pf-quick">${type !== 'buy' && heldList.map(p => html`<button key=${p.symbol} type="button" class="link" onClick=${() => set({ symbol: p.symbol })}>${nameOf(p.symbol)}</button>`)}<button type="button" class="link" onClick=${() => openInstrument(s => set({ symbol: s }))}>找不到？自建标的</button></span>
      <//>`}
      ${trade && html`<${Field} label="数量" error=${err('qty')} hint=${inst && lot > 1 ? `每手 ${fmt.trim(lot)}` : ''}>
          <${NumInput} value=${f.qty} onChange=${qty => set({ qty })} min=${0} step=${lot} label="数量" />
          ${quick.length > 0 && html`<span class="pf-quick">${quick.map(([label, q]) => html`<button key=${label} type="button" class="link" onClick=${() => set({ qty: q })}>${label} ${fmt.trim(q)}</button>`)}</span>`}
        <//>
        <${Field} label=${`价格（${currency}）`} error=${err('price')} hint=${!own.price && price > 0 ? (date >= today() ? '已填入当前价' : '已填入当日收盘价') : ''}><${NumInput} value=${price} onChange=${v => { mark('price'); set({ price: v }); }} min=${0} dp=${inst?.dp} label="价格" /><//>
        <${Field} label="手续费" hint=${own.fee ? html`<button type="button" class="link" onClick=${() => setOwn(x => ({ ...x, fee: false }))}>按费率估算</button>` : '按费率估算，可以改'}><${NumInput} value=${fee} onChange=${v => { mark('fee'); set({ fee: v }); }} min=${0} label="手续费" /><//>
        <${Field} label="税费" hint=${own.tax ? html`<button type="button" class="link" onClick=${() => setOwn(x => ({ ...x, tax: false }))}>按费率估算</button>` : ''}><${NumInput} value=${tax} onChange=${v => { mark('tax'); set({ tax: v }); }} min=${0} label="税费" /><//>`}
      ${type === 'split' && html`<${Field} label="1 股变为几股" error=${err('ratio')} hint="10 送 10 填 2；10 送 3 填 1.3；10 股并 1 股填 0.1"><${NumInput} value=${f.ratio} onChange=${ratio => set({ ratio })} min=${0} label="1 股变为几股" /><//>`}
      ${'amount' in draft && html`<${Field} label=${`${type === 'dividend' ? '税前金额' : '金额'}（${currency}）`} error=${err('amount')} hint=${type === 'dividend' && held > 0 && f.amount > 0 ? `合每股 ${fmt.num(f.amount / held, 4)}` : ''}><${NumInput} value=${f.amount} onChange=${amount => set({ amount })} min=${0} label="金额" /><//>`}
      ${type === 'dividend' && html`<${Field} label="代扣税"><${NumInput} value=${f.tax} onChange=${v => set({ tax: v })} min=${0} label="代扣税" /><//>`}
      ${!needs && html`<${Field} label="币种" error=${err('currency')}><${Select} value=${currency} onChange=${c => set({ currency: c })} options=${CCY_OPTIONS} label="币种" /><//>`}
      <${Field} label="备注" class="wide"><${Input} value=${f.note} onInput=${note => set({ note })} placeholder="理由、单号等" /><//>
    </div>
    ${trade && inst && html`<${Disclosure} title=${`费率：${rates.name}`}><div class="form">${RATES.map(([k, label, pct]) => html`<${Field} key=${k} label=${label}><${NumInput} value=${rates[k]} onChange=${v => setRate(k, v)} min=${0} pct=${pct} dp=${pct ? 4 : 2} label=${label} /><//>`)}</div><//>`}
    ${after && html`<div class="pf-preview"><h4>成交后</h4><${KV} cols=${2} items=${[
      ...(needs ? [['持仓', arrow(fmt.trim(held), fmt.trim(b?.qty ?? 0))]] : []),
      ...(trade || type === 'split' ? [['平均成本', arrow(held ? fmt.price(symbol, a.avgCost) : '—', b?.qty ? fmt.price(symbol, b.avgCost) : '—')]] : []),
      ['现金变动', fmt.smoney(cashEffect(draft), currency)],
      ['现金', funded ? arrow(money(cash), money(left)) : '未记入金，买入所需资金视为自动投入'],
      ...(type === 'sell' && held > 0 ? [['本笔盈亏', html`<b class=${(b?.realized ?? 0) - a.realized >= 0 ? 'up' : 'down'}>${fmt.smoney((b?.realized ?? 0) - a.realized, currency)}</b>`]] : []),
    ]} /></div>`}
    ${shorts.length > 0 && html`<div class="pf-warn"><p>${shorts[0].id === draft.id ? `卖出超过当时持有的 ${fmt.trim(held)}，会变成做空。` : '这样修改后，之后有卖出超过持有的数量。'}</p><${Check} checked=${short} onChange=${setShort} label="确认做空" />${tried && !short && html`<p class="pf-err">勾选后才能保存。</p>`}</div>`}
    ${lack > 0 && html`<div class="pf-warn"><p>现金不足，差 ${money(lack)}。</p><${Check} checked=${fund} onChange=${setFund} label="同时记一笔入金" /></div>`}
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//>${!editing && html`<${Button} onClick=${() => save(true)}>保存并继续<//>`}<${Button} kind="primary" onClick=${() => save(false)}>保存<//></div>
  </div>`;
}

export const openTrade = (preset = {}, onSaved) => openModal(({ close }) => html`<${TradeForm} preset=${preset} close=${close} onSaved=${onSaved} />`, { title: preset.id ? '修改交易' : '记一笔交易', width: 640 });
