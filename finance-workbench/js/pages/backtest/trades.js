// 交易页签：带买卖点的 K 线、逐笔明细、分布、浮亏浮盈、分组统计、仓位。
import { html, useMemo, useRef, useState } from '../../vendor/preact.js';
import { Button, Change, Empty, Panel, Seg, Table } from '../../ui/kit.js';
import { Histogram, LineChart, Scatter } from '../../charts/basic.js';
import { KLine } from '../../charts/kline.js';
import { fmt } from '../../core/format.js';
import { quantile } from '../../lib/stats.js';
import { groupTrades } from '../../lib/backtest-page.js';
import { studiesOf } from '../../lib/backtest-page-rules.js';
import { day } from './model.js';
import { saveCsv } from './shared.js';

const SIDE = { long: '多', short: '空' }, p1 = v => fmt.spct(v, 1);

export function TradesTab({ ctx }) {
  const { result: r, bars, set, strat, inst, flat, n } = ctx, list = r.trades;
  const api = useRef(null), box = useRef(null);
  const [at, setAt] = useState(null), [side, setSide] = useState('mae'), [log, setLog] = useState('lin');
  const marks = useMemo(() => {
    const seen = new Set();
    return list.flatMap(t => {
      const long = t.side === 'long', first = !seen.has(t.entryIndex);
      seen.add(t.entryIndex);
      return [first && { t: t.entryT, price: t.entryPrice, kind: long ? 'buy' : 'sell', text: long ? '开多' : '开空' }, !t.open && { t: t.exitT, price: t.exitPrice, kind: long ? 'sell' : 'buy', text: `${t.reason} ${p1(t.ret)}` }].filter(Boolean);
    });
  }, [ctx]);
  const studies = useMemo(() => studiesOf(strat.key, strat.values, strat.key === 'formula' ? set.code : null), [ctx]);
  if (!list.length) return html`<${Empty} icon="candles" title="没有交易" desc="这段区间里策略没有发出信号。可以换参数、换区间，或检查公式条件是否过严。" />`;
  const jump = t => {
    setAt(t.no);
    api.current?.scrollTo((t.entryT + t.exitT) / 2);
    api.current?.hover(t.entryT);
    box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const rows = list.map((t, i) => ({ ...t, no: i + 1 })), done = rows.filter(t => !t.open), wins = done.filter(t => t.pnl > 0);
  const deep = quantile(wins.map(t => -t.mae), 0.9), price = v => fmt.price(inst, v);
  const groups = [...groupTrades(list, t => (t.side === 'long' ? '做多' : '做空')), ...groupTrades(list, t => `因${t.reason}`), { ...groupTrades(list, () => 1)[0], name: '全部' }];
  const save = () => saveCsv(`交易-${inst.name}`, rows.map(t => ({
    序号: t.no, 方向: SIDE[t.side], 开仓日: day(t.entryT), 开仓价: t.entryPrice, 平仓日: t.open ? '' : day(t.exitT), 平仓价: t.exitPrice, 数量: t.qty, 持有根数: t.bars,
    '收益率%': +(t.ret * 100).toFixed(3), 盈亏: +t.pnl.toFixed(2), 成本: +t.cost.toFixed(2), '最大浮亏%': +(t.mae * 100).toFixed(2), '最大浮盈%': +(t.mfe * 100).toFixed(2), 原因: t.reason,
  })));
  return html`
    <div ref=${box}><${Panel} title="买卖点" sub="B 买入，S 卖出；点下面的一笔交易可以跳到对应位置" actions=${html`<${Seg} label="坐标" value=${log} onChange=${setLog} items=${[{ id: 'lin', label: '普通' }, { id: 'log', label: '对数' }]} />`}>
      <${KLine} key=${`${inst.symbol}${set.interval}`} apiRef=${api} height=${440} bars=${bars} interval=${set.interval} type=${flat ? 'line' : 'candle'} name=${inst.name} dp=${inst.dp} count=${180} marks=${marks} overlays=${studies.overlays ?? []} panes=${studies.panes ?? []} log=${log === 'log'} />
    <//></div>
    <${Panel} title="逐笔明细" sub=${`${done.length} 笔已平仓${list.length > done.length ? '，1 笔持有中' : ''}`} actions=${html`<${Button} size="sm" icon="download" onClick=${save}>导出 CSV<//>`}>
      <${Table} class="bt-trades" rows=${rows} rowKey=${t => t.no} max=${15} sort=${{ key: 'no', dir: 'desc' }} onRow=${jump} columns=${[
        { key: 'no', label: '序号', sort: true, render: t => html`<span class=${t.no === at ? 'bt-on' : ''}>${t.no} ${SIDE[t.side]}</span>` },
        { key: 'entryT', label: '开仓', sort: true, render: t => html`<span class="bt-nw">${day(t.entryT)}<br /><small class="muted">${price(t.entryPrice)}</small></span>` },
        { key: 'exitT', label: '平仓', sort: true, render: t => html`<span class="bt-nw">${t.open ? '持有中' : day(t.exitT)}<br /><small class="muted">${price(t.exitPrice)}</small></span>` },
        { key: 'bars', label: '持有', align: 'r', sort: true, hideSm: true, render: t => `${t.bars} 根` },
        { key: 'ret', label: '收益率', align: 'r', sort: true, render: t => html`<${Change} plain pct=${t.ret} />` },
        { key: 'pnl', label: '盈亏', align: 'r', sort: true, hideSm: true, render: t => fmt.smoney(t.pnl, inst.currency, 0) },
        { key: 'mae', label: '最大浮亏', align: 'r', sort: true, hideSm: true, render: t => fmt.pct(t.mae, 1) },
        { key: 'mfe', label: '最大浮盈', align: 'r', sort: true, hideSm: true, render: t => fmt.pct(t.mfe, 1) },
        { key: 'reason', label: '原因', hideSm: true },
      ]} />
    <//>
    <div class="grid g2">
      <${Panel} title="单笔收益分布"><${Histogram} values=${done.map(t => t.ret)} split=${0} colors=${['var(--fall)', 'var(--rise)']} fmt=${v => fmt.spct(v, 1)} height=${240} refs=${done.length ? [{ x: done.reduce((s, t) => s + t.ret, 0) / done.length, label: '平均' }] : []} /><//>
      <${Panel} title="持有时间分布"><${Histogram} values=${done.map(t => t.bars)} fmt=${v => `${fmt.num(v, 0)} 根`} height=${240} /><//>
    </div>
    <${Panel} title="途中浮亏与浮盈" sub=${wins.length >= 5 && Number.isFinite(deep) ? `盈利的交易里，九成最大浮亏没有超过 ${fmt.pct(deep, 1)}，可以拿来参考止损放多宽` : ''}
      actions=${html`<${Seg} label="看什么" value=${side} onChange=${setSide} items=${[{ id: 'mae', label: '最大浮亏' }, { id: 'mfe', label: '最大浮盈' }]} />`}>
      <${Scatter} height=${300} labels=${false} xLabel=${side === 'mae' ? '持有途中最大浮亏' : '持有途中最大浮盈'} yLabel="最终收益" xFmt=${v => fmt.pct(v, 1)} yFmt=${p1}
        points=${done.map(t => ({ x: Math.abs(t[side]), y: t.ret, label: `第 ${t.no} 笔`, group: t.pnl > 0 ? '盈利' : '亏损', color: t.pnl > 0 ? 'var(--rise)' : 'var(--fall)' }))} onPoint=${p => jump(rows[+p.label.replace(/\D/g, '') - 1])} />
    <//>
    <${Panel} title="分组统计"><${Table} rows=${groups} rowKey=${g => g.name} columns=${[
      { key: 'name', label: '' }, { key: 'n', label: '笔数', align: 'r' }, { key: 'winRate', label: '胜率', align: 'r', render: g => fmt.pct(g.winRate, 0) }, { key: 'avgRet', label: '平均收益', align: 'r', render: g => fmt.spct(g.avgRet, 2) },
      { key: 'payoff', label: '盈亏比', align: 'r', render: g => fmt.num(g.payoff, 2) }, { key: 'pnl', label: '盈亏合计', align: 'r', render: g => fmt.smoney(g.pnl, inst.currency, 0) }, { key: 'avgBars', label: '平均持有', align: 'r', hideSm: true, render: g => `${fmt.num(g.avgBars, 1)} 根` },
    ]} /><//>
    <${Panel} title="仓位变化"><${LineChart} height=${170} x=${r.times} xType="date" yFmt=${v => fmt.pct(v, 0)} zero series=${[{ name: '仓位', values: r.weights.slice(0, n), color: 'var(--c1)', area: true }]} /><//>`;
}
