// 左侧设置：数据、策略、执行与成本，以及策略的保存和管理。
import { html } from '../../vendor/preact.js';
import { Button, DateInput, Disclosure, Empty, Field, Icon, Menu, NumInput, Panel, Seg, Slider, SourceTag, Switch, SymbolPicker, openModal, promptBox, toast } from '../../ui/kit.js';
import { market } from '../../core/market.js';
import { store, useCollection } from '../../core/store.js';
import { fmt } from '../../core/format.js';
import { defaultParams } from '../../lib/backtest.js';
import { GROUPS, toRules } from '../../lib/backtest-page-rules.js';
import { ALL, DEFAULTS, day, defaultFee, fromSaved, toSaved } from './model.js';
import { FormulaEditor, PART_NAME } from './editor.js';

const RANGES = [{ id: 'all', label: '全部' }, { id: '10y', label: '10 年' }, { id: '5y', label: '5 年' }, { id: '3y', label: '3 年' }, { id: '1y', label: '1 年' }, { id: 'custom', label: '自定' }];
const ok = fn => v => Number.isFinite(v) && fn(v);

export const Setup = props => html`<${DataSet} ...${props} /><${StrategySet} ...${props} /><${ExecSet} ...${props} />`;

function DataSet({ set, change, ctx }) {
  const { bars, n, split } = ctx;
  return html`<${Panel} title="数据" actions=${html`<${SourceTag} source=${ctx.inst?.source} />`}>
    <${Field} label="标的"><${SymbolPicker} history value=${set.symbol} onChange=${symbol => change({ symbol })} /><//>
    <${Field} label="周期"><${Seg} value=${set.interval} onChange=${interval => change({ interval })} items=${[{ id: '1d', label: '日线' }, { id: '1w', label: '周线' }]} /><//>
    <${Field} label="区间" hint=${n > 0 ? `${day(bars[0].t)} 至 ${day(bars[n - 1].t)}，${fmt.int(n)} 根` : ''}>
      <${Seg} value=${set.range} items=${RANGES} onChange=${range => change({ range, ...(range === 'custom' && n > 0 ? { from: day(bars[0].t), to: day(bars[n - 1].t) } : {}) })} /><//>
    ${set.range === 'custom' && html`<div class="bt-two"><${Field} label="开始"><${DateInput} value=${set.from} onChange=${from => change({ from })} /><//><${Field} label="结束"><${DateInput} value=${set.to} onChange=${to => change({ to })} /><//></div>`}
    <${Field} label="留作样本外" hint=${split < n ? `${day(bars[split].t)} 起的 ${fmt.int(n - split)} 根只用来检验` : set.oos ? '' : '不留样本外，就看不出参数是否过拟合'}>
      <${Slider} value=${set.oos} min=${0} max=${0.5} step=${0.05} fmt=${v => fmt.pct(v, 0)} onChange=${oos => change({ oos })} /><//>
  <//>`;
}

function StrategySet({ set, change }) {
  const saved = useCollection('strategies');
  const cur = ALL.find(s => s.key === set.key) ?? ALL[0], own = set.params[cur.key] ?? {}, values = { ...defaultParams(cur), ...own }, code = toRules(cur.key, values);
  const setParam = (p, v) => change({ params: { ...set.params, [cur.key]: { ...own, [p.key]: p.step === 1 ? Math.round(v) : v } } });
  const save = async () => {
    const old = saved.find(x => x.id === set.savedId);
    const name = await promptBox({ title: '保存策略', label: '名称', value: old?.name ?? (set.mode === 'formula' ? '' : `${cur.name} ${Object.values(values).join('/')}`), placeholder: '如：回踩买入' });
    if (!name) return;
    const same = saved.find(x => x.name === name), item = store.put('strategies', { ...(same ? { id: same.id } : {}), ...toSaved(name, set) });
    change({ savedId: item.id });
    toast(same ? `已更新「${name}」` : `已保存「${name}」`);
  };
  return html`<${Panel} title="策略" actions=${html`<${Button} size="sm" onClick=${save}>保存<//><${Button} size="sm" onClick=${() => openModal(({ close }) => html`<${SavedList} onLoad=${x => { change(cur => fromSaved(x, { ...DEFAULTS, ...cur })); close(); toast(`已载入「${x.name}」`); }} />`, { title: '保存的策略', width: 560 })}>已保存 ${saved.length}<//>`}>
    <${Seg} label="策略来源" value=${set.mode} onChange=${mode => change({ mode })} items=${[{ id: 'builtin', label: '内置策略' }, { id: 'formula', label: '自己写公式' }]} />
    ${set.mode === 'formula' ? html`<${FormulaEditor} set=${set} change=${change} />` : html`
      <button type="button" class="bt-pick" aria-haspopup="dialog" onClick=${() => openModal(({ close }) => html`<${Gallery} current=${cur.key} onPick=${key => { change({ key, mode: 'builtin' }); close(); }} />`, { title: '选择策略', width: 860 })}>
        <span><strong>${cur.name}</strong><small>${cur.desc}</small></span><${Icon} name="down" size=${16} /></button>
      ${cur.params.map(p => html`<${Field} key=${cur.key + p.key} label=${p.label}><span class="bt-param">
        <${Slider} value=${values[p.key]} min=${p.min} max=${p.max} step=${p.step} onChange=${v => setParam(p, v)} />
        <${NumInput} value=${values[p.key]} min=${p.min} max=${p.max} step=${p.step} onChange=${ok(v => setParam(p, v))} /></span><//>`)}
      ${(code || Object.keys(own).length > 0) && html`<div class="row small">
        ${code && html`<button type="button" class="link" onClick=${() => { change({ mode: 'formula', kind: 'rules', code: { ...set.code, ...code } }); toast('已转成公式，可以自己改'); }}>转成公式来改</button>`}
        ${Object.keys(own).length > 0 && html`<button type="button" class="link" onClick=${() => change({ params: { ...set.params, [cur.key]: undefined } })}>恢复默认参数</button>`}
      </div>`}`}
    <${Switch} checked=${set.short} onChange=${short => change({ short })} label="允许做空" />
  <//>`;
}

const Gallery = ({ current, onPick }) => html`<div class="bt-gal">${GROUPS.map(g => html`<section key=${g.name}><h3>${g.name}</h3><div class="bt-list">${g.keys.map(k => {
  const s = ALL.find(x => x.key === k);
  return html`<button key=${k} type="button" aria-pressed=${k === current} onClick=${() => onPick(k)}><strong>${s.name}</strong><small>${s.desc}</small></button>`;
})}</div></section>`)}</div>`;

function SavedList({ onLoad }) {
  const list = [...useCollection('strategies')].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  if (!list.length) return html`<${Empty} icon="flask" title="还没有保存策略" desc="调好参数或写好公式后点「保存」，下次可以直接载入，也能在「多策略」里一起比较。" />`;
  const about = x => (x.code ? Object.entries(x.code).filter(([k, t]) => t && (x.kind === 'target') === (k === 'target')).map(([k, t]) => `${PART_NAME[k]} ${t}`).join('；') : `${ALL.find(s => s.key === x.kind)?.name ?? x.kind} ${Object.values(x.params ?? {}).join('/')}`);
  return html`<ul class="bt-saved">${list.map(x => html`<li key=${x.id}>
    <button type="button" onClick=${() => onLoad(x)}><strong>${x.name}</strong><small>${about(x)}</small></button>
    <${Menu} label=${`${x.name} 的操作`} items=${[
      { label: '载入', icon: 'play', onClick: () => onLoad(x) },
      { label: '重命名', icon: 'edit', onClick: async () => { const name = await promptBox({ title: '重命名策略', label: '名称', value: x.name }); if (name) store.patch('strategies', x.id, { name }); } },
      { label: '复制一份', icon: 'copy', onClick: () => { const { id: _i, createdAt: _c, updatedAt: _u, demo: _d, ...rest } = x; store.put('strategies', { ...rest, name: `${x.name} 副本` }); } },
      { label: '删除', icon: 'trash', danger: true, onClick: () => toast(`已删除「${x.name}」`, { action: '撤销', onAction: store.remove('strategies', x.id) }) },
    ]} /></li>`)}</ul>`;
}

const SIZING = [{ id: 'full', label: '全仓' }, { id: 'fixed', label: '固定比例' }, { id: 'vol', label: '目标波动' }];
function ExecSet({ set, change, ctx }) {
  const inst = ctx.inst ?? market.get(set.symbol), fee = set.fee ?? defaultFee(inst);
  const pct = (key, max, label, hint) => html`<${Field} label=${label} hint=${hint}><${NumInput} pct min=${0} max=${max} value=${set[key] || (key === 'slip' || key === 'rf' ? 0 : NaN)} placeholder="不用" onChange=${v => change({ [key]: Number.isFinite(v) ? v : 0 })} /><//>`;
  const guards = [set.stop && `止损 ${fmt.pct(set.stop, 1)}`, set.takeProfit && `止盈 ${fmt.pct(set.takeProfit, 1)}`, set.trail && `移动止损 ${fmt.pct(set.trail, 1)}`].filter(Boolean);
  const size = set.sizing === 'fixed' ? `仓位 ${fmt.pct(set.size, 0)}` : set.sizing === 'vol' ? `目标波动 ${fmt.pct(set.vol, 0)}` : '全仓';
  return html`<${Panel} title="执行与成本"><${Disclosure} title=${[set.exec === 'close' ? '当日收盘成交' : '次日开盘成交', `单边成本 ${fmt.pct(fee + set.slip)}`, size, ...guards].join('，')}><div class="stack">
    <${Field} label="成交时点"><${Seg} value=${set.exec} onChange=${exec => change({ exec })} items=${[{ id: 'nextOpen', label: '次日开盘' }, { id: 'close', label: '当日收盘' }]} /><//>
    <${Field} label="仓位" hint=${set.sizing === 'vol' ? '波动越大仓位越低，最高满仓' : ''}><${Seg} value=${set.sizing} onChange=${sizing => change({ sizing })} items=${SIZING} /><//>
    ${set.sizing === 'fixed' && html`<${Slider} label="仓位比例" value=${set.size} min=${0.05} max=${1} step=${0.05} fmt=${v => fmt.pct(v, 0)} onChange=${size => change({ size })} />`}
    ${set.sizing === 'vol' && html`<${Slider} label="目标年化波动" value=${set.vol} min=${0.05} max=${0.6} step=${0.01} fmt=${v => fmt.pct(v, 0)} onChange=${vol => change({ vol })} />`}
    <div class="bt-two">
      <${Field} label="初始资金"><${NumInput} value=${set.capital} min=${1} suffix=${inst?.currency} onChange=${ok(capital => change({ capital }))} /><//>
      ${pct('rf', 0.2, '无风险利率')}
      <${Field} label="手续费（单边）" hint=${set.fee == null ? '按标的类型估算' : html`<button type="button" class="link" onClick=${() => change({ fee: null })}>恢复默认</button>`}><${NumInput} pct value=${fee} min=${0} max=${0.05} onChange=${ok(v => change({ fee: v }))} /><//>
      ${pct('slip', 0.05, '滑点（单边）')}
      ${pct('stop', 0.9, '止损')}${pct('takeProfit', 10, '止盈')}${pct('trail', 0.9, '移动止损', '从持仓以来最好价回撤')}
    </div>
  </div><//><//>`;
}
