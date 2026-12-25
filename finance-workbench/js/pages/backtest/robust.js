// 稳健性：夏普显著性、重排、随机入场对照、成本和起点敏感度。
import { html, useMemo } from '../../vendor/preact.js';
import { Empty, Field, Note, NumInput, Panel, Seg, Stats, useLocal } from '../../ui/kit.js';
import { FanChart, Histogram, LineChart } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { run } from '../../lib/backtest.js';
import { tradeReturns } from '../../lib/backtest-page.js';
import { deflatedSharpe, each, percentile, randomEntries, reshuffle } from '../../lib/backtest-page-stats.js';
import { drawdown, quantile, returns } from '../../lib/stats.js';
import { day, prepare } from './model.js';
import { TaskBar, useAuto } from './shared.js';

const p0 = v => fmt.pct(v, 0), p1 = v => fmt.pct(v, 1), s1 = v => fmt.spct(v, 1), n2 = v => fmt.num(v, 2);

export function RobustTab({ ctx }) {
  if (!ctx.result.trades.length) return html`<${Empty} icon="shield" title="没有交易，谈不上稳健性" desc="先让策略在这段数据里产生交易。" />`;
  return html`<${Luck} ctx=${ctx} /><${Reorder} ctx=${ctx} /><${Random} ctx=${ctx} /><${Costs} ctx=${ctx} /><${Starts} ctx=${ctx} />`;
}

function Luck({ ctx }) {
  const m = ctx.result.metrics, y = Math.sqrt(ctx.ppy), [trial, setTrial] = useLocal('bt.trials', {}), trials = trial.n || 1;
  const sr = m.sharpe / y, se = Math.sqrt((1 - m.skew * sr + (m.kurt + 2) / 4 * sr * sr) / (m.n - 1)), d = deflatedSharpe({ sr, n: m.n, skew: m.skew, kurt: m.kurt, trials, srStd: trial.sd || undefined });
  return html`<${Panel} title="夏普是真本事还是运气" sub="试的参数越多，越容易碰巧得到好看的结果">
    <${Stats} items=${[
      { label: '夏普', value: n2(m.sharpe), hint: `95% 区间 ${n2((sr - 1.96 * se) * y)} 至 ${n2((sr + 1.96 * se) * y)}` },
      { label: '真实夏普大于 0', value: p0(d.psr), hint: '不计尝试次数' },
      { label: '靠运气能到的夏普', value: n2(d.lucky * y), hint: `试 ${fmt.int(trials)} 组时最高值的期望` },
      { label: '计入尝试次数后', value: p0(d.dsr), hint: d.dsr >= 0.95 ? '达到常用的 95% 门槛' : '没有达到常用的 95% 门槛' },
    ]} />
    <div class="bt-short"><${Field} label="一共试过多少组参数或策略" hint="做过参数寻优会自动填入。手动试过的也应当算进去"><${NumInput} value=${trials} min=${1} max=${1e6} step=${1} onChange=${n => n >= 1 && setTrial({ ...trial, n: Math.round(n) })} /><//></div>
  <//>`;
}

const MODES = [{ id: 'shuffle', label: '打乱交易顺序' }, { id: 'draw', label: '重抽交易' }, { id: 'block', label: '重抽每日收益' }];
const ABOUT = { shuffle: '同样的交易换个先后顺序，期末收益不变，回撤会变', draw: '从已有交易里有放回地抽同样多笔', block: '每次抽连续 20 根的收益，保留短期的涨跌惯性' };
function Reorder({ ctx }) {
  const { result: r, options } = ctx, [pick, setMode] = useLocal('bt.mc', 'draw'), few = r.trades.length < 5, mode = few ? 'block' : pick;
  const rets = useMemo(() => (mode === 'block' ? returns(r.equity) : tradeReturns(r.trades, options.capital)), [ctx, mode]);
  const task = useAuto(async opt => ({ ...await reshuffle({ rets, mode, ...opt }), rets, mode }), [rets]), t = task.result;
  const real = useMemo(() => { if (!t) return null; const path = [1]; for (const x of t.rets) path.push(path.at(-1) * (1 + x)); return { line: t.x.map(k => path[k]), dd: Math.min(...drawdown(path).series), total: path.at(-1) - 1 }; }, [t]);
  return html`<${Panel} title="换一种顺序会怎样" sub=${`${ABOUT[mode]}，重复 1000 次`} actions=${!few && html`<${Seg} label="重排方式" value=${mode} onChange=${setMode} items=${MODES} />`}>
    ${few && html`<${Note}>交易不到 5 笔，只能按每日收益重抽。<//>`}
    <${TaskBar} task=${task} label="正在重排" />
    ${t && html`<${Stats} items=${[
      t.mode !== 'shuffle' && { label: '亏钱的可能', value: p1(t.finals.filter(v => v < 0).length / t.finals.length) },
      t.mode !== 'shuffle' && { label: '较差的 5% 结果', value: s1(quantile(t.finals, 0.05)), hint: `中位数 ${s1(quantile(t.finals, 0.5))}` },
      { label: '回撤中位数', value: p1(quantile(t.dds, 0.5)), hint: `实际 ${p1(real.dd)}${t.mode === 'block' ? '' : '（按每笔平仓算）'}` },
      { label: '较深的 5% 回撤', value: p1(quantile(t.dds, 0.05)), hint: '资金要能承受这个幅度' },
    ].filter(Boolean)} />
    <div class="grid g2">
      <${FanChart} height=${260} x=${t.x} xType="num" xLabel=${t.mode === 'block' ? '第几根' : '第几笔'} yFmt=${n2} bands=${[{ name: '90% 区间', lo: t.lines[0], hi: t.lines[4] }, { name: '50% 区间', lo: t.lines[1], hi: t.lines[3] }]} mid=${t.lines[2]} series=${[{ name: '实际', values: real.line, color: 'var(--ink)' }]} />
      <${Histogram} height=${260} values=${t.dds} fmt=${p0} colors=${['var(--c1)', 'var(--c1)']} refs=${[{ x: real.dd, label: '实际回撤' }]} ariaLabel="最大回撤分布" />
    </div>`}
  <//>`;
}

function Random({ ctx }) {
  const { result: r, bars, options, strat, set } = ctx, m = r.metrics, can = r.trades.length >= 5 && m.exposure < 0.97;
  const task = useAuto(opt => (can ? randomEntries({ bars, result: r, options, ...opt }) : null), [ctx]), t = task.result;
  const rank = t && percentile(t.cagr, m.cagr), guarded = set.stop || set.takeProfit || set.trail;
  return html`<${Panel} title="比随机进场强多少" sub="500 个随机策略，交易次数、每次持有多久、方向和成本都与本策略相同，只有进场时间是随机的">
    ${!can ? html`<${Note}>${r.trades.length < 5 ? '交易不到 5 笔，没法比较。' : '几乎一直满仓，没有择时可以比较。'}<//>` : html`
      <${TaskBar} task=${task} label="正在生成随机策略" />
      ${t && html`<p><strong>${strat.name}的年化 ${s1(m.cagr)}，高于 ${p0(rank)} 的随机策略</strong>；夏普高于 ${p0(percentile(t.sharpe, m.sharpe))}。${rank >= 0.95 ? '进场时机很难用运气解释。' : rank >= 0.8 ? '有一些择时能力的迹象，但还不充分。' : '没有证据说明进场时机优于随机。'}${guarded ? '随机策略不带止损止盈。' : ''}</p>
      <${Histogram} height=${240} values=${t.cagr} fmt=${s1} colors=${['var(--c1)', 'var(--c1)']} refs=${[{ x: m.cagr, label: '本策略' }]} ariaLabel="随机策略的年化收益分布" />`}`}
  <//>`;
}

const COSTS = [0, 0.0002, 0.0005, 0.001, 0.0015, 0.002, 0.003, 0.004, 0.005, 0.0075, 0.01];
/** 曲线降到 level 以下的位置，线性插值；一直没有降到时是 NaN */
const fallsTo = (xs, ys, level) => { const i = ys.findIndex(y => y < level); return i < 1 ? NaN : xs[i - 1] + (xs[i] - xs[i - 1]) * (ys[i - 1] - level) / (ys[i - 1] - ys[i]); };
function Costs({ ctx }) {
  const { result: r, bars, options } = ctx, hold = r.metrics.benchCagr, cur = options.fee + options.slip;
  const t = useAuto(opt => each(COSTS, fee => run({ ...options, fee, slip: 0, bars, target: r.target }).metrics.cagr, opt), [ctx]).result;
  const zero = t && fallsTo(COSTS, t, 0), beat = t && fallsTo(COSTS, t, hold), pct = v => fmt.pct(v, 2);
  return html`<${Panel} title="成本高一点还行吗" sub=${t ? [t[0] < 0 ? '不算成本也是亏的' : Number.isFinite(zero) ? `单边成本到 ${pct(zero)} 时不再赚钱` : '单边成本 1% 时仍然赚钱', t[0] < hold ? '不算成本也跑不赢持有' : Number.isFinite(beat) ? `到 ${pct(beat)} 时不再跑赢持有` : ''].filter(Boolean).join('，') : ''}>
    ${t && html`<${LineChart} height=${240} x=${COSTS} xType="num" xFmt=${pct} xLabel="单边成本（手续费加滑点）" yFmt=${s1} refs=${[{ y: hold, label: '买入持有' }, { x: cur, label: '当前' }]} series=${[{ name: '年化收益', values: t, color: 'var(--c1)' }]} />`}
  <//>`;
}

function Starts({ ctx }) {
  const { bars, n, set } = ctx, at = useMemo(() => [...new Set(Array.from({ length: 25 }, (_, k) => Math.round(k * n * 0.6 / 24)))], [ctx]);
  const t = useAuto(async opt => (await each(at, a => ({ t: bars[a].t, r: prepare({ ...set, range: 'custom', from: day(bars[a].t), to: day(bars[n - 1].t) }).result }), opt)).filter(x => x.r), [ctx]).result;
  const mine = t?.map(x => x.r.metrics.cagr) ?? [], hold = t?.map(x => x.r.metrics.benchCagr) ?? [];
  return html`<${Panel} title="换个开始日期会怎样" sub=${t?.length ? `从不同日期开始、到同一天结束，年化在 ${s1(Math.min(...mine))} 到 ${s1(Math.max(...mine))} 之间，${t.length} 个起点里有 ${mine.filter((v, i) => v > hold[i]).length} 个跑赢持有` : ''}>
    ${t?.length > 1 && html`<${LineChart} height=${240} x=${t.map(x => x.t)} xType="date" yFmt=${s1} zero series=${[{ name: '策略年化', values: mine, color: 'var(--c1)' }, { name: '持有年化', values: hold, color: 'var(--ink-3)' }]} />`}
  <//>`;
}
