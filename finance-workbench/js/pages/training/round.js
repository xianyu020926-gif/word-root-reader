// 进行中的一局：看图、下单、走下一天。
import { html, useEffect, useMemo, useRef, useState } from '../../vendor/preact.js';
import { Button, Field, NumInput, Progress, Seg, Select, confirmBox, toast, useInterval, useLocal, useSize } from '../../ui/kit.js';
import { KLine } from '../../charts/kline.js';
import { play } from '../../lib/training.js';
import { fmt } from '../../core/format.js';
import { DAY, WHY } from './shared.js';

const VIEWS = { ma: [{ key: 'ma', params: { n1: 20, n2: 60, n3: 0, n4: 0 } }], boll: [{ key: 'boll' }], none: [] };
const px = v => fmt.num(v, 2), tone = v => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

export function Round({ round, data, setRound, onEnd, onQuit }) {
  const { ops, bars, k0 } = data, { actions, cursor, length, fee, capital } = round, box = useRef(), { w } = useSize(box);
  const r = useMemo(() => play({ bars: ops, actions, cursor, capital, fee }), [round, data]);
  const [size, setSize] = useLocal('tr-size', 0.5), [sl, setSl] = useLocal('tr-sl', 0.05), [tp, setTp] = useLocal('tr-tp', null), [over, setOver] = useLocal('tr-over', 'ma'), [pane, setPane] = useLocal('tr-pane', 'macd'), [auto, setAuto] = useState(0);
  const now = cursor ? ops[cursor - 1].c : bars[k0 - 1].c, equity = r.cash + r.qty * now, ret = equity / capital - 1, flat = !r.qty, long = r.qty > 0, open = flat ? NaN : (long ? 1 : -1) * (now / r.avg - 1), left = length - cursor;
  const pending = type => actions.findLast(a => a.at === cursor && a.type === type), level = type => { const p = pending(type); return p ? p.price ?? NaN : r[type]; }, stop = flat ? NaN : level('stop'), target = flat ? NaN : level('target');
  const step = (n, a) => setRound(o => ({ ...o, actions: a ? [...o.actions, { at: o.cursor, ...a }] : o.actions, cursor: Math.min(o.length, o.cursor + n) }));
  const order = type => left > 0 && step(1, { type, size, ...(flat ? { stop: sl > 0 ? sl : undefined, target: tp > 0 ? tp : undefined } : {}) });
  const move = (type, price) => setRound(o => ({ ...o, actions: [...o.actions.filter(a => !(a.at === o.cursor && a.type === type)), { at: o.cursor, type, price }] }));
  const last = r.fills.at(-1), seen = useRef(r.fills.length);
  useEffect(() => { if (r.fills.length > seen.current && last.why !== 'order' && last.why !== 'end') { setAuto(0); toast(`${WHY[last.why]}触发，按 ${px(last.price)} 平仓`, { tone: 'warn' }); } seen.current = r.fills.length; }, [r.fills.length]);
  useEffect(() => { if (cursor >= length) onEnd(); }, [cursor, length]);
  useInterval(() => step(1), auto && left > 0 ? auto : null);
  useEffect(() => {
    const on = e => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat && e.key !== 'ArrowRight' || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[role=tablist],[role=radiogroup],.kl-host')) return;
      const run = { ArrowRight: () => step(1), b: () => (r.qty >= 0 ? order('buy') : 0), s: () => (r.qty > 0 ? order('sell') : r.qty < 0 || round.short ? order('short') : 0), x: () => (r.qty ? step(1, { type: 'close' }) : 0) }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (run && left > 0) { e.preventDefault(); run(); }
    };
    addEventListener('keydown', on); return () => removeEventListener('keydown', on);
  });
  const quit = async () => { if (cursor < 5) { if (await confirmBox({ title: '放弃这一局？', desc: '还没走几天，不会记入成绩。', ok: '放弃' })) onQuit(); } else if (await confirmBox({ title: '现在结束？', desc: `按第 ${cursor} 天收盘价平仓并结算，会记入成绩。`, ok: '结束并结算' })) setRound(o => ({ ...o, length: o.cursor })); };
  const shown = useMemo(() => bars.slice(0, k0 + cursor), [data, cursor]);
  const marks = useMemo(() => r.fills.map(f => ({ t: (f.i + 1) * DAY, price: f.price, kind: f.side, text: f.why === 'order' ? (f.side === 'buy' ? '买' : '卖') : WHY[f.why] })), [r.fills.length]);
  const lines = flat ? [] : [{ id: 'cost', price: r.avg, label: '成本', tone: 'note' }, ...[['stop', '止损', stop, long ? 'sell' : 'buy'], ['target', '止盈', target, long ? 'sell' : 'buy']].filter(x => Number.isFinite(x[2])).map(([id, label, price, t]) => ({ id, price, label, tone: t, onDrag: (p, done) => done && move(id, p) }))];
  const guard = (type, name, d) => { const v = type === 'stop' ? stop : target; return html`<div class="spread"><span>${name} ${Number.isFinite(v) ? html`<b class="tnum">${px(v)}</b> <small class="muted">${fmt.spct((long ? 1 : -1) * (v / r.avg - 1), 1)}</small>` : html`<span class="muted">没有</span>`}</span>${Number.isFinite(v) ? html`<${Button} size="sm" onClick=${() => move(type, null)}>撤掉<//>` : html`<${Button} size="sm" onClick=${() => move(type, now * (1 + (long ? 1 : -1) * d))}>加上<//>`}</div>`; };
  return html`<div class="pt-desk tr-desk" ref=${box}><section class="pt-view">
      <div class="spread"><div class="tr-day"><b>第 ${cursor} 天</b><span class="muted">共 ${length} 天</span></div><div class="row"><${Select} label="主图指标" value=${over} onChange=${setOver} options=${[{ value: 'ma', label: '均线 20、60' }, { value: 'boll', label: '布林带' }, { value: 'none', label: '主图不加' }]} /><${Select} label="副图指标" value=${pane} onChange=${setPane} options=${[{ value: 'macd', label: 'MACD' }, { value: 'rsi', label: 'RSI' }, { value: 'kdj', label: 'KDJ' }, { value: 'none', label: '副图不加' }]} /></div></div>
      <p class="tr-mini"><span>总资产 <b>${fmt.num(equity, 0)}</b> <span class=${tone(ret)}>${fmt.spct(ret, 2)}</span></span><span>${flat ? '空仓' : html`${long ? '持多' : '持空'} ${fmt.pct(Math.abs(r.qty * now) / equity, 0)} <span class=${tone(open)}>${fmt.spct(open, 1)}</span>`}</span></p>
      <${Progress} value=${cursor / length} label="进度" />
      <${KLine} key=${round.id} height=${w && w < 700 ? 360 : 460} bars=${shown} interval="seq" name="" dp=${2} count=${w && w < 700 ? 60 : 110} marks=${marks} lines=${lines} overlays=${VIEWS[over] ?? VIEWS.ma} panes=${pane === 'none' ? [] : [{ key: pane }]} />
      <p class="small muted">开始前一天的收盘价换算成 100，成交量也换算过。${lines.length > 1 ? '图上的止损、止盈线可以拖动。' : '进场以后可以拖动止损、止盈线。'}</p></section>
    <section class="tr-panel" onClick=${e => e.detail > 0 && e.target.closest('button')?.blur()}>
      <dl class="tr-now"><div><dt>总资产</dt><dd>${fmt.num(equity, 0)}</dd><small class=${tone(ret)}>${fmt.spct(ret, 2)}</small></div><div><dt>${flat ? '空仓' : long ? '持多' : '持空'}</dt><dd>${flat ? '—' : fmt.pct(Math.abs(r.qty * now) / equity, 0)}</dd><small class=${flat ? 'muted' : tone(open)}>${flat ? `现金 ${fmt.num(r.cash, 0)}` : `成本 ${px(r.avg)}，${fmt.spct(open, 1)}`}</small></div></dl>
      <${Field} label="每次用多少"><${Seg} value=${String(size)} onChange=${v => setSize(+v)} items=${[['0.25', '25%'], ['0.5', '50%'], ['1', '全部']].map(([id, label]) => ({ id, label }))} /><//>
      ${flat && html`<div class="grid g2 tr-guard"><${Field} label="进场时止损" hint="离成交价"><${NumInput} value=${sl} pct suffix="%" min=${0.002} max=${0.9} onChange=${v => setSl(Number.isFinite(v) ? v : null)} /><//><${Field} label="进场时止盈" hint="不填就不设"><${NumInput} value=${tp} pct suffix="%" min=${0.002} max=${5} onChange=${v => setTp(Number.isFinite(v) ? v : null)} /><//></div>`}
      <div class="tr-acts">${r.qty >= 0 && html`<button type="button" class="pt-go buy" disabled=${!left} onClick=${() => order('buy')}>${flat ? '买入' : '加仓'}</button>`}${r.qty > 0 && html`<button type="button" class="pt-go sell" disabled=${!left} onClick=${() => order('sell')}>${size === 1 ? '卖出全部' : `卖出 ${fmt.pct(size, 0)}`}</button>`}${(r.qty < 0 || (flat && round.short)) && html`<button type="button" class="pt-go sell" disabled=${!left} onClick=${() => order('short')}>${flat ? '做空' : '加空'}</button>`}${r.qty < 0 && html`<button type="button" class="pt-go buy" disabled=${!left} onClick=${() => order('buy')}>${size === 1 ? '买回全部' : `买回 ${fmt.pct(size, 0)}`}</button>`}</div>
      <p class="small muted">按下一天的开盘价成交，下单后自动走一天。</p>
      ${!flat && html`<div class="stack tr-stops">${guard('stop', '止损', -0.05)}${guard('target', '止盈', 0.1)}</div>`}
      <div class="tr-go"><${Button} kind="primary" disabled=${!left} onClick=${() => step(1)}>${flat ? '不动，走一天' : '继续拿，走一天'}<//><${Button} disabled=${left < 5} onClick=${() => step(5)}>走 5 天<//></div>
      <${Field} label="自动播放"><${Seg} value=${String(auto)} onChange=${v => setAuto(+v)} items=${[['0', '停'], ['1200', '慢'], ['500', '中'], ['180', '快']].map(([id, label]) => ({ id, label }))} /><//>
      <${Button} size="sm" onClick=${quit}>${cursor < 5 ? '放弃这一局' : '提前结束'}<//>
      <p class="small muted hide-sm">快捷键：→ 走一天，B 买，S 卖，X 全部平仓。</p></section></div>`;
}
