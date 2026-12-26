import { html, useMemo, useState } from '../../vendor/preact.js';
import { Panel, Seg, Stats } from '../../ui/kit.js';
import { GroupedBars, LineChart, Waterfall } from '../../charts/basic.js';
import { insights, moneyFlow, peHistory } from '../../lib/company.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { medians, show, yi } from './shared.js';

const TONE = { good: '加分', bad: '要核实', note: '留意' };
export function Overview({ symbol, st, f, peers }) {
  const [span, setSpan] = useState('annual');
  const med = useMemo(() => medians(peers), [peers]), rows = span === 'annual' ? st.annual : st.quarterly.slice(-8), last = st.annual.at(-1), first = st.annual[0];
  const pe = useMemo(() => peHistory(market.closes(symbol), st.quarterly), [symbol, st]);
  const points = useMemo(() => insights({ annual: st.annual, bank: st.financial, f, pe, peers: med }), [symbol, st, pe, med]);
  const dp = pe.high < 20 ? 1 : 0;
  const vs = (k, fmtKind) => (Number.isFinite(med[k]) ? `同行中位数 ${show(med[k], fmtKind)}` : '');
  return html`
    <div class="co-stats"><${Stats} items=${[{ label: '市值', value: yi(f.marketCap), hint: f.currency }, { label: '市盈率', value: show(f.pe, 'mult'), hint: vs('pe', 'mult') }, { label: '市净率', value: show(f.pb, 'mult'), hint: vs('pb', 'mult') }, { label: '股息率', value: show(f.dividendYield, 'pct'), hint: vs('dividendYield', 'pct') },
      { label: 'ROE', value: show(f.roe, 'pct'), hint: vs('roe', 'pct') }, { label: '净利率', value: show(f.netMargin, 'pct'), hint: vs('netMargin', 'pct') }, { label: '收入增速', value: show(f.revGrowth, 'pct'), hint: vs('revGrowth', 'pct') }, { label: '资产负债率', value: show(f.debtRatio, 'pct'), hint: vs('debtRatio', 'pct') }]} /></div>
    <div class="grid g21">
      <${Panel} title="收入和利润" sub=${`亿 ${f.currency}`} actions=${html`<${Seg} label="周期" value=${span} onChange=${setSpan} items=${[{ id: 'annual', label: '年度' }, { id: 'quarterly', label: '季度' }]} />`}>
        <${GroupedBars} labels=${rows.map(r => (span === 'annual' ? r.period : r.period.slice(2)))} series=${[{ name: '收入', values: rows.map(r => r.revenue) }, { name: '净利润', values: rows.map(r => r.netIncome) }, ...(st.financial ? [] : [{ name: '自由现金流', values: rows.map(r => r.fcf) }])]} fmt=${v => fmt.compact(v * 1e8, 1)} height=${250} /><//>
      <${Panel} title="看点和疑点" sub="按固定规则从报表算出">
        ${points.length ? html`<ul class="co-points">${points.map(p => html`<li key=${p.text} class=${`is-${p.tone}`}><b>${TONE[p.tone]}</b><span>${p.text}</span></li>`)}</ul>` : html`<p class="muted">各项指标都在正常范围，没有特别突出的地方。</p>`}<//>
    </div>
    <div class="grid g2">
      <${Panel} title="收入去了哪里" sub=${`${last.period} 年，亿 ${f.currency}`}><${Waterfall} items=${moneyFlow(last, st.financial)} fmt=${v => fmt.compact(v * 1e8, 1)} height=${250} /><//>
      <${Panel} title="市盈率走势" sub=${Number.isFinite(pe.rank) ? `现在 ${fmt.num(pe.now, 1)} 倍，高于这段时间 ${Math.round(pe.rank * 100)}% 的交易日` : '亏损期间不计算'}>
        <${LineChart} series=${[{ name: '市盈率', values: pe.pe }]} x=${pe.t} xType="date" yFmt=${v => fmt.num(v, dp)} height=${250} refs=${[{ y: pe.high, label: '偏贵' }, { y: pe.median, label: '中位' }, { y: pe.low, label: '偏便宜' }]} />
        <p class="small muted">用当时已披露的四个季度利润计算，三条线是 20%、50%、80% 分位。</p><//>
    </div>
    <p class="small muted">${first.period} 到 ${last.period} 年报，最新季报 ${st.quarterly.at(-1).period}。这是虚构公司，财报由程序生成。</p>`;
}
