// 概览与 VaR。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { Histogram, LineChart } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { barLabel } from '../../core/market.js';
import { portfolioCurve } from '../../core/curve.js';
import { twr } from '../../lib/portfolio.js';
import { covMatrix, drawdown, kurt, mean, skew, std } from '../../lib/stats.js';
import { christoffersen, cvarHist, cvarParam, kupiec, portfolioReturns, rollingVar, scaleVar, simReturns, varCF, varHist, varParam } from '../../lib/risk.js';
import { tDf } from '../../lib/risk-page.js';
import { PairBar, PairKey } from './basket.js';
import { contributions } from './structure.js';

const Loss = ({ x, b }) => html`<span class="rk-loss"><b>${fmt.money(x * b.total, b.base, 0)}</b><small>${fmt.pct(x)}</small></span>`;
const HORIZONS = [1, 5, 10, 20];

export function Overview({ b, m, goTab }) {
  const money = x => fmt.money(x * b.total, b.base, 0);
  const top = useMemo(() => [...contributions(b)].sort((x, y) => y.pct - x.pct).slice(0, 6), [b]);
  const actual = useMemo(() => (b.kind === 'portfolio' ? drawdown(twr(portfolioCurve(b.pf, b.base)).series.map(p => p.nav)).max : NaN), [b]);
  const benchVol = std(b.benchRets) * Math.sqrt(b.ppy);
  const cols = [['var95', '95% VaR'], ['cvar95', '95% CVaR'], ['var99', '99% VaR'], ['cvar99', '99% CVaR']];
  return html`
    <${Stats} items=${[
      { label: '年化波动率', value: fmt.pct(m.vol, 1), hint: `${b.benchName} ${fmt.pct(benchVol, 1)}` },
      { label: 'Beta', value: fmt.num(m.beta), hint: `对${b.benchName}` },
      { label: '单日 VaR 95%', value: money(m.var95), hint: fmt.pct(m.var95) },
      { label: '单日 CVaR 95%', value: money(m.cvar95), hint: fmt.pct(m.cvar95) },
      { label: '最大回撤', value: fmt.pct(m.maxDD, 1), hint: Number.isFinite(actual) ? `实际净值 ${fmt.pct(actual, 1)}` : '按现在的权重回看' },
      { label: '分散化比率', value: fmt.num(m.div), hint: '1 表示没有分散' },
      { label: '最差一天', value: fmt.spct(m.worstRet, 1), hint: barLabel(b.t[m.worst + 1]) },
    ]} />
    <p class="rk-say">${m.var95 > 0
      ? html`如果行情像${b.winText}那样，一直拿着现在这些资产，100 天里大约有 95 天，单日亏损不超过 <b>${money(m.var95)}</b>。其余 5 天平均亏 <b>${money(m.cvar95)}</b>，样本里最差的一天亏 <b>${money(-m.worstRet)}</b>。`
      : html`按${b.winText}的行情，这组资产在 95% 的日子里没有出现单日亏损。`}</p>
    <div class="grid g21">
      <${Panel} title="离高点有多远" sub="假设样本期一直持有现在的权重">
        <${LineChart} height=${250} x=${b.t} xType="date" zero yFmt=${v => fmt.pct(v, 0)} series=${[{ name: '回撤', values: m.dd.series, area: true, color: 'var(--c2)' }]} />
      <//>
      <${Panel} title="风险主要来自" actions=${html`<${Button} kind="ghost" size="sm" onClick=${() => goTab('contrib')}>全部<//>`}>
        <${PairKey} a="权重" b="风险占比" />
        <${Table} rows=${top} rowKey=${r => r.symbol} columns=${[
          { key: 'name', label: '资产', render: r => r.name },
          { key: 'bar', label: '', width: '38%', render: r => html`<${PairBar} a=${r.weight} b=${r.pct} max=${Math.max(...top.map(x => Math.max(x.weight, x.pct)))} />` },
          { key: 'pct', label: '风险占比', align: 'r', render: r => fmt.pct(r.pct, 1) },
        ]} />
      <//>
    </div>
    <${Panel} title="持有几天可能亏多少">
      <${Table} rows=${HORIZONS.map(h => ({ h }))} rowKey=${r => r.h} columns=${[
        { key: 'h', label: '持有期', render: r => `${r.h} 天` }, ...cols.map(([key, label]) => ({ key, label, align: 'r', render: r => html`<${Loss} b=${b} x=${scaleVar(m[key], r.h)} />` })),
      ]} />
      <${Disclosure} title="口径">
        <p class="small muted">VaR 是在给定把握下不会超过的亏损，CVaR 是超过它之后的平均亏损。这里用历史模拟：把现在的权重套到样本期每一天，取收益的分位数；多天按 √天数 放大。现金按零收益计算。</p>
      <//>
    <//>`;
}

const ROLL = [{ id: 'hist', label: '历史' }, { id: 'param', label: '参数' }, { id: 'cf', label: 'Cornish-Fisher' }, { id: 'ewma', label: 'EWMA' }];

export function VarView({ b, m }) {
  const [o, setO] = useLocal('risk.var', { c: 0.95, h: 1, roll: 'hist' });
  const { c, h, roll } = o, put = patch => setO({ ...o, ...patch }), at = v => scaleVar(v, h);
  const rows = useMemo(() => {
    const k = kurt(m.r), df = tDf(k), mc = simReturns({ mu: b.rets.map(mean), cov: covMatrix(b.rets), w: b.w, n: 20000, seed: 7, df });
    return [
      { id: '历史', name: '历史模拟', v: varHist(m.r, c), es: cvarHist(m.r, c), how: '直接数样本里的亏损，不作假设' },
      { id: '参数', name: '参数法', v: varParam(m.r, c), es: cvarParam(m.r, c), how: '当作正态分布，只看均值和波动' },
      { id: 'CF', name: 'Cornish-Fisher', v: varCF(m.r, c), es: NaN, how: `按偏度 ${fmt.num(skew(m.r))}、超额峰度 ${fmt.num(k)} 修正` },
      { id: '蒙特卡洛', name: '蒙特卡洛', v: varHist(mc, c), es: cvarHist(mc, c), how: `按自由度 ${fmt.num(df, 1)} 的 t 分布抽 20,000 次` },
    ];
  }, [m, c]);
  const back = useMemo(() => {
    const all = portfolioReturns(b.full.rets, b.w), from = Math.max(b.start, 250), v = rollingVar(all, 250, c, roll).slice(from), r = all.slice(from);
    if (r.length < 30) return null;
    return { r, v, t: b.full.t.slice(from + 1), k: kupiec(r, v, c), ch: christoffersen(r, v, c) };
  }, [b, c, roll]);
  const level = `${c * 100}%`;
  return html`
    <div class="row">
      <${Seg} label="置信度" value=${c} onChange=${v => put({ c: v })} items=${[{ id: 0.95, label: '95%' }, { id: 0.975, label: '97.5%' }, { id: 0.99, label: '99%' }]} />
      <${Seg} label="持有期" value=${h} onChange=${v => put({ h: v })} items=${HORIZONS.map(id => ({ id, label: `${id} 天` }))} />
    </div>
    <div class="grid g2">
      <${Panel} title="四种算法" sub=${`${level} 置信度，持有 ${h} 天`}>
        <${Table} rows=${rows} rowKey=${r => r.id} columns=${[
          { key: 'name', label: '方法', render: r => html`<strong>${r.name}</strong><small class="rk-how">${r.how}</small>` },
          { key: 'v', label: 'VaR', align: 'r', render: r => html`<${Loss} b=${b} x=${at(r.v)} />` },
          { key: 'es', label: 'CVaR', align: 'r', render: r => (Number.isFinite(r.es) ? html`<${Loss} b=${b} x=${at(r.es)} />` : '—') },
        ]} />
      <//>
      <${Panel} title="单日收益分布" sub=${`${b.winText}，${m.r.length} 天`}>
        <${Histogram} height=${270} values=${m.r} bins=${40} fmt=${v => fmt.pct(v, 1)} split=${-rows[0].v} splitNames=${['亏损超过 VaR', '其余日子']} refs=${rows.map(r => ({ x: -r.v, label: r.id }))} />
      <//>
    </div>
    <${Panel} title="VaR 准不准" sub="每天只用之前 250 天估计，再和当天真实结果比" actions=${html`<${Seg} label="滚动方法" value=${roll} onChange=${v => put({ roll: v })} items=${ROLL} />`}>
      ${back ? html`
        <p class="rk-say">${verdict(back, level)}</p>
        <${LineChart} height=${290} x=${back.t} xType="date" yFmt=${v => fmt.pct(v, 1)}
          series=${[{ name: '当日收益', values: back.r, color: 'var(--c-rest)', width: 1 }, { name: `${level} VaR 下限`, values: back.v.map(v => -v), color: 'var(--teal)' }]}
          marks=${back.r.flatMap((r, i) => (r < -back.v[i] ? [{ x: back.t[i], y: r, tone: 'warn', label: '突破' }] : []))} />`
        : html`<p class="muted">样本不足 280 天，没法滚动检验。把样本长度换成 3 年或全部。</p>`}
      <${Disclosure} title="怎么判断"><p class="small muted">Kupiec 检验看突破次数是否和置信度相符，p 小于 0.05 说明明显偏多或偏少。Christoffersen 检验看突破是否扎堆。EWMA 给近期更高权重（λ=0.94），对波动变化反应最快。</p><//>
    <//>`;
}

function verdict({ k, ch }, level) {
  const judge = !(k.p < 0.05) ? '次数正常' : k.breaches > k.expected ? '突破偏多，这个方法低估了风险' : '突破偏少，这个方法偏保守';
  return html`${k.n} 天里突破 <b>${k.breaches}</b> 次，按 ${level} 置信度应在 ${fmt.num(k.expected, 0)} 次左右，${judge}（Kupiec p = ${fmt.num(k.p)}）。${ch.pInd < 0.05 ? '突破常常连着出现，说明波动放大时它跟得慢。' : ''}`;
}
