// 策略损益：31 种预设或自由组合，到期与到期前损益、盈利概率、情景表，可保存。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Field, IconButton, NumInput, Panel, Seg, Select, Slider, Stats, Table, promptBox, toast, useLocal } from '../../ui/kit.js';
import { Heatmap, LineChart } from '../../charts/basic.js';
import { AskAI } from '../../ui/ai.js';
import { STRATS, breakevens, bs, extremes, greeks, nearExpiry, netPremium, payoff, probProfit } from '../../lib/options.js';
import { store, useCollection } from '../../core/store.js';
import { fmt } from '../../core/format.js';

const LEG = [{ value: 'call', label: '认购' }, { value: 'put', label: '认沽' }, { value: 'stock', label: '标的' }];
const VIEWS = [...new Set(STRATS.map(s => s.view))];

export function Strategy({ b }) {
  const saved = useCollection('optstrats');
  const [view, setView] = useLocal('options.view', '全部');
  const [plan, setPlan] = useLocal('options.plan', null);
  const [pass, setPass] = useState(0);
  const [dv, setDv] = useState(0);
  const make = key => ({ symbol: b.symbol, key, mult: plan?.mult ?? 100, legs: STRATS.find(s => s.key === key).build(b.S, b.v, Math.max(b.T, 1 / 365)) });
  const stale = plan && plan.symbol !== b.symbol && !plan.custom;
  const p = useMemo(() => (!plan || stale || !Array.isArray(plan.legs) ? make(plan?.custom ? 'bullCall' : plan?.key ?? 'bullCall') : plan), [plan, stale, b.symbol]);
  // 改了标的参数时，预设策略按新参数重建；手工调整过的不动
  useEffect(() => { if (!p.custom) setPlan(make(p.key)); }, [b.symbol, b.S, b.v, b.days]);
  const strat = STRATS.find(s => s.key === p.key);
  const setLeg = (i, patch) => setPlan({ ...p, custom: true, legs: p.legs.map((l, k) => {
    if (k !== i) return l;
    const n = { ...l, ...patch };
    if (n.type === 'stock') return { type: 'stock', side: n.side, qty: n.qty, premium: patch.type ? b.S : n.premium };
    if (l.type === 'stock') Object.assign(n, { K: b.S, T: b.T, v: b.v });
    if (!('premium' in patch) && !('side' in patch) && !('qty' in patch)) n.premium = +bs({ type: n.type, S: b.S, K: n.K, T: n.T, r: b.r, q: b.q, v: n.v }).price.toPrecision(6);
    return n;
  }) });
  const near = nearExpiry(p.legs);
  const days = Math.round(near * 365);
  const t = Math.min(pass, days) / 365;
  const o = { r: b.r, q: b.q, mult: p.mult };
  const key = JSON.stringify([p, b.S, o, t, dv]);
  const m = useMemo(() => {
    const ks = p.legs.map(l => l.K).filter(Number.isFinite);
    const lo = Math.min(b.S, ...ks) * (1 - b.span * 0.7), hi = Math.max(b.S, ...ks) * (1 + b.span * 0.7);
    const x = Array.from({ length: 121 }, (_, i) => lo + (hi - lo) * i / 120);
    const S = Array.from({ length: 9 }, (_, i) => b.S * (1 + b.step * (4 - i)));
    const cols = [...new Set([0, 0.25, 0.5, 0.75, 1].map(k => Math.round(days * k)))];
    return {
      x, end: payoff(p.legs, x, o), now: payoff(p.legs, x, { ...o, t, dv }), be: breakevens(p.legs, o), ext: extremes(p.legs, o), g: greeks(p.legs, b.S, { ...o, t, dv }),
      prob: probProfit(p.legs, b.S, o), net: netPremium(p.legs, p.mult), S, cols, grid: S.map(s => cols.map(d => payoff(p.legs, s, { ...o, t: d / 365, dv }))),
    };
  }, [key]);
  const money = x => fmt.smoney(x, b.ccy, Math.abs(x) >= 1000 ? 0 : 2);
  const limit = x => (x === Infinity ? '不封顶' : x === -Infinity ? '不封底' : money(x));
  const save = async () => {
    const name = await promptBox({ title: '保存策略', label: '名称', value: `${b.name} ${strat && !p.custom ? strat.name : '自定义组合'}` });
    if (!name) return;
    store.put('optstrats', { name, symbol: b.symbol, spot: b.S, key: p.key, mult: p.mult, legs: p.legs });
    toast('策略已保存');
  };
  return html`
    <div class="form">
      <${Field} label="看法"><${Select} value=${view} onChange=${setView} options=${['全部', ...VIEWS]} /><//>
      <${Field} label="策略"><${Select} value=${p.custom ? 'custom' : p.key} onChange=${k => k !== 'custom' && setPlan(make(k))} options=${[...(p.custom ? [{ value: 'custom', label: '自定义组合' }] : []), ...STRATS.filter(s => view === '全部' || s.view === view || s.key === p.key).map(s => ({ value: s.key, label: s.name }))]} /><//>
      <${Field} label="合约乘数" hint="每张合约对应多少份标的"><${NumInput} value=${p.mult} min=${1} dp=${0} onChange=${mult => mult >= 1 && setPlan({ ...p, mult })} /><//>
    </div>
    ${strat && !p.custom && html`<p class="muted">${strat.desc}</p>`}
    <${Stats} items=${[
      { label: m.net >= 0 ? '建仓支出' : '建仓收入', value: fmt.money(Math.abs(m.net), b.ccy), hint: '期权权利金合计' },
      { label: '最大盈利', value: limit(m.ext.maxProfit), hint: Number.isFinite(m.ext.profitAt) ? `标的在 ${b.price(m.ext.profitAt)}` : '标的一路上涨时' },
      { label: '最大亏损', value: limit(m.ext.maxLoss), hint: Number.isFinite(m.ext.lossAt) ? `标的在 ${b.price(m.ext.lossAt)}` : '标的一路上涨时' },
      { label: '盈利概率', value: fmt.pct(m.prob, 0), hint: m.be.length ? `平衡点 ${m.be.map(b.price).join('、')}` : '没有平衡点' },
    ]} />
    <${Panel} title="损益图" actions=${html`<${AskAI} title="AI 解读策略" prompt="解释这个期权组合在什么行情下赚钱、什么行情下亏钱，最需要留意的风险，以及可以怎样调整。" data=${() => ({ 标的: b.name, 现价: b.S, 剩余天数: days, 组合: p.legs, 合约乘数: p.mult, 建仓净支出: m.net, 最大盈利: String(m.ext.maxProfit), 最大亏损: String(m.ext.maxLoss), 平衡点: m.be, 盈利概率: m.prob, 希腊值: m.g })} />`}>
      <${LineChart} height=${320} x=${m.x} xType="num" xFmt=${b.price} yFmt=${money} zero refs=${[{ x: b.S, label: '现价' }, ...m.be.slice(0, 3).map(x => ({ x, label: '平衡' })), { y: 0 }]}
        series=${[{ name: '到期', values: m.end, width: 2.5 }, { name: t ? `${pass} 天后` : '今天', values: m.now, color: 'var(--c2)', dash: true }]} />
      <div class="form"><${Field} label="过了几天"><${Slider} value=${Math.min(pass, days)} min=${0} max=${Math.max(1, days)} step=${1} fmt=${x => `${x} 天`} onChange=${setPass} /><//>
        <${Field} label="波动率整体变化"><${Slider} value=${dv} min=${-0.2} max=${0.2} step=${0.01} fmt=${x => `${fmt.signed(x * 100, 0)} 个百分点`} onChange=${setDv} /><//></div>
    <//>
    <${Panel} title="组合明细" sub="改动任何一项即转为自定义组合" actions=${html`<${Button} size="sm" icon="plus" onClick=${() => setPlan({ ...p, custom: true, legs: [...p.legs, { type: 'call', side: 1, qty: 1, K: b.S, T: Math.max(b.T, 1 / 365), v: b.v, premium: +bs({ type: 'call', S: b.S, K: b.S, T: b.T, r: b.r, q: b.q, v: b.v }).price.toPrecision(6) }] })}>加一腿<//><${Button} size="sm" icon="check" onClick=${save}>保存策略<//>`}>
      <${Table} rows=${p.legs.map((l, i) => ({ ...l, i }))} rowKey=${r => r.i} columns=${[
        { key: 'side', label: '方向', render: l => html`<${Seg} label="方向" value=${l.side} onChange=${side => setLeg(l.i, { side })} items=${[{ id: 1, label: '买' }, { id: -1, label: '卖' }]} />` },
        { key: 'type', label: '类型', render: l => html`<${Select} class="op-sel" label="类型" value=${l.type} onChange=${type => setLeg(l.i, { type })} options=${LEG} />` },
        { key: 'qty', label: '数量', align: 'r', render: l => html`<${NumInput} class="op-n" label="数量" value=${l.qty} min=${0} onChange=${qty => qty >= 0 && setLeg(l.i, { qty })} />` },
        { key: 'K', label: '行权价', align: 'r', render: l => (l.type === 'stock' ? '—' : html`<${NumInput} class="op-w" label="行权价" value=${l.K} min=${1e-6} dp=${6} onChange=${K => K > 0 && setLeg(l.i, { K })} />`) },
        { key: 'T', label: '天数', align: 'r', render: l => (l.type === 'stock' ? '—' : html`<${NumInput} class="op-n" label="天数" value=${Math.round(l.T * 365)} min=${0} onChange=${d => d >= 0 && setLeg(l.i, { T: d / 365 })} />`) },
        { key: 'v', label: '波动率', align: 'r', render: l => (l.type === 'stock' ? '—' : html`<${NumInput} class="op-w" label="波动率" pct dp=${1} value=${l.v} min=${0.001} max=${5} onChange=${v => v > 0 && setLeg(l.i, { v })} />`) },
        { key: 'premium', label: '单价', align: 'r', render: l => html`<${NumInput} class="op-w" label="单价" value=${l.premium} min=${0} dp=${6} onChange=${premium => premium >= 0 && setLeg(l.i, { premium })} />` },
        { key: 'x', label: '', render: l => p.legs.length > 1 && html`<${IconButton} icon="x" label="去掉这一腿" onClick=${() => setPlan({ ...p, custom: true, legs: p.legs.filter((_, k) => k !== l.i) })} />` },
      ]} />
    <//>
    <div class="grid g2">
      <${Panel} title="情景损益" sub="行是标的价格，列是经过的天数">
        <${Heatmap} rows=${m.S.map(s => `${b.price(s)}（${fmt.spct(s / b.S - 1, b.step < 0.01 ? 1 : 0)}）`)} cols=${m.cols.map(d => (d === days ? '到期' : `${d} 天`))} values=${m.grid} fmt=${x => fmt.signed(x, 0)} scale="updown" showValues />
      <//>
      <${Panel} title="组合希腊值" sub=${t || dv ? '按上面滑块的情景' : '按现在'}>
        <${Table} rows=${[['Delta', m.g.delta, `相当于持有 ${fmt.num(m.g.delta, 0)} 份标的`], ['Gamma', m.g.gamma, `标的涨 1%，Delta 变 ${fmt.signed(m.g.gamma * b.S * 0.01, 2)}`], ['Theta', m.g.theta, '每过一天的损益'], ['Vega', m.g.vega, '波动率升 1 个百分点的损益'], ['Rho', m.g.rho, '利率升 1 个百分点的损益'], ['当前损益', m.g.pnl, '按理论价平仓']]} rowKey=${r => r[0]} columns=${[
          { key: 'a', label: '指标', render: r => html`<strong>${r[0]}</strong>` }, { key: 'b', label: '数值', align: 'r', render: r => fmt.signed(r[1], 2) }, { key: 'c', label: '意思', render: r => html`<span class="muted">${r[2]}</span>` },
        ]} />
      <//>
    </div>
    ${saved.length > 0 && html`<${Panel} title="已保存的策略">
      <${Table} rows=${saved} columns=${[
        { key: 'name', label: '名称', render: s => html`<button type="button" class="link" onClick=${() => { setPlan({ symbol: s.symbol, key: s.key ?? 'custom', custom: true, mult: s.mult ?? 1, legs: s.legs }); b.put({ symbol: s.symbol, S: s.spot }); }}>${s.name}</button>` },
        { key: 'legs', label: '腿数', align: 'r', render: s => s.legs.length }, { key: 'spot', label: '建仓时标的价', align: 'r', render: s => fmt.price(s.symbol, s.spot) },
        { key: 'x', label: '', align: 'r', render: s => html`<${IconButton} icon="trash" label="删除策略" onClick=${() => toast('已删除策略', { action: '撤销', onAction: store.remove('optstrats', s.id) })} />` },
      ]} />
    <//>`}`;
}
