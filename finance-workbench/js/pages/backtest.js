// 策略回测：左侧设置，右侧按页签看结果、寻优、检验和比较。
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import { Button, Empty, Loading, Note, Page, Tabs, useDebounced, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { market, useHistory } from '../core/market.js';
import { DEFAULTS, day, paramText, prepare, warnings } from './backtest/model.js';
import { Split } from './backtest/shared.js';
import { Setup } from './backtest/setup.js';
import { ResultTab, metricsOf } from './backtest/result.js';
import { TradesTab } from './backtest/trades.js';
import { TuneTab, WalkTab } from './backtest/tune.js';
import { RobustTab } from './backtest/robust.js';
import { StrategiesTab, SymbolsTab } from './backtest/multi.js';
import { RotationTab } from './backtest/rotation.js';

const TABS = [['result', '结果', ResultTab], ['trades', '交易', TradesTab], ['tune', '参数寻优', TuneTab], ['walk', '前推分析', WalkTab], ['robust', '稳健性', RobustTab], ['symbols', '多标的', SymbolsTab], ['compare', '多策略', StrategiesTab], ['rotation', '组合轮动', null]];
const ASK = '这是一份策略回测结果。请指出这个策略最可能的弱点，有哪些过拟合或运气的迹象，以及接下来最值得做的两三项检验。引用数据里的数字。不要给买卖建议。';

function brief(ctx) {
  const { set, strat, inst, bars, n, options, result } = ctx, m = metricsOf(ctx);
  const cut = x => x && Object.fromEntries(['total', 'cagr', 'vol', 'sharpe', 'maxDD', 'trades', 'winRate', 'payoff', 'exposure'].filter(k => Number.isFinite(x[k])).map(k => [k, +x[k].toFixed(4)]));
  return {
    标的: inst.name, 来源: inst.source === 'history' ? '真实历史' : '模拟或自有数据', 区间: `${day(bars[0].t)} 至 ${day(bars[n - 1].t)}`, 策略: strat.name, 说明: strat.desc, 参数: set.mode === 'formula' ? set.code : paramText(strat, strat.values),
    执行: { 成交: set.exec === 'close' ? '当日收盘' : '次日开盘', 单边成本: options.fee + options.slip, 允许做空: set.short, 止损: set.stop, 止盈: set.takeProfit, 移动止损: set.trail },
    全程: cut(m.all), 买入持有: cut(m.bench), 样本内: cut(m.inn), 样本外: cut(m.out), 最近十笔收益率: result.trades.slice(-10).map(t => +t.ret.toFixed(4)), 提示: warnings(ctx),
  };
}

export default function Backtest({ params }) {
  const ready = useHistory(), [failed, setFailed] = useState(false);
  const [saved, setSaved] = useLocal('bt.set', {}), [tab, setTab] = useLocal('bt.tab', 'result');
  const set = useMemo(() => ({ ...DEFAULTS, ...saved, code: { ...DEFAULTS.code, ...saved.code } }), [saved]), cur = useRef(set), top = useRef(null);
  cur.current = set;
  const change = patch => { cur.current = { ...cur.current, ...(typeof patch === 'function' ? patch(cur.current) : patch) }; setSaved(cur.current); };
  const load = () => { setFailed(false); market.loadHistory().catch(() => setFailed(true)); };
  useEffect(load, []);
  useEffect(() => { if (!params?.symbol) return; if (params.symbol !== cur.current.symbol) change({ symbol: params.symbol }); setTab('result'); }, [params?.symbol]);

  const live = useDebounced(set, 180), waiting = !ready && live.symbol.startsWith('H.');
  const now = useMemo(() => (waiting ? null : prepare(live)), [live, waiting]), good = useRef(null);
  if (now && !now.problem) good.current = now;
  const ctx = now?.problem === 'formula' ? good.current : now?.problem ? null : now, View = TABS.find(t => t[0] === tab)?.[2] ?? ResultTab, notes = ctx ? warnings(ctx) : [];
  const show = id => { setTab(id); top.current?.scrollIntoView({ block: 'start' }); };
  const useSim = html`<${Button} kind="primary" onClick=${() => change({ symbol: 'IDX300', range: 'all' })}>改用模拟沪深 300<//>`;
  const blocked = waiting ? (failed ? html`<${Empty} icon="database" title="历史样本没有加载成功" desc="可以重试，或先用模拟行情。" action=${html`<div class="row"><${Button} icon="refresh" onClick=${load}>重试<//>${useSim}</div>`} />` : html`<${Loading} label="正在加载历史行情" />`)
    : ctx ? null : now?.problem === 'missing' ? html`<${Empty} icon="search" title="没有这个标的的行情" desc=${set.symbol} action=${useSim} />`
      : now?.problem === 'short' ? html`<${Empty} icon="candles" title="这段区间太短" desc=${`只有 ${now.n} 根 K 线，至少要 30 根。`} action=${html`<${Button} onClick=${() => change({ range: 'all' })}>用全部数据<//>`} />` : html`<${Empty} icon="flask" title="先把公式写对" desc=${now?.error?.message} />`;
  const title = ctx && `${ctx.inst.name}，${set.interval === '1w' ? '周线' : '日线'}，${ctx.strat.name}${ctx.strat.key === 'formula' ? '' : ` ${Object.values(ctx.strat.values).join('/')}`}`;

  return html`<${Page} title="策略回测" desc=${tab === 'rotation' ? '调仓日收盘后排名，下一根收盘成交。' : '信号在收盘后算出，默认下一根开盘成交。'} actions=${ctx && tab !== 'rotation' && html`<${AskAI} title="AI 找弱点" prompt=${ASK} data=${() => brief(ctx)} />`}>
    <div ref=${top} class="bt-top"><${Tabs} value=${tab} onChange=${setTab} items=${TABS.map(([id, label]) => ({ id, label }))} /></div>
    ${tab === 'rotation' ? (ready || failed ? html`<${RotationTab} />` : html`<${Loading} label="正在加载历史行情" />`) : html`<${Split} title=${title ?? '设置'} source=${ctx?.inst.source} side=${html`<${Setup} set=${set} change=${change} ctx=${now ?? {}} />`}>
      ${now?.problem === 'formula' && ctx && html`<${Note} tone="warn">公式有错，下面还是上一次的结果。${now.error.message}<//>`}
      ${notes.length > 0 && html`<${Note} tone="warn">${notes.map(x => html`<span key=${x} class="bt-line">${x}</span>`)}<//>`}
      ${blocked ?? html`<${View} ctx=${ctx} change=${change} open=${show} />`}
    <//>`}
  <//>`;
}
