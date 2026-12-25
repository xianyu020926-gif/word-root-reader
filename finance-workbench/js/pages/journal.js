// 交易日志：记录计划与执行，统计哪种做法有效，按日历和周期复盘。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { dir, fmt } from '../core/format.js';
import { breakdown, contrasts, FEW, summarize } from '../lib/journal.js';
import { AskAI } from '../ui/ai.js';
import { Button, DemoNote, Empty, Page, Stats, Tabs, useLocal } from '../ui/kit.js';
import { Calendar } from './journal/calendar.js';
import { openEntry, openSettings } from './journal/form.js';
import { openImport } from './journal/import.js';
import { List } from './journal/list.js';
import { nameOf, R, useJournal } from './journal/parts.js';
import { Review } from './journal/review.js';
import { Statistics } from './journal/stats.js';

const VIEWS = { list: List, stats: Statistics, calendar: Calendar, review: Review };
const TABS = [{ id: 'list', label: '列表' }, { id: 'stats', label: '统计' }, { id: 'calendar', label: '日历' }, { id: 'review', label: '复盘' }];
const PROMPT = '你是交易教练。根据日志数据写一份复盘，分三段：一、哪些做法带来了收益，哪些在持续亏钱，引用分组数字和笔数；二、纪律问题，例如没有执行止损；三、下个月只改一件事，写成可以检查的规则。样本少于 10 笔的结论要说明不可靠。不要推荐任何标的。';

function brief(closed, base) {
  const { curve, ...s } = summarize(closed), r2 = x => (Number.isFinite(x) ? +x.toFixed(2) : null), group = d => Object.fromEntries(breakdown(closed, d).map(g => [g.key, { 笔数: g.n, 胜率: r2(g.winRate), 平均R: r2(g.avgR), 合计: Math.round(g.total) }]));
  return {
    币种: base, 笔数: s.n, 胜率: r2(s.winRate), 平均R: r2(s.avgR), 盈亏比: r2(s.payoff), 利润因子: r2(s.profitFactor), 最多连亏: s.maxLoss, 合计盈亏: Math.round(s.total), 策略: group('setup'), 情绪: group('emotion'), 纪律: group('kept'), 持有时长: group('hold'),
    差别最大: contrasts(closed).map(c => `${c.label} ${c.key}：${c.n} 笔平均 ${r2(c.r)}R，其余 ${r2(c.restR)}R`), 最近交易: closed.slice(0, 12).map(t => ({ 标的: nameOf(t), 平仓: t.closeDate, 策略: t.setup, 情绪: t.emotion, R: r2(t.r), 复盘: t.note })),
  };
}

export default function Journal({ params = {} }) {
  const { items, base, closed, open } = useJournal(), [tab, setTab] = useLocal('jn.tab', 'list'), s = useMemo(() => summarize(closed), [closed]);
  useEffect(() => {
    if (VIEWS[params.tab]) setTab(params.tab);
    if (params.action === 'import') openImport();
    if (params.action === 'new') openEntry({ symbol: params.symbol ?? '', side: params.side === 'short' ? 'short' : 'long', entry: params.price, qty: params.qty });
  }, [params]);
  const view = tab !== 'list' && !closed.length ? null : VIEWS[tab] ?? List, floating = open.reduce((a, t) => a + (t.value || 0), 0);
  return html`<${Page} title="交易日志" desc="把计划、执行和情绪记下来，看哪种做法真的有效。" actions=${html`
    ${closed.length > 2 && html`<${AskAI} title="交易复盘" prompt=${PROMPT} data=${() => brief(closed, base)} />`}
    <${Button} icon="sliders" onClick=${openSettings}>标签与清单<//><${Button} icon="download" onClick=${openImport}>从平仓记录导入<//><${Button} kind="primary" icon="plus" onClick=${() => openEntry()}>记一笔<//>`}>
    <${DemoNote} names=${['journal']} />
    ${!items.length ? html`<${Empty} title="还没有日志" desc="开仓前写下计划和止损，平仓后补上结果。十几笔之后，统计里就能看出规律。" action=${html`<span class="row"><${Button} kind="primary" onClick=${() => openEntry()}>记第一笔<//><${Button} onClick=${openImport}>从平仓记录导入<//></span>`} />` : html`
      <${Stats} class="jn-stats" items=${[
        { label: '已平仓', value: `${s.n} 笔`, hint: s.n < FEW ? `少于 ${FEW} 笔，参考意义有限` : `盈 ${s.wins}，亏 ${s.losses}` }, { label: '胜率', value: fmt.pct(s.winRate, 0) }, { label: '平均 R', value: R(s.avgR), dir: dir(s.avgR), hint: '盈亏 ÷ 计划亏损上限' },
        { label: '利润因子', value: fmt.num(s.profitFactor, 2), hint: '总盈利 ÷ 总亏损' }, { label: '累计盈亏', value: fmt.smoney(s.total, base, 0), dir: dir(s.total), hint: Number.isFinite(s.totalR) ? R(s.totalR, 1) : '' }, { label: '持有中', value: `${open.length} 笔`, hint: open.length ? `浮动 ${fmt.smoney(floating, base, 0)}` : '' },
      ]} />
      <${Tabs} items=${TABS.map(t => (t.id === 'list' ? { ...t, count: items.length } : t))} value=${tab} onChange=${setTab} />
      <div>${view ? html`<${view} key=${tab} closed=${closed} open=${open} base=${base} />` : html`<${Empty} title="还没有平仓的交易" desc="有了平仓结果，这里才有内容。" />`}</div>`}
  <//>`;
}
