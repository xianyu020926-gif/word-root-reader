import { html, useMemo } from '../../vendor/preact.js';
import { Empty, Panel, Stats, Table } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { BarChart, LineChart } from '../../charts/basic.js';
import { stats } from '../../lib/paper.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';

export function Review({ p }) {
  const s = p.state;
  const r = useMemo(() => (s ? stats(s) : null), [s?.trades, s?.curve]);
  const line = useMemo(() => {
    if (!s?.curve.length) return null;
    const { t, c } = market.closes('IDX300'), at = new Map(t.map((x, i) => [new Date(x).toISOString().slice(0, 10), c[i]]));
    const d0 = at.get(s.curve[0][0]);
    return { x: s.curve.map(([d]) => Date.parse(`${d}T00:00:00Z`)), me: s.curve.map(([, v]) => v / s.initial - 1), idx: s.curve.map(([d]) => (d0 && at.get(d) ? at.get(d) / d0 - 1 : null)) };
  }, [s?.curve]);
  if (!s || !p.trades.length) return html`<${Empty} icon="target" title="先交易几笔再来复盘" desc="这里会显示资金曲线、胜率、盈亏比和最大回撤。" />`;
  const ccy = s.currency, money = x => fmt.money(x, ccy, 0);
  const by = Object.values(p.trades.filter(t => Number.isFinite(t.pnl)).reduce((o, t) => { (o[t.symbol] ??= { symbol: t.symbol, pnl: 0, n: 0 }).pnl += t.pnl; o[t.symbol].n++; return o; }, {})).sort((a, b) => b.pnl - a.pnl);
  const data = { 初始资金: s.initial, 现在总资产: Math.round(p.equity), 统计: { ...r, best: undefined, worst: undefined }, 最近成交: p.trades.slice(-60).map(t => ({ 时间: new Date(t.t).toISOString().slice(0, 16), 标的: market.get(t.symbol)?.name, 方向: t.side, 数量: t.qty, 价格: t.price, 盈亏: t.pnl && Math.round(t.pnl), 理由: t.note, 触发: t.reason })), 当前持仓: p.positions.map(x => ({ 标的: x.name, 占比: fmt.pct(Math.abs(x.value) / p.equity, 0), 盈亏: fmt.spct(x.pnlPct, 1) })) };
  return html`<div class="stack">
    <${Stats} items=${[
      { label: '已实现盈亏', value: fmt.smoney(r.realized, ccy, 0), hint: `费用 ${money(r.fees)}` }, { label: '胜率', value: Number.isFinite(r.winRate) ? fmt.pct(r.winRate, 0) : '—', hint: `平仓 ${r.count} 次` },
      { label: '盈亏比', value: Number.isFinite(r.avgWin / r.avgLoss) ? fmt.num(r.avgWin / r.avgLoss, 2) : '—', hint: Number.isFinite(r.avgWin) ? `平均赚 ${money(r.avgWin)}，平均亏 ${Number.isFinite(r.avgLoss) ? money(r.avgLoss) : '—'}` : '' }, { label: '最大回撤', value: fmt.pct(r.mdd, 1) },
      { label: '每笔期望', value: Number.isFinite(r.expectancy) ? fmt.smoney(r.expectancy, ccy, 0) : '—' }, { label: '平均持有', value: Number.isFinite(r.avgHold) ? `${fmt.num(r.avgHold / 864e5, 1)} 天` : '—', hint: r.streak > 1 ? `最多连亏 ${r.streak} 次` : '' },
    ]} />
    <${Panel} title="资金曲线" sub="和沪深 300 模拟指数比较" actions=${html`<${AskAI} title="AI 点评我的交易" prompt="这是我的模拟交易记录。请指出三个最影响结果的习惯（用具体的成交举例），再给两条下周就能做到的改进。不要推荐具体标的。" data=${data} />`}>
      ${line && line.x.length > 1 ? html`<${LineChart} height=${260} x=${line.x} xType="date" yFmt=${x => fmt.pct(x, 1)} zero series=${[{ name: '我的账户', values: line.me }, { name: '沪深 300 模拟', values: line.idx, color: 'var(--c-rest)', dash: true }]} />` : html`<p class="muted">明天开始会有曲线。</p>`}
    <//>
    ${by.length > 0 && html`<${Panel} title="各标的已实现盈亏"><${BarChart} horizontal signed height=${Math.max(120, by.length * 34 + 30)} fmt=${x => fmt.cmoney(x, ccy)} items=${by.slice(0, 15).map(x => ({ label: market.get(x.symbol)?.name ?? x.symbol, value: x.pnl, hint: `${x.n} 次平仓` }))} /><//>`}
    ${s.history?.length > 0 && html`<${Panel} title="以前的账户"><${Table} rows=${[...s.history].reverse()} rowKey=${h => h.from} columns=${[{ key: 'from', label: '时间', render: h => `${fmt.date(new Date(h.from))} 至 ${fmt.date(new Date(h.to))}` }, { key: 'initial', label: '初始', align: 'r', render: h => fmt.cmoney(h.initial, h.currency) }, { key: 'r', label: '收益', align: 'r', render: h => html`<span class=${h.final >= h.initial ? 'up' : 'down'}>${fmt.spct(h.final / h.initial - 1, 1)}</span>` }, { key: 'trades', label: '成交', align: 'r' }]} /><//>`}
  </div>`;
}
