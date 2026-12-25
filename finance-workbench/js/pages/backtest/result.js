// 结果页签：主要指标、当前信号、净值与回撤、指标对照、月度和年度收益。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { GroupedBars, Heatmap, LineChart } from '../../charts/basic.js';
import { dir, fmt } from '../../core/format.js';
import { go } from '../../core/router.js';
import { run } from '../../lib/backtest.js';
import { segment } from '../../lib/backtest-page.js';
import { flipPrices } from '../../lib/backtest-page-stats.js';
import { monthlyReturns, perf, yearlyReturns } from '../../lib/perf.js';
import { drawdown } from '../../lib/stats.js';
import { day } from './model.js';
import { saveCsv } from './shared.js';

/** 策略、持有、样本内、样本外四组指标 */
export function metricsOf(ctx) {
  const { result: r, split, n, options } = ctx;
  return {
    all: r.metrics, bench: perf(r.bench, r.times, options),
    inn: split < n ? segment(r, 0, split - 1, options) : null, out: split < n ? segment(r, split, n - 1, options) : null,
  };
}
const p1 = v => fmt.pct(v, 1), s1 = v => fmt.spct(v, 1), n2 = v => fmt.num(v, 2);
const ROWS = [
  ['累计收益', 'total', s1], ['年化收益', 'cagr', s1], ['年化波动', 'vol', p1], ['夏普', 'sharpe', n2], ['索提诺', 'sortino', n2], ['卡玛', 'calmar', n2],
  ['最大回撤', 'maxDD', p1], ['回撤历时天数', 'ddDays', fmt.int], ['最差单根', 'worst', p1], ['贝塔', 'beta', n2], ['年化阿尔法', 'alpha', s1],
  ['持仓时间', 'exposure', p1], ['已平仓交易', 'trades', fmt.int], ['胜率', 'winRate', p1], ['盈亏比', 'payoff', n2], ['利润因子', 'profitFactor', n2], ['平均每笔', 'avgRet', v => fmt.spct(v, 2)], ['平均持有根数', 'avgBars', v => fmt.num(v, 1)],
];

export function ResultTab({ ctx, change }) {
  const { result: r, bars, n, split, strat, options, inst, set, ppy } = ctx;
  const [log, setLog] = useLocal('bt.log', 'lin');
  const m = useMemo(() => metricsOf(ctx), [ctx]);
  const drag = useMemo(() => run({ ...options, fee: 0, slip: 0, bars, target: r.target }).metrics.cagr - m.all.cagr, [ctx]);
  const dd = useMemo(() => [drawdown(r.equity).series, drawdown(r.bench).series], [ctx]);
  const bands = split < n ? [{ from: r.times[split], to: r.times[n - 1], label: '样本外' }] : [];
  const { all: a, bench: b } = m, hold = v => `持有 ${v}`;
  const exportCurve = () => saveCsv(`净值-${inst.name}`, r.times.map((t, i) => ({ 日期: day(t), 策略净值: +r.equity[i].toFixed(2), 买入持有: +r.bench[i].toFixed(2), 仓位: +r.weights[i].toFixed(4), 回撤: +dd[0][i].toFixed(5) })));
  const cell = (key, f) => row => (Number.isFinite(row.m[key]?.[row.k]) ? f(row)(row.m[key][row.k]) : '—');
  const rows = ROWS.map(([label, k, f]) => ({ label, k, f, m: { ...m, bench: ['beta', 'alpha', 'winRate'].includes(k) ? {} : m.bench } }));
  return html`
    <div class="bt-n4"><${Stats} items=${[
      { label: '累计收益', value: s1(a.total), dir: dir(a.total), hint: hold(s1(b.total)) },
      { label: '年化收益', value: s1(a.cagr), dir: dir(a.cagr), hint: hold(s1(b.cagr)) },
      { label: '夏普', value: n2(a.sharpe), hint: hold(n2(b.sharpe)) },
      { label: '最大回撤', value: p1(a.maxDD), hint: hold(p1(b.maxDD)) },
      { label: '胜率', value: fmt.pct(a.winRate, 0), hint: `${a.trades} 笔已平仓` },
      { label: '盈亏比', value: n2(a.payoff), hint: `利润因子 ${n2(a.profitFactor)}` },
      { label: '持仓时间', value: fmt.pct(a.exposure, 0), hint: `年换手 ${fmt.num(a.turnover / a.years, 1)} 倍` },
      { label: '成本拖累', value: `${fmt.pct(drag, 2)}/年`, hint: `共 ${fmt.cmoney(a.totalCost, inst.currency)}` },
    ]} /></div>
    <${Signal} ctx=${ctx} change=${change} />
    <${Panel} title="净值与回撤" sub=${`${fmt.cmoney(options.capital, inst.currency, 1)} 起步，期末 ${fmt.cmoney(r.equity[n - 1], inst.currency)}`}
      actions=${html`<${Seg} label="坐标" value=${log} onChange=${setLog} items=${[{ id: 'lin', label: '普通' }, { id: 'log', label: '对数' }]} /><${Button} size="sm" icon="download" onClick=${exportCurve}>导出<//>`}>
      <${LineChart} height=${300} log=${log === 'log'} x=${r.times} xType="date" yFmt=${v => fmt.compact(v, 1)} bands=${bands} ariaLabel="策略与买入持有的净值"
        series=${[{ name: strat.name, values: r.equity, color: 'var(--c1)' }, { name: '买入持有', values: r.bench, color: 'var(--ink-3)' }]} />
      <${LineChart} height=${170} x=${r.times} xType="date" yFmt=${v => fmt.pct(v, 0)} bands=${bands.map(({ label: _l, ...x }) => x)} ariaLabel="回撤"
        series=${[{ name: '策略回撤', values: dd[0], color: 'var(--c1)', area: true }, { name: '持有回撤', values: dd[1], color: 'var(--ink-3)' }]} />
    <//>
    <${Panel} title="指标对照"><div class="bt-metrics"><${Table} rows=${rows} rowKey=${x => x.k} columns=${[
      { key: 'label', label: '' }, { key: 'all', label: '策略', align: 'r', render: cell('all', x => x.f) }, { key: 'bench', label: '买入持有', align: 'r', render: cell('bench', x => x.f) },
      split < n && { key: 'inn', label: '样本内', align: 'r', render: cell('inn', x => x.f) }, split < n && { key: 'out', label: '样本外', align: 'r', render: cell('out', x => x.f) },
    ]} /></div>
      <${Disclosure} title="计算口径"><p class="small">信号只用截至当根收盘的数据。年化按每年 ${ppy} 根折算，夏普已扣除 ${fmt.pct(set.rf, 1)} 的无风险利率。买入持有不计成本；指数是价格指数，不含分红。同一根里止损止盈都碰到时按止损算。没有考虑整手、涨跌停、停牌和融券费用。</p><//>
    <//>
    <${Calendar} ctx=${ctx} />`;
}

function Calendar({ ctx }) {
  const { result: r } = ctx;
  const { years, grid, mine, held } = useMemo(() => {
    const month = monthlyReturns(r.equity, r.times), mine = yearlyReturns(r.equity, r.times), held = yearlyReturns(r.bench, r.times), years = mine.map(x => x.y).reverse();
    const at = new Map(month.map(x => [`${x.y}-${x.m}`, x.r]));
    return { years, mine, held, grid: years.map(y => [...Array.from({ length: 12 }, (_, i) => at.get(`${y}-${i + 1}`) ?? NaN), mine.find(x => x.y === y).r]) };
  }, [ctx]);
  return html`
    <${Panel} title="年度收益"><${GroupedBars} height=${250} labels=${mine.map(x => String(x.y))} fmt=${v => fmt.spct(v, 0)} series=${[{ name: '策略', values: mine.map(x => x.r), color: 'var(--c1)' }, { name: '买入持有', values: held.map(x => x.r), color: 'var(--c-rest)' }]} /><//>
    <${Panel} title="月度收益" sub="单位：%"><${Heatmap} rows=${years} cols=${[...Array.from({ length: 12 }, (_, i) => `${i + 1} 月`), '全年']} values=${grid} scale="updown" min=${-0.1} max=${0.1} cellH=${24} fmt=${v => fmt.num(v * 100, 1)} ariaLabel="月度收益" /><//>`;
}

/* ---------- 当前信号 ---------- */
const NAME = { 1: '持有多头', 0: '空仓', '-1': '持有空头' };
function Signal({ ctx, change }) {
  const { result: r, bars, n, strat, inst, set, latest } = ctx, live = latest && inst.source !== 'history';
  const held = Math.sign(r.qty[n - 1]), want = Math.sign(r.target[n - 1]);
  const [flip, setFlip] = useState(null);
  useEffect(() => {
    setFlip(null);
    if (!live || strat.passive || strat.fromStart) return undefined;
    const clip = t => Math.sign(set.short ? t : Math.max(0, t)) || 0, ctl = new AbortController();
    const id = setTimeout(() => flipPrices(ctx.all, list => clip(strat.signal(list, strat.values).at(-1)), { signal: ctl.signal }).then(setFlip, () => {}), 250);
    return () => { clearTimeout(id); ctl.abort(); };
  }, [ctx]);
  let i = n - 1;
  while (i > 0 && Math.sign(r.qty[i - 1]) === held) i--;
  const stopped = want && !held && Math.sign(r.target[n - 2]) === want;
  const act = stopped ? '已被止损或止盈，等信号消失后再进场' : want === held ? '下一根没有动作' : `下一根${set.exec === 'close' ? '' : '开盘'}${want > 0 ? '买入' : want < 0 ? '做空' : held > 0 ? '卖出' : '平空'}`;
  const near = [flip?.up && { ...flip.up, op: '>=' }, flip?.down && { ...flip.down, op: '<=' }].filter(Boolean);
  const price = v => fmt.price(inst, v);
  return html`<div class="bt-signal">
    <p><strong>${live ? '当前信号' : '区间末日信号'}：${NAME[held]}</strong>，自 ${day(bars[i].t)} 起 ${n - i} 根；${act}。
      ${near.map(x => ` 收盘${x.op === '>=' ? '不低于' : '不高于'} ${price(x.price)} 时转为${{ 1: '多头', 0: '空仓', '-1': '空头' }[x.to]}。`).join('')}</p>
    <div class="row">${live ? html`
      ${near.map(x => html`<${Button} key=${x.op} size="sm" icon="bell" onClick=${() => go('alerts', { action: 'new', symbol: inst.symbol, kind: 'price', op: x.op, value: +x.price.toFixed(inst.dp ?? 2) })}>${x.op === '>=' ? '涨到' : '跌到'} ${price(x.price)} 提醒<//>`)}
      <${Button} size="sm" icon="swap" onClick=${() => go('paper', { symbol: inst.symbol, side: want < held ? 'sell' : 'buy' })}>去模拟交易<//>`
      : html`<span class="small muted">${day(bars[n - 1].t)} 之后没有计入，不能用来下单。</span><button type="button" class="link small" onClick=${() => change(inst.source === 'history' ? { symbol: 'IDX300', range: 'all' } : { range: 'all' })}>${inst.source === 'history' ? '看它在沪深 300 模拟上的今日信号' : '用到最新一根'}</button>`}</div>
  </div>`;
}
