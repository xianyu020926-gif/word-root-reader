// 日志表单：计划、平仓、纪律与复盘，边填边算；以及标签与清单的设置。
import { html, useState } from '../../vendor/preact.js';
import { priceAt } from '../../core/curve.js';
import { estimateFees } from '../../core/fees.js';
import { dir, fmt, today, uid } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { holdings } from '../../core/holdings.js';
import { market } from '../../core/market.js';
import { store, useDoc } from '../../core/store.js';
import { JOURNAL_DEFAULTS, result } from '../../lib/journal.js';
import { Button, Check, DateInput, Field, Input, KV, NumInput, Seg, Select, SymbolPicker, Textarea, openModal, toast } from '../../ui/kit.js';
import { nameOf, R } from './parts.js';

const KEYS = ['entry', 'exit', 'qty', 'stop', 'target', 'fee'], num = v => (v === undefined || v === null || v === '' ? NaN : Number(v));

function EntryForm({ item, close }) {
  const [cfg] = useDoc('journal', JOURNAL_DEFAULTS), [tried, setTried] = useState(false), [ownFee, setOwnFee] = useState(Number.isFinite(num(item?.fee)));
  const [f, setF] = useState(() => {
    const x = { symbol: '', side: 'long', openDate: today(), closeDate: '', setup: '', emotion: '', rating: 0, plan: '', note: '', ...item, checks: item?.checks ?? [], tags: (item?.tags ?? []).join(' ') };
    for (const k of KEYS) x[k] = num(x[k]);
    return x;
  });
  const set = patch => setF(x => ({ ...x, ...patch })), inst = f.symbol ? market.get(f.symbol) : null, short = f.side === 'short', way = short ? -1 : 1, currency = inst?.currency ?? f.currency ?? 'CNY';
  const closing = !!f.closeDate || f.exit > 0;
  const cost = (side, px) => { const e = inst && f.qty > 0 && px > 0 ? estimateFees(inst, side, f.qty, px) : { fee: 0, tax: 0 }; return e.fee + e.tax; };
  const fee = ownFee ? f.fee : +(cost(short ? 'sell' : 'buy', f.entry) + (closing ? cost(short ? 'buy' : 'sell', f.exit) : 0)).toFixed(2);
  const at = d => (f.symbol && d ? (d >= today() ? market.quote(f.symbol)?.price : priceAt(f.symbol, d)) : NaN), round = x => +x.toFixed(inst?.dp ?? 2);
  const errors = {
    symbol: !f.symbol && '请选择标的', openDate: !f.openDate ? '请选择日期' : f.openDate > today() && '日期不能晚于今天', entry: !(f.entry > 0) && '请填写开仓价', qty: !(f.qty > 0) && '请填写数量',
    stop: f.stop > 0 && f.entry > 0 && way * (f.entry - f.stop) <= 0 && `${short ? '做空' : '做多'}的止损价要${short ? '高于' : '低于'}开仓价`, target: f.target > 0 && f.entry > 0 && way * (f.target - f.entry) <= 0 && `目标价要${short ? '低于' : '高于'}开仓价`,
    closeDate: closing && (!f.closeDate ? '请选择平仓日期' : f.closeDate < f.openDate ? '不能早于开仓日期' : f.closeDate > today() && '日期不能晚于今天'), exit: closing && !(f.exit > 0) && '请填写平仓价',
  };
  const err = k => (tried || ['stop', 'target'].includes(k)) && errors[k], r = result({ ...f, fee, currency }, { price: at(today()), now: today() });
  // 亏 1% 总资产对应的数量，按手取整
  const sized = () => {
    const h = holdings('all'), lot = inst?.lot || 1, n = fx.convert(h.total * 0.01, h.base, currency) / (way * (f.entry - f.stop));
    return +(Math.floor(n / lot) * lot).toFixed(8);
  };
  const canSize = inst && f.entry > 0 && f.stop > 0 && !errors.stop && holdings('all').total > 0 && sized() > 0;
  const save = () => {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    const out = { ...f, id: f.id ?? uid('j'), name: nameOf(f), currency, fee, closeDate: closing ? f.closeDate : '', tags: f.tags.split(/[\s,，、]+/).filter(Boolean), plan: f.plan.trim(), note: f.note.trim() };
    for (const k of KEYS) if (!Number.isFinite(out[k])) delete out[k];
    if (!out.rating) delete out.rating;
    store.put('journal', out);
    close();
    toast(f.id ? '日志已更新' : '已写入日志');
  };
  const Fill = ({ date, k }) => { const p = at(date); return p > 0 && !(f[k] > 0) ? html`<span class="pf-quick"><button type="button" class="link" onClick=${() => set({ [k]: round(p) })}>${date >= today() ? '用现价' : '用当日收盘'} ${fmt.price(f.symbol, p)}</button></span>` : null; };
  const px = (k, label, hint) => html`<${Field} label=${label} error=${err(k)} hint=${hint}><${NumInput} value=${f[k]} onChange=${v => set({ [k]: v })} min=${0} dp=${inst?.dp} label=${label} />${k === 'entry' && html`<${Fill} date=${f.openDate} k="entry" />`}${k === 'exit' && f.closeDate && html`<${Fill} date=${f.closeDate} k="exit" />`}<//>`;
  const names = (list, own) => [...new Set([...list, own].filter(Boolean))];
  return html`<div class="stack jn-form">
    <h4>开仓</h4>
    <div class="form">
      <${Field} label="标的" error=${err('symbol')}><${SymbolPicker} value=${f.symbol} onChange=${symbol => set({ symbol })} types=${['stock', 'etf', 'fund', 'bond', 'commodity', 'crypto', 'fx']} label="标的" /><//>
      <${Field} label="方向"><${Seg} label="方向" value=${f.side} onChange=${side => set({ side })} items=${[{ id: 'long', label: '做多' }, { id: 'short', label: '做空' }]} /><//>
      <${Field} label="开仓日期" error=${err('openDate')}><${DateInput} value=${f.openDate} onChange=${openDate => set({ openDate })} max=${today()} /><//>
      ${px('entry', `开仓价（${currency}）`)}${px('stop', '止损价', '填了才能算 R')}${px('target', '目标价')}
      <${Field} label="数量" error=${err('qty')}><${NumInput} value=${f.qty} onChange=${qty => set({ qty })} min=${0} step=${inst?.lot || 1} label="数量" />${canSize && html`<span class="pf-quick"><button type="button" class="link" onClick=${() => set({ qty: sized() })}>亏 1% 总资产对应 ${fmt.trim(sized())}</button></span>`}<//>
      <${Field} label="策略"><${Select} value=${f.setup} onChange=${setup => set({ setup })} label="策略" options=${[{ value: '', label: '未填' }, ...names(cfg.setups, f.setup).map(v => ({ value: v, label: v }))]} /><//>
      <${Field} label="当时的情绪"><${Select} value=${f.emotion} onChange=${emotion => set({ emotion })} label="情绪" options=${[{ value: '', label: '未填' }, ...names(cfg.emotions, f.emotion).map(v => ({ value: v, label: v }))]} /><//>
      <${Field} label="计划" class="wide"><${Textarea} value=${f.plan} onInput=${plan => set({ plan })} rows=${2} placeholder="为什么做、什么情况下离场" /><//>
    </div>
    <h4>平仓</h4>
    <div class="form">
      <${Field} label="平仓日期" error=${err('closeDate')} hint="还没平仓就留空"><${DateInput} value=${f.closeDate} onChange=${closeDate => set({ closeDate })} max=${today()} /><//>
      ${px('exit', '平仓价')}
      <${Field} label="费用合计" hint=${ownFee ? '' : '按费率估算，可以改'}><${NumInput} value=${fee} onChange=${v => { setOwnFee(true); set({ fee: v }); }} min=${0} label="费用合计" /><//>
      <${Field} label="执行评分" hint="只评执行得好不好，不看盈亏"><${Seg} label="执行评分" value=${f.rating} onChange=${rating => set({ rating })} items=${[1, 2, 3, 4, 5].map(n => ({ id: n, label: `${n}` }))} /><//>
    </div>
    ${cfg.checklist.length > 0 && html`<div class="row jn-checks">${cfg.checklist.map(c => html`<${Check} key=${c} label=${c} checked=${f.checks.includes(c)} onChange=${on => set({ checks: on ? [...f.checks, c] : f.checks.filter(x => x !== c) })} />`)}</div>`}
    <div class="form"><${Field} label="复盘" class="wide"><${Textarea} value=${f.note} onInput=${note => set({ note })} rows=${3} placeholder="结果和计划差在哪里" /><//><${Field} label="标签" hint="用空格分开" class="wide"><${Input} value=${f.tags} onInput=${tags => set({ tags })} /><//></div>
    ${f.entry > 0 && f.qty > 0 && html`<${KV} cols=${2} items=${[
      ['计划亏损上限', Number.isFinite(r.risk) ? fmt.money(r.risk, currency) : '—'], ['计划盈亏比', Number.isFinite(r.planned) ? `${fmt.num(r.planned, 1)} : 1` : '—'],
      [r.closed ? '盈亏' : '浮动盈亏', html`<b class=${dir(r.pnl)}>${fmt.smoney(r.pnl, currency)}</b>`], ['结果', html`<b class=${dir(r.r)}>${R(r.r)}</b>`],
    ]} />`}
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${save}>保存<//></div>
  </div>`;
}
export const openEntry = item => openModal(({ close }) => html`<${EntryForm} item=${item} close=${close} />`, { title: item?.id ? '修改日志' : '记一笔', width: 680 });

function Settings({ close }) {
  const [cfg, setCfg] = useDoc('journal', JOURNAL_DEFAULTS), [t, setT] = useState(() => Object.fromEntries(['setups', 'emotions', 'checklist'].map(k => [k, cfg[k].join('\n')])));
  const save = () => { setCfg(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, [...new Set(v.split('\n').map(x => x.trim()).filter(Boolean))]]))); close(); toast('已保存'); };
  return html`<div class="stack"><p class="muted small">每行一项。改名或删除不会改动已经写好的日志。</p>
    <div class="grid g3">${[['setups', '策略'], ['emotions', '情绪'], ['checklist', '纪律清单']].map(([k, label]) => html`<${Field} key=${k} label=${label}><${Textarea} value=${t[k]} onInput=${v => setT(x => ({ ...x, [k]: v }))} rows=${8} aria-label=${label} /><//>`)}</div>
    <div class="dlg-f"><${Button} onClick=${() => setT(Object.fromEntries(Object.entries(JOURNAL_DEFAULTS).map(([k, v]) => [k, v.join('\n')])))}>恢复默认<//><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${save}>保存<//></div></div>`;
}
export const openSettings = () => openModal(Settings, { title: '标签与清单', width: 680 });
