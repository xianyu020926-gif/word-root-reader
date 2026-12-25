// 参数寻优与前推分析，两个页签共用一组寻优范围。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Empty, Field, IconButton, Note, NumInput, Panel, Seg, Select, Stats, Table, toast, useLocal } from '../../ui/kit.js';
import { Heatmap, LineChart, Scatter } from '../../charts/basic.js';
import { dir, fmt } from '../../core/format.js';
import { expandGrid, walkForward } from '../../lib/backtest.js';
import { bestCell, defaultRange, neighborMean, segment } from '../../lib/backtest-page.js';
import { overfitProbability, spearman, sweep } from '../../lib/backtest-page-stats.js';
import { mean, std } from '../../lib/stats.js';
import { perf } from '../../lib/perf.js';
import { METRICS, applyParams, day, paramText } from './model.js';
import { TaskBar, useTask } from './shared.js';

const LIMIT = 1500, AUTO = 8e5; // 组合数上限；计算量（组合数 × 根数）不超过 AUTO 时自动开始
const isNum = Number.isFinite, finite = list => list.filter(isNum);
const axis = ({ min, max, step }) => (step > 0 && max >= min ? Array.from({ length: Math.min(LIMIT + 1, Math.floor((max - min) / step + 1e-6) + 1) }, (_, i) => +(min + i * step).toFixed(8)) : []);
const metricOptions = Object.entries(METRICS).map(([value, m]) => ({ value, label: m.label }));

function useGrid(ctx) {
  const { strat, set } = ctx, id = strat.sig ?? strat.key;
  const [all, setAll] = useLocal('bt.tune', {});
  const own = all[id] ?? {}, find = k => strat.params.find(p => p.key === k);
  let keys = (own.keys ?? []).filter(find);
  if (!keys.length) keys = strat.params.slice(0, 2).map(p => p.key);
  const params = keys.map(find), ranges = params.map(p => own.ranges?.[p.key] ?? defaultRange(p, strat.values[p.key])), values = ranges.map(axis);
  const grid = Object.fromEntries(keys.map((k, i) => [k, values[i]])), size = values.reduce((a, v) => a * v.length, 1);
  const tuned = { ...strat, params: strat.params.map(p => ({ ...p, def: strat.values[p.key] })), signal: (_bars, p) => ctx.targetOf(p) };
  // 正在寻优的参数现在取什么值不影响结果，所以不写进 tag，采用一组参数后不用重算
  const { params: _p, code: _c, savedId: _s, ...base } = set, rest = strat.params.filter(p => !keys.includes(p.key)).map(p => strat.values[p.key]);
  const tag = JSON.stringify([base, id, rest, grid]);
  const combos = useMemo(() => (size && size <= LIMIT ? expandGrid(grid, tuned) : []), [tag]);
  const save = patch => setAll({ ...all, [id]: { keys, ranges: Object.fromEntries(keys.map((k, i) => [k, ranges[i]])), ...patch } });
  return { strat, keys, params, ranges, values, grid, size, tuned, combos, tag, save };
}

function GridForm({ g, children }) {
  const { strat, keys, params, ranges, save, size, combos } = g, spare = strat.params.find(p => !keys.includes(p.key));
  const put = (i, k, v) => isNum(v) && save({ ranges: Object.fromEntries(keys.map((key, j) => [key, i === j ? { ...ranges[j], [k]: v } : ranges[j]])) });
  return html`
    ${params.map((p, i) => html`<div class="bt-axis" key=${i}>
      <${Field} label=${i ? '参数二' : '参数一'}><${Select} value=${p.key} onChange=${key => save({ keys: keys.map((k, j) => (i === j ? key : k)) })} options=${strat.params.filter(x => x.key === p.key || !keys.includes(x.key)).map(x => ({ value: x.key, label: x.label }))} /><//>
      ${[['min', '从'], ['max', '到'], ['step', '步长']].map(([k, label]) => html`<${Field} key=${k} label=${label}><${NumInput} value=${ranges[i][k]} min=${k === 'step' ? p.step : p.min} max=${p.max} step=${p.step} onChange=${v => put(i, k, v)} /><//>`)}
      ${i === 1 && html`<${IconButton} icon="x" label="只调一个参数" onClick=${() => save({ keys: [keys[0]] })} />`}
    </div>`)}
    ${size > LIMIT ? html`<${Note} tone="warn">组合超过 ${fmt.int(LIMIT)} 组，请加大步长或缩小范围。<//>` : !combos.length && html`<${Note} tone="warn">这个范围里没有可用的组合。<//>`}
    <div class="row">${keys.length < 2 && spare && html`<${Button} icon="plus" onClick=${() => save({ keys: [...keys, spare.key] })}>再加一个参数<//>`}${children}</div>`;
}
const NoParams = () => html`<${Empty} icon="sliders" title="这个策略没有可调的参数" desc="换一个策略，或者在公式里写上数字，例如 ma(20)。" />`;

/* ---------- 参数寻优 ---------- */
function layout({ rows, params, values }, metric) {
  const index = new Map(rows.map((x, i) => [params.map(p => x.params[p.key]).join('|'), i]));
  const pos = (values[1] ?? ['']).map(y => values[0].map(x => index.get(values[1] ? `${x}|${y}` : `${x}`) ?? -1));
  const gridOf = seg => pos.map(r => r.map(i => (rows[i]?.[seg]?.exposure ? rows[i][seg][metric] : NaN)));
  const inn = gridOf('inn'), out = gridOf('out'), near = neighborMean(inn), order = finite(out.flat()).sort((a, b) => b - a);
  const pick = (name, at) => at && { name, params: rows[pos[at.r][at.c]].params, inn: inn[at.r][at.c], near: near[at.r][at.c], out: out[at.r][at.c] };
  return { rows, params, values, pos, inn, out, near, pick, best: pick('样本内最好', bestCell(inn)), safe: pick('更稳健的一组', bestCell(near)), order, rho: spearman(inn.flat(), out.flat()) };
}

export function TuneTab({ ctx, change }) {
  const g = useGrid(ctx), task = useTask(), { strat, bars, options, split, n, result } = ctx, { tag, combos, params, values } = g;
  const [metric, setMetric] = useLocal('bt.metric', 'sharpe'), [, setTrials] = useLocal('bt.trials', {});
  const [look, setLook] = useState('inn'), [cell, setCell] = useState(null);
  const m = METRICS[metric], tested = split < n;
  const start = () => {
    setCell(null);
    task.start(async opt => {
      const rows = await sweep({ bars, combos, targetOf: ctx.targetOf, options, split, ...opt });
      setTrials({ n: rows.length, sd: std(finite(rows.map(x => x.inn.sharpe / Math.sqrt(ctx.ppy)))) });
      return { rows, params, values, ...overfitProbability(rows.map(x => x.blocks)) };
    }, tag);
  };
  useEffect(() => {
    if (!combos.length || combos.length * n > AUTO || task.tag === tag) return undefined;
    const id = setTimeout(start, 300);
    return () => clearTimeout(id);
  }, [tag]);
  const v = useMemo(() => task.result && layout(task.result, metric), [task.result, metric]);
  if (!strat.params.length) return html`<${NoParams} />`;
  const now = { name: '当前参数', params: strat.values, inn: segment(result, 0, split - 1, options)[metric], near: NaN, out: tested ? segment(result, split, n - 1, options)[metric] : NaN };
  const list = v ? [v.best, v.safe, now, cell && v.pick('点选的一组', cell)].filter(Boolean) : [], rank = x => (isNum(x.out) ? 1 + v.order.filter(o => o > x.out).length : NaN);
  const judge = v && tested && v.order.length >= 8, weak = v && (task.result.pbo > 0.4 || (judge && !(v.rho > 0.2))), show = x => (isNum(x) ? m.fmt(x) : '—');
  const use = x => { g.save({}); change(applyParams(ctx.set, Object.fromEntries(g.keys.map(k => [k, x.params[k]])))); toast(`已采用${x.name}`); };
  return html`
    <${Panel} title="寻优范围">
      <${GridForm} g=${g}>
        <${Field} label="比较哪个指标"><${Select} value=${metric} options=${metricOptions} onChange=${setMetric} /><//>
        ${task.state !== 'run' && task.tag !== tag && html`<${Button} kind="primary" icon="play" disabled=${!combos.length} onClick=${start}>计算 ${fmt.int(combos.length)} 组<//>`}
        <span class="small muted">共 ${fmt.int(combos.length)} 组${task.result && task.tag !== tag ? '，设置已变，下面是上一次的结果' : ''}</span>
      <//>
      <${TaskBar} task=${task} label="正在逐组回测" />
    <//>
    ${v && html`
    <${Panel} title=${`${m.label}随参数的变化`} sub=${v.values[1] ? `横轴 ${v.params[0].label}，纵轴 ${v.params[1].label}；点一格可以看它的样本外表现` : `横轴 ${v.params[0].label}`}
      actions=${v.values[1] && html`<${Seg} label="看哪一段" value=${look} onChange=${setLook} items=${[{ id: 'inn', label: '样本内' }, { id: 'near', label: '邻域平均' }, tested && { id: 'out', label: '样本外' }].filter(Boolean)} />`}>
      ${v.values[1] ? html`<${Heatmap} rows=${v.values[1]} cols=${v.values[0]} values=${v[look]} fmt=${m.fmt} scale=${['winRate', 'maxDD', 'profitFactor'].includes(metric) ? 'seq' : undefined} onCell=${(r, c) => v.pos[r][c] >= 0 && setCell({ r, c })} ariaLabel="参数热力图" />`
        : html`<${LineChart} height=${260} x=${v.values[0]} xType="num" yFmt=${m.fmt} xLabel=${v.params[0].label} refs=${[{ x: strat.values[v.params[0].key], label: '当前' }]}
          series=${[{ name: '样本内', values: v.inn[0], color: 'var(--c1)' }, { name: '邻域平均', values: v.near[0], color: 'var(--c1)', dash: '5 4' }, tested && { name: '样本外', values: v.out[0], color: 'var(--c2)' }].filter(Boolean)} />`}
    <//>
    <${Panel} title="选哪一组">
      <${Table} rows=${list} rowKey=${x => x.name} empty="没有可比较的组合" columns=${[
        { key: 'name', label: '', render: x => html`${x.name}<br /><small class="muted">${paramText(strat, x.params, v.params.map(p => p.key))}</small>` },
        { key: 'inn', label: `样本内${m.label}`, align: 'r', render: x => show(x.inn) }, { key: 'near', label: '邻域平均', align: 'r', render: x => show(x.near), hideSm: true },
        tested && { key: 'out', label: `样本外${m.label}`, align: 'r', render: x => show(x.out) }, tested && { key: 'rank', label: '样本外名次', align: 'r', hideSm: true, render: x => (isNum(rank(x)) ? `${rank(x)} / ${v.order.length}` : '—') },
        { key: 'use', label: '', align: 'r', render: x => x !== now && html`<${Button} size="sm" onClick=${() => use(x)}>采用<//>` },
      ]} />
      ${v.best && html`<${Note} tone=${weak ? 'warn' : undefined}>
        ${tested && isNum(v.best.out) ? `样本内最好的一组，${m.label}从 ${show(v.best.inn)} 变成样本外的 ${show(v.best.out)}，在 ${v.order.length} 组里排第 ${rank(v.best)}。样本内外的名次相关是 ${fmt.num(v.rho, 2)}（1 是完全一致，0 是没有关系）。` : ''}
        ${isNum(task.result.pbo) ? `过拟合概率 ${fmt.pct(task.result.pbo, 0)}：把样本内切成 10 段反复换着检验，按夏普选出的最好组合有这么多次落到后一半，50% 等于瞎猜。` : ''}
        ${weak ? '挑参数在这里没有带来可靠的优势，不要只因为最好就采用。' : judge ? '参数的好坏在样本外大体保持，仍建议选周围一圈都不错的一组（更稳健的一组）。' : tested ? '' : '没有留样本外，看不出这些参数换一段数据还行不行。'}<//>`}
    <//>
    ${tested && html`<${Panel} title="样本内与样本外" sub="一点是一组参数。越靠近右上方越好；看不出斜率，说明样本内的排名没有参考价值">
      <${Scatter} height=${280} labels=${false} xLabel=${`样本内${m.label}`} yLabel=${`样本外${m.label}`} xFmt=${m.fmt} yFmt=${m.fmt}
        points=${v.pos.flat().map((i, k) => i >= 0 && { x: v.inn.flat()[k], y: v.out.flat()[k], label: paramText(strat, v.rows[i].params, v.params.map(p => p.key)) }).filter(Boolean)} />
    <//>`}`}`;
}

/* ---------- 前推分析 ---------- */
const TRAIN = [1, 2, 3, 5, 8].map(y => ({ value: y, label: `${y} 年` })), TEST = [[0.25, '3 个月'], [0.5, '半年'], [1, '1 年'], [2, '2 年']].map(([value, label]) => ({ value, label }));

export function WalkTab({ ctx }) {
  const g = useGrid(ctx), task = useTask(), { bars, options, n, ppy } = ctx, { combos } = g;
  const [metric, setMetric] = useLocal('bt.metric', 'sharpe'), [w, setW] = useLocal('bt.walk', { train: 3, test: 1, mode: 'roll' });
  const trainBars = Math.round(w.train * ppy), testBars = Math.max(5, Math.round(w.test * ppy)), windows = Math.max(0, Math.ceil((n - trainBars) / testBars)), can = windows >= 2 && combos.length > 0;
  const tag = JSON.stringify([g.tag, metric, w]), m = METRICS[metric];
  const start = () => task.start(async opt => ({ ...await walkForward({ ...options, bars, strategy: g.tuned, grid: g.grid, metric, trainBars, testBars, anchored: w.mode === 'grow', ...opt }), metric, params: g.params }), tag);
  useEffect(() => {
    if (!can || combos.length * (n + windows * trainBars) > AUTO * 4 || task.tag === tag) return undefined;
    const id = setTimeout(start, 300);
    return () => clearTimeout(id);
  }, [tag]);
  const r = task.result, b = useMemo(() => r && perf(r.bench, r.times, options), [r]);
  if (!ctx.strat.params.length) return html`<${NoParams} />`;
  const segs = r?.segments ?? [], M = METRICS[r?.metric ?? metric], train = mean(finite(segs.map(s => s.trainMetric))), test = mean(finite(segs.map(s => s.testMetric))), eff = train > 0 ? test / train : NaN;
  const text = s => (r.params ?? []).map(p => s.params[p.key]).join(' / '), moves = segs.filter((s, i) => i && text(s) !== text(segs[i - 1])).length, hold = x => `持有 ${x}`;
  return html`
    <${Panel} title="前推设置" sub="在训练段里选最好的参数，用到紧接着的检验段，再往前滚动。检验段拼起来的净值从没被用来选参数">
      <${GridForm} g=${g}>
        <${Field} label="训练长度"><${Select} value=${w.train} options=${TRAIN} onChange=${x => setW({ ...w, train: +x })} /><//>
        <${Field} label="检验长度"><${Select} value=${w.test} options=${TEST} onChange=${x => setW({ ...w, test: +x })} /><//>
        <${Field} label="训练窗口"><${Seg} value=${w.mode} onChange=${mode => setW({ ...w, mode })} items=${[{ id: 'roll', label: '滚动' }, { id: 'grow', label: '累积' }]} /><//>
        <${Field} label="按哪个指标选"><${Select} value=${metric} options=${metricOptions} onChange=${setMetric} /><//>
        ${task.state !== 'run' && task.tag !== tag && html`<${Button} kind="primary" icon="play" disabled=${!can} onClick=${start}>开始前推<//>`}
      <//>
      ${windows < 2 ? html`<${Note} tone="warn">数据不够长：现有 ${fmt.int(n)} 根，训练 ${fmt.int(trainBars)} 根加两段检验放不下。请缩短训练长度，或选更长的区间。<//>` : html`<p class="small muted">${windows} 个窗口，每个窗口比较 ${fmt.int(combos.length)} 组参数${r && task.tag !== tag ? '。设置已变，下面是上一次的结果' : ''}</p>`}
      <${TaskBar} task=${task} label="正在前推" />
    <//>
    ${r && segs.length > 0 && html`
    <${Stats} items=${[
      { label: '样本外年化', value: fmt.spct(r.metrics.cagr, 1), dir: dir(r.metrics.cagr), hint: hold(fmt.spct(b.cagr, 1)) },
      { label: '样本外夏普', value: fmt.num(r.metrics.sharpe, 2), hint: hold(fmt.num(b.sharpe, 2)) },
      { label: '最大回撤', value: fmt.pct(r.metrics.maxDD, 1), hint: hold(fmt.pct(b.maxDD, 1)) },
      { label: '前推效率', value: fmt.pct(eff, 0), hint: `${M.label} ${M.fmt(train)} → ${M.fmt(test)}` },
      { label: '盈利窗口', value: `${segs.filter(s => s.testReturn > 0).length} / ${segs.length}` },
    ]} />
    ${isNum(eff) && eff < 0.5 && html`<${Note} tone="warn">检验段只留住了训练段 ${fmt.pct(Math.max(0, eff), 0)} 的${M.label}。低于 50% 通常说明参数贴合了过去的噪声。<//>`}
    <${Panel} title="拼接的样本外净值"><${LineChart} height=${300} x=${r.times} xType="date" yFmt=${v => fmt.compact(v, 1)} series=${[{ name: '前推策略', values: r.equity, color: 'var(--c1)' }, { name: '买入持有', values: r.bench, color: 'var(--ink-3)' }]} /><//>
    <${Panel} title="选出的参数" sub=${`${segs.length} 个窗口里换了 ${moves} 次${moves > segs.length * 0.6 ? '，很不稳定' : ''}`}><div class="grid g2">${r.params.map(p => html`<${LineChart} key=${p.key} height=${180} x=${segs.map(s => s.testFrom)} xType="date" yLabel=${p.label} yFmt=${v => fmt.trim(v)} series=${[{ name: p.label, values: segs.map(s => s.params[p.key]), color: 'var(--c1)' }]} />`)}</div><//>
    <${Panel} title="逐个窗口"><${Table} max=${12} rows=${segs} rowKey=${s => s.testFrom} columns=${[
      { key: 'testFrom', label: '检验期', render: s => html`${day(s.testFrom)}<br /><small class="muted">至 ${day(s.testTo)}</small>` }, { key: 'params', label: r.params.map(p => p.label).join(' / '), render: text },
      { key: 'trainMetric', label: `训练${M.label}`, align: 'r', render: s => M.fmt(s.trainMetric) }, { key: 'testMetric', label: `检验${M.label}`, align: 'r', render: s => M.fmt(s.testMetric) },
      { key: 'testReturn', label: '检验收益', align: 'r', render: s => html`<span class=${dir(s.testReturn)}>${fmt.spct(s.testReturn, 1)}</span>` },
    ]} /><//>`}`;
}
