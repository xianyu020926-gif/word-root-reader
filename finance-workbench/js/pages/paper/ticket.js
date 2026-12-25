import { html, useEffect, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Field, Input, KV, Note, Seg, Select, confirmBox, toast } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { ORDER_TYPES, check } from '../../lib/paper.js';
import { paper } from '../../core/paper.js';
import { estimateFees } from '../../core/fees.js';
import { fx } from '../../core/fx.js';
import { market, useQuote } from '../../core/market.js';
import { fmt } from '../../core/format.js';

export function Ticket({ symbol, p, pick }) {
  const q = useQuote(symbol), inst = market.get(symbol);
  const dp = inst?.dp ?? 2, at = x => +Number(x).toFixed(dp);
  const lot = inst?.lot ?? 1;
  const [v, set] = useState(() => ({ side: 'buy', type: 'market', qty: lot * (inst?.type === 'crypto' ? 100 : 1) || 1, price: at(q.price), stop: at(q.price * 1.02), trail: 0.05, tp: NaN, sl: NaN, note: '' }));
  const put = x => set(s => ({ ...s, ...x }));
  useEffect(() => { if (pick) put(v.type === 'stop' ? { stop: pick.price } : { type: 'limit', price: pick.price }); }, [pick]);
  const s = p.demo ? null : p.state;
  const ccy = s?.currency ?? 'CNY', k = fx.rate(inst?.currency ?? ccy, ccy);
  const pos = p.demo ? null : p.positions.find(x => x.symbol === symbol);
  const ref = v.type === 'limit' ? v.price : v.type === 'stop' ? v.stop : q.price;
  const { fee, tax } = estimateFees(inst, v.side, v.qty, ref);
  const power = p.demo || !p.account ? 1000000 : p.account.power, equity = p.demo || !p.account ? 1000000 : p.account.equity;
  const order = { symbol, side: v.side, type: v.type, qty: v.qty, note: v.note.trim(), ...(v.type === 'limit' ? { price: v.price } : v.type === 'stop' ? { stop: v.stop } : v.type === 'trail' ? { trail: v.trail } : {}), ...(v.type !== 'trail' && v.tp > 0 ? { tp: v.tp } : {}), ...(v.type !== 'trail' && v.sl > 0 ? { sl: v.sl } : {}) };
  const closing = pos && (pos.qty > 0) === (v.side === 'sell');
  const error = s ? check(s, order, paper.env) : v.side === 'sell' ? '没有持仓可卖' : v.qty * ref * k > power ? '购买力不足' : '';
  const max = closing ? pos.sellable : power * 0.998 / (ref * k);
  const share = f => { const raw = max * f, unit = closing ? Math.min(lot, max) : lot; put({ qty: +(Math.floor(raw / unit + 1e-9) * unit).toFixed(6) || (closing ? pos.sellable : 0) }); };
  const loss = v.sl > 0 && ref ? Math.abs(ref - v.sl) * v.qty * k : NaN;
  const submit = async e => {
    e.preventDefault();
    if (error) return toast(error, { tone: 'warn' });
    if (v.qty * ref * k > equity * 0.5 && !closing && !(await confirmBox({ title: '这笔单超过总资产的一半', desc: '集中在一只标的上，波动会很大。还要继续吗？', ok: '继续下单' }))) return;
    const r = paper.place(order);
    if (r.error) return toast(r.error, { tone: 'warn' });
    toast(r.trade ? `已${v.side === 'buy' ? '买入' : '卖出'} ${inst.name}，成交价 ${fmt.price(symbol, r.trade.price)}` : '挂单已提交');
    put({ note: '', tp: NaN, sl: NaN });
  };
  return html`<form class="pt-ticket" onSubmit=${submit}>
    <div class="pt-side" role="group" aria-label="方向"><button type="button" aria-pressed=${v.side === 'buy'} class=${v.side === 'buy' ? 'on buy' : ''} onClick=${() => put({ side: 'buy', stop: at(q.price * 1.02), tp: NaN, sl: NaN })}>买入</button><button type="button" aria-pressed=${v.side === 'sell'} class=${v.side === 'sell' ? 'on sell' : ''} onClick=${() => put({ side: 'sell', stop: at(q.price * 0.98), tp: NaN, sl: NaN, ...(pos?.qty > 0 ? { qty: pos.sellable } : {}) })}>卖出</button></div>
    <${Field} label="方式" hint=${ORDER_TYPES.find(t => t.id === v.type)?.desc}><${Select} value=${v.type} onChange=${type => put({ type, price: at(q.price), stop: at(q.price * (v.side === 'buy' ? 1.02 : 0.98)) })} options=${ORDER_TYPES.map(t => ({ value: t.id, label: t.label }))} /><//>
    ${v.type === 'limit' && html`<${Num} label="限价" dp=${dp} step=${10 ** -dp} value=${v.price} onChange=${price => put({ price })} suffix=${inst?.currency} />`}
    ${v.type === 'stop' && html`<${Num} label="触发价" dp=${dp} step=${10 ** -dp} value=${v.stop} onChange=${stop => put({ stop })} suffix=${inst?.currency} />`}
    ${v.type === 'trail' && html`<${Num} label="回落多少卖出" pct max=${0.9} value=${v.trail} onChange=${trail => put({ trail })} />`}
    <${Num} label="数量" dp=${6} step=${lot} value=${v.qty} onChange=${qty => put({ qty })} suffix=${inst?.type === 'crypto' ? '枚' : '股'} />
    <div class="pt-parts" role="group" aria-label="按比例填数量">${[0.25, 0.5, 0.75, 1].map(f => html`<button type="button" key=${f} onClick=${() => share(f)}>${f === 1 ? '全部' : fmt.pct(f, 0)}</button>`)}</div>
    ${v.type !== 'trail' && !closing && html`<${Disclosure} title="同时设止盈止损" open=${v.tp > 0 || v.sl > 0}><div class="form"><${Num} optional label="止盈价" dp=${dp} value=${v.tp} onChange=${tp => put({ tp })} /><${Num} optional label="止损价" dp=${dp} value=${v.sl} onChange=${sl => put({ sl })} hint=${Number.isFinite(loss) ? `触发时约亏 ${fmt.money(loss, ccy, 0)}，占 ${fmt.pct(loss / equity, 1)}` : ''} /></div><//>`}
    <${Field} label="为什么做这笔"><${Input} value=${v.note} onInput=${note => put({ note })} maxlength="80" placeholder="写一句理由，复盘时看" /><//>
    <${KV} cols=${1} items=${[['金额', `${fmt.money(v.qty * ref, inst?.currency)}${k !== 1 ? `（约 ${fmt.money(v.qty * ref * k, ccy, 0)}）` : ''}`], ['费用', fmt.money(fee + tax, inst?.currency)], ['占总资产', fmt.pct(v.qty * ref * k / equity, 1)], ...(pos ? [['现有持仓', `${fmt.num(pos.qty, pos.qty % 1 ? 4 : 0)}，成本 ${fmt.price(symbol, pos.cost)}`]] : [])]} />
    ${error && html`<${Note} tone="warn">${error}<//>`}
    <button type="submit" class=${`pt-go ${v.side}`} disabled=${!!error}>${v.type === 'market' ? '' : '挂单'}${v.side === 'buy' ? (pos?.qty < 0 ? '买入平空' : '买入') : pos?.qty > 0 ? '卖出' : p.state?.short && !p.demo ? '卖空' : '卖出'} ${inst?.name ?? ''}</button>
  </form>`;
}
