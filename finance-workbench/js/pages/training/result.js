// 一局结束后的复盘：揭晓标的、和买入持有以及随机交易者比、找出最突出的问题。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Empty, Panel, Stats, Table } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { KLine } from '../../charts/kline.js';
import { Histogram, LineChart } from '../../charts/basic.js';
import { review, score } from '../../lib/training.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { WHY, loadRound } from './shared.js';

const day = t => new Date(t).toISOString().slice(0, 10), dir = v => (v > 0 ? 'up' : v < 0 ? 'down' : '');
export function grade(rec) {
  const data = loadRound(rec);
  if (!data) return null;
  const s = score({ bars: data.ops, actions: rec.actions, capital: rec.capital, fee: rec.fee, seed: rec.seed });
  return { data, s, rv: review(s, { bars: data.bars, k0: data.k0, capital: rec.capital }) };
}

export function Result({ rec, onAgain, onSame, onBack }) {
  const g = useMemo(() => grade(rec), [rec]), inst = market.get(rec.symbol), name = (inst?.name ?? rec.name ?? rec.symbol).replace('（日 K）', '');
  if (!g) return html`<${Empty} icon="target" title="这一局的行情已经不在了" desc="可能是导入的 K 线被删除或替换过。成绩仍然保留。" action=${onBack && html`<${Button} onClick=${onBack}>返回成绩<//>`} />`;
  const { data: { real, k0, scale, ops }, s, rv } = g, from = real[k0].t, to = real.at(-1).t, n = s.trades.length, sim = inst?.source === 'sim';
  const marks = s.fills.map(f => ({ t: real[k0 + f.i].t, price: f.price / scale, kind: f.side, text: f.why === 'order' ? (f.side === 'buy' ? '买' : '卖') : WHY[f.why] }));
  const note = () => go('notes', { action: 'new', title: `K 线训练：${name} ${day(from).slice(0, 7)}`, tags: ['训练'], body: `${name}，${day(from)} 至 ${day(to)}，${rec.length} 天\n\n- 我的收益 ${fmt.spct(s.ret, 1)}，买入持有 ${fmt.spct(s.holdRet, 1)}\n- 最大回撤 ${fmt.pct(s.maxDD, 1)}，${n} 笔交易\n\n${rv.text}\n\n下次：${rv.tip}\n\n## 当时在想什么\n` });
  return html`<div class="stack">
    <div class="spread tr-top"><div><p class="small muted">揭晓</p><h2>${name}<small>${day(from)} 至 ${day(to)}${sim ? '，模拟行情' : inst?.source === 'history' ? '，真实历史' : ''}</small></h2></div><div class="row">${onBack && html`<${Button} onClick=${onBack}>返回成绩<//>`}<${Button} icon="undo" onClick=${onSame}>同一段重来<//><${Button} kind="primary" icon="target" onClick=${onAgain}>再来一局<//></div></div>
    <${Stats} items=${[{ label: '你的收益', value: fmt.spct(s.ret, 1), dir: dir(s.ret) }, { label: '买入持有', value: fmt.spct(s.holdRet, 1), hint: s.ret >= s.holdRet ? '你跑赢了' : '你落后了' }, { label: '好过随机进出', value: n ? fmt.pct(s.percentile, 0) : '—', hint: n ? '500 个随机交易者里的比例' : '这一局没有交易' }, { label: '最大回撤', value: fmt.pct(s.maxDD, 1), hint: `买入持有 ${fmt.pct(s.holdDD, 1)}` }, { label: '胜率', value: n ? fmt.pct(s.winRate, 0) : '—', hint: `${n} 笔交易` }, { label: '平均赚亏比', value: Number.isFinite(s.payoff) ? fmt.num(s.payoff, 1) : '—', hint: '平均赚的除以平均亏的' }]} />
    <${Panel} title="复盘" actions=${html`<${Button} size="sm" icon="note" onClick=${note}>写成笔记<//><${AskAI} title="AI 点评这一局" prompt="你是交易教练。根据这一局 K 线训练的数据，指出最值得改的一个习惯：引用具体是哪一笔、哪一天，说明当时可以怎么做。再说一个做得好的地方。不要评价标的好坏，不给买卖建议，200 字以内。" data=${() => ({ 收益: s.ret, 买入持有: s.holdRet, 百分位: s.percentile, 最大回撤: s.maxDD, 交易: s.trades.map(t => ({ 方向: t.side, 进场日: t.from + 1, 出场日: t.to + 1, 收益: +t.ret.toFixed(4), 最大浮盈: +t.best.toFixed(4), 最大浮亏: +t.worst.toFixed(4), 离场: WHY[t.why], 设过止损: t.guarded })), 每日收盘: ops.map(b => +b.c.toFixed(1)) })} />`}><p class="tr-say">${rv.text}</p>${rv.tip && html`<p class="tr-tip"><b>下一局试试</b>${rv.tip}</p>`}<//>
    <${Panel} title="你的买卖点" sub="真实价格和日期"><${KLine} key=${rec.id} height=${420} bars=${real} interval="1d" name=${inst?.name} dp=${inst?.dp} count=${Math.min(real.length, rec.length + 30)} marks=${marks} overlays=${[{ key: 'ma', params: { n1: 20, n2: 60, n3: 0, n4: 0 } }]} /><//>
    <div class="grid g2"><${Panel} title="资产变化" sub="起点为 0"><${LineChart} height=${240} x=${ops.map((_, i) => i + 1)} xType="num" xFmt=${v => `第 ${v} 天`} yFmt=${v => fmt.pct(v, 0)} series=${[{ name: '你', values: s.equity.map(v => v / rec.capital - 1) }, { name: '买入持有', values: s.hold.map(v => v / rec.capital - 1), color: 'var(--c-rest)' }]} refs=${[{ y: 0 }]} /><//>
      <${Panel} title="和随机进出比" sub="同样的次数、方向和仓位，只有时间随机">${n ? html`<${Histogram} height=${240} values=${s.random} bins=${24} fmt=${v => fmt.pct(v, 0)} refs=${[{ x: s.ret, label: '你' }]} /><p class="small muted">一局的结果里运气占大头，多练几局看平均。</p>` : html`<p class="muted">没有交易，无法比较。</p>`}<//></div>
    ${n > 0 && html`<${Panel} title="每一笔"><${Table} rows=${s.trades} rowKey=${t => t.from} columns=${[{ key: 'side', label: '方向', render: t => (t.side === 'long' ? '做多' : '做空') }, { key: 'from', label: '进场', align: 'r', render: t => `第 ${t.from + 1} 天` }, { key: 'days', label: '拿了', align: 'r', sort: true, render: t => `${t.days} 天` }, { key: 'entry', label: '进价', align: 'r', render: t => fmt.num(t.entry, 2) }, { key: 'exit', label: '出价', align: 'r', render: t => fmt.num(t.exit, 2) }, { key: 'ret', label: '收益', align: 'r', sort: true, render: t => html`<span class=${dir(t.ret)}>${fmt.spct(t.ret, 1)}</span>` }, { key: 'best', label: '最多赚过', align: 'r', hideSm: true, render: t => fmt.spct(t.best, 1) }, { key: 'worst', label: '最多亏过', align: 'r', hideSm: true, render: t => fmt.spct(t.worst, 1) }, { key: 'why', label: '离场', align: 'r', render: t => WHY[t.why] }]} /><//>`}
  </div>`;
}
