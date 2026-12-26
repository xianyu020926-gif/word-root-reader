import { html } from '../../vendor/preact.js';
import { Disclosure, Note, Panel, Stats } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { GroupedBars, LineChart } from '../../charts/basic.js';
import { dividend, perShare, residual } from '../../lib/valuation-page.js';
import { ddmGordon, ddmH } from '../../lib/valuation.js';
import { fmt } from '../../core/format.js';
import { gapText } from './dcf.js';

const pct = v => fmt.pct(v, 1), px = v => (Number.isFinite(v) ? fmt.num(v, Math.abs(v) >= 1000 ? 0 : 2) : '—');
export function EquityTab({ f, a, set }) {
  const p = { pct: true, suffix: '%', dp: 2 }, n = (k, label, o = {}) => html`<${Num} label=${label} value=${a[k]} onChange=${v => set({ [k]: v })} ...${o} />`;
  const s = perShare(f), ri = residual(f, a), d = dividend(f, a), gordon = ddmGordon({ d0: f.dps, r: a.ke, g: a.gT }), h = ddmH({ d0: f.dps, gs: a.dg, gl: a.gT, half: a.dYears / 2, r: a.ke });
  return html`<div class="form va-ke">${n('rf', '无风险利率', p)}${n('erp', '股市风险溢价', p)}${n('beta', 'Beta', { max: 5 })}<div class="va-out"><small>股权成本</small><b>${pct(a.ke)}</b></div></div>
    <${Panel} title="剩余收益：净资产加上超额利润" sub=${`每股净资产 ${px(s.bps)}，最近 ROE ${pct(s.roe)}`}>
      <div class="form">${n('roe', '第一年 ROE', { ...p, min: -0.5, max: 1 })}${n('roeEnd', '期末 ROE', { ...p, min: -0.5, max: 1, hint: '中间逐年变化' })}${n('riYears', '预测年数', { min: 2, max: 30, suffix: '年' })}${n('payout', '分红率', { ...p, max: 1 })}${n('persist', '之后超额利润保留', { ...p, max: 1, hint: '竞争越弱越高' })}</div>
      <${Stats} items=${[{ label: '每股价值', value: px(ri.value), hint: `现价 ${px(f.price)}，${gapText(ri.value, f.price)}` }, { label: '净资产', value: px(s.bps) }, { label: `${a.riYears} 年超额利润`, value: px(ri.pvRi) }, { label: '之后的超额利润', value: px(ri.pvTerminal) }]} />
      <div class="grid g2"><${LineChart} height=${220} x=${ri.rows.map(r => r.year)} xType="num" xFmt=${v => `${v} 年`} yFmt=${pct} series=${[{ name: 'ROE', values: ri.rows.map(r => r.roe) }, { name: '股权成本', values: ri.rows.map(() => a.ke), dash: true, color: 'var(--c-rest)' }]} />
        <${GroupedBars} height=${220} labels=${ri.rows.map(r => `${r.year}`)} fmt=${px} series=${[{ name: '每股超额利润', values: ri.rows.map(r => r.ri) }, { name: '折成现值', values: ri.rows.map(r => r.pv) }]} /></div>
      <${Disclosure} title="算法"><p>超额利润 = 每股净资产 × (ROE − 股权成本)。价值 = 现在的净资产 + 各年超额利润的现值。ROE 等于股权成本时，公司只值净资产。适合银行、保险和账面价值可靠的公司。</p><//><//>
    <${Panel} title="股利折现：把分红当成唯一回报" sub=${f.dps > 0 ? `最近一年每股分红 ${px(f.dps)}，股息率 ${pct(f.dps / f.price)}` : ''}>
      ${f.dps > 0 ? html`<div class="form">${n('dg', '前期分红增长', { ...p, min: -0.5, max: 0.5 })}${n('dYears', '前期年数', { min: 1, max: 40, suffix: '年' })}${n('gT', '永续增长', { ...p, min: -0.05, max: 0.08 })}</div>
        <${Stats} items=${[{ label: '两阶段模型', value: px(d.value), hint: gapText(d.value, f.price) }, { label: 'H 模型', value: px(h), hint: '增速慢慢下降' }, { label: '一直按永续增长', value: px(gordon), hint: '最保守' }, { label: '永续部分占比', value: fmt.pct(d.pvTerminal / d.value, 0) }]} />
        <${GroupedBars} height=${220} labels=${d.rows.map(r => `${r.year}`)} fmt=${px} series=${[{ name: '每股分红', values: d.rows.map(r => r.dividend) }, { name: '折成现值', values: d.rows.map(r => r.pv) }]} />
        ${s.payout < 0.3 && html`<${Note}>分红率只有 ${pct(s.payout)}，大部分利润留在公司，股利折现会明显低估价值。<//>`}` : html`<p class="muted">这家公司没有分红，不能用股利折现。</p>`}<//>`;
}
