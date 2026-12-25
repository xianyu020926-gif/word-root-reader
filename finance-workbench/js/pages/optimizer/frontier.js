// 有效前沿、方法比较、选中的权重、各方法权重对照。
import { html } from '../../vendor/preact.js';
import { Button, Disclosure, Field, Panel, Seg, Slider, Table, useLocal } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { Heatmap, Scatter } from '../../charts/basic.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { PairBar, PairKey } from '../risk/basket.js';

export function Frontier(props) {
  const { m, set, choose } = props, { ctx, runs, now, chosen, line, cloud, span, goal } = m;
  const best = runs.find(r => r.id === 'maxSharpe'), far = best.sharpe > 0 ? best.vol * 1.6 : 0;
  const mark = r => ({ x: r.vol, y: r.ret, id: r.id, w: r.w, label: r.name, hint: `夏普 ${fmt.num(r.sharpe)}`, size: r.id === chosen.id ? 15 : 10, group: '优化方法', color: 'var(--teal)' });
  const points = [
    ...cloud.map(p => ({ x: p.vol, y: p.ret, w: p.w, group: '随机组合', color: 'var(--c-rest)' })),
    ...Array.from({ length: far ? 44 : 0 }, (_, i) => ({ x: far * i / 43, y: ctx.rf + best.sharpe * far * i / 43, size: 3, group: '切线', color: 'var(--c4)' })),
    ...ctx.names.map((label, i) => ({ x: Math.sqrt(ctx.cov[i][i]), y: ctx.mu[i], w: ctx.names.map((_, j) => (i === j ? 1 : 0)), label, size: 7, group: '单个资产', color: 'var(--ink-3)' })),
    ...runs.filter(r => r.ok).map(mark), ...(chosen.id === 'custom' ? [{ ...mark(chosen), label: chosen.name }] : []),
    { x: now.vol, y: now.ret, w: now.w, label: '现在', hint: `夏普 ${fmt.num(now.sharpe)}`, size: 14, group: '现在的组合', color: 'var(--c2)' },
  ];
  const click = p => { if (p.id) choose(p.id, p.w, p.label); else if (p.w) choose('custom', p.w, p.label ?? '图上选的组合'); };
  return html`
    <${Panel} title="风险与收益" sub="点图上任意一点，就用那组权重">
      <${Scatter} height=${420} points=${points} line=${line.map(p => ({ x: p.vol, y: p.ret }))} lineName="有效前沿" lineColor="var(--teal)" xLabel="年化波动率" yLabel="预期年收益" xFmt=${v => fmt.pct(v, 0)} yFmt=${v => fmt.pct(v, 0)} onPoint=${click} />
      ${span[1] > span[0] && html`<div class="rk-goal"><${Field} label="目标收益"><${Slider} value=${goal} min=${span[0]} max=${span[1]} step=${(span[1] - span[0]) / 200} fmt=${v => fmt.pct(v, 1)} onChange=${ret => { set({ ret }); if (chosen.id !== 'target') choose('target'); }} /><//></div>`}
    <//>
    <${Panel} title="各方法的结果">
      <${Table} rows=${[...runs, now]} rowKey=${r => r.id} onRow=${r => (r.id === 'now' ? choose('custom', r.w, '现在的权重') : r.ok && choose(r.id))} columns=${[
        { key: 'name', label: '方法', render: r => html`<strong class=${r.id === chosen.id ? 'rk-on' : ''}>${r.id === 'now' ? '现在的组合' : r.name}</strong><small class=${`rk-how${r.reason || r.note ? ' rk-warn' : ''}`}>${r.reason ?? r.note ?? r.desc ?? '只看已投资的部分'}</small>` },
        { key: 'ret', label: '预期收益', align: 'r', sort: true, render: r => fmt.pct(r.ret, 1) }, { key: 'vol', label: '波动率', align: 'r', sort: true, render: r => fmt.pct(r.vol, 1) },
        { key: 'sharpe', label: '夏普', align: 'r', sort: true, render: r => fmt.num(r.sharpe) }, { key: 'div', label: '分散化', align: 'r', sort: true, hideSm: true, render: r => fmt.num(r.div) },
        { key: 'top', label: '最大一项', align: 'r', hideSm: true, render: r => (r.top ? `${r.top.name} ${fmt.pct(r.top.w, 0)}` : '—') },
      ]} />
    <//>
    <${Chosen} ...${props} />`;
}

const digest = (m, b) => ({
  说明: '价格为模拟行情，预期收益是估计值', 样本: b.winText, 无风险利率: m.ctx.rf, 选中: m.chosen.name,
  方法: [...m.runs, m.now].filter(r => r.ok).map(r => ({ 名称: r.name, 预期收益: r.ret, 波动: r.vol, 夏普: r.sharpe, 分散化比率: r.div })),
  权重: m.ctx.names.map((name, i) => ({ 资产: name, 现在: m.now.w[i], 选中: m.chosen.w[i], 风险占比: m.chosen.rc[i], 预期收益: m.ctx.mu[i] })),
});

export function Chosen({ m, b, o, goTab }) {
  const [, setBasket] = useLocal('basket', {});
  const { ctx, now, chosen } = m;
  const rows = ctx.symbols.map((s, i) => ({ s, name: ctx.names[i], now: now.w[i], w: chosen.w[i], pct: chosen.rc[i] })).sort((x, y) => y.w - x.w || y.now - x.now);
  const analyse = () => {
    const w = rows.filter(r => r.w).map(r => ({ s: r.s, w: +(r.w * (1 - o.cash)).toFixed(4) }));
    setBasket(x => ({ ...x, kind: 'custom', custom: w, ccy: b.base, amount: Math.round(b.total) }));
    go('risk', { tab: 'overview' });
  };
  if (!chosen.ok) return html`<${Panel} title=${chosen.name}><p class="rk-warn">${chosen.reason}</p><//>`;
  return html`<${Panel} title=${`选中的权重：${chosen.name}`} actions=${html`<${AskAI} title="优化结果解读" data=${() => digest(m, b)} prompt="比较这些配置方法的结果，说明选中的权重和现在相比主要改变了什么、它最依赖哪些估计、可能在哪里出错。" />
    <${Button} icon="shield" onClick=${analyse}>做风险分析<//><${Button} kind="primary" icon="swap" onClick=${() => goTab('trade')}>生成调仓单<//>`}>
    <${PairKey} a="权重" b="风险占比" />
    <${Table} rows=${rows} rowKey=${r => r.s} columns=${[
      { key: 'name', label: '资产', sort: true, class: 'rk-name' }, { key: 'bar', label: '', width: '26%', render: r => html`<${PairBar} a=${r.w} b=${r.pct} max=${Math.max(...rows.map(x => Math.max(Math.abs(x.w), Math.abs(x.pct))))} />` },
      { key: 'w', label: '目标', align: 'r', sort: true, render: r => html`<strong>${fmt.pct(r.w, 1)}</strong>` }, { key: 'now', label: '现在', align: 'r', sort: true, render: r => fmt.pct(r.now, 1) },
      { key: 'd', label: '变化', align: 'r', sort: r => r.w - r.now, render: r => (Math.abs(r.w - r.now) < 0.0005 ? '—' : fmt.spct(r.w - r.now, 1)) }, { key: 'pct', label: '风险占比', align: 'r', sort: true, render: r => fmt.pct(r.pct, 1) },
    ]} />
  <//>`;
}

export function Weights(props) {
  const { m, choose } = props, { ctx, runs, now } = m;
  const [what, setWhat] = useLocal('opt.matrix', 'w');
  const list = [now, ...runs.filter(r => r.ok)], failed = runs.filter(r => !r.ok), key = what === 'rc' ? 'rc' : 'w', values = ctx.names.map((_, i) => list.map(r => r[key][i]));
  return html`<${Panel} title="同一组资产，不同的配法" sub="点一列就选用那个方法" actions=${html`<${Seg} label="内容" value=${what} onChange=${setWhat} items=${[{ id: 'w', label: '权重' }, { id: 'rc', label: '风险占比' }]} />`}>
      <${Heatmap} rows=${ctx.names} cols=${list.map(r => r.name)} values=${values} scale=${values.flat().some(v => v < -0.005) ? 'div' : 'seq'} fmt=${v => fmt.pct(v, 0)} showValues onCell=${(r, c) => { const x = list[c]; if (x.id === 'now') choose('custom', x.w, '现在的权重'); else choose(x.id); }} />
      ${failed.map(r => html`<p key=${r.id} class="rk-warn small">${r.name}：${r.reason}</p>`)}
      <${Disclosure} title="口径"><p class="small muted">权重按已投资的部分计算，合计 100%，现金另外在「调仓」里留。风险占比是每个资产对组合波动的贡献。</p><//>
    <//><${Chosen} ...${props} />`;
}
