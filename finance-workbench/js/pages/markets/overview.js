import { html, useMemo } from '../../vendor/preact.js';
import { Button, Change, Disclosure, Panel, Seg, Select, Stats, useLocal } from '../../ui/kit.js';
import { Histogram, LineChart, ShareBar, Sparkline, Treemap } from '../../charts/basic.js';
import { AskAI } from '../../ui/ai.js';
import { PERIODS, TEMP_WORD, breadth, distribution, temperature } from '../../lib/markets.js';
import { market, useQuote, useTick } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { go } from '../../core/router.js';
import { ALL, REGIONS, useBoard } from './data.js';

const INDEX = ['IDX300', 'TECH50', 'SMID500', 'HKIDX', 'USX500', 'JPX225'];
const SPANS = [{ id: 'day', label: '日内' }, { id: '30', label: '30 日' }, { id: '90', label: '90 日' }, { id: '365', label: '1 年' }];
const SIZES = [{ value: 'cap', label: '面积按市值' }, { value: 'amount', label: '面积按今日成交额' }, { value: 'even', label: '面积相等' }];
const RANGE = { day: 0.02, d5: 0.06, d20: 0.12, d60: 0.2, ytd: 0.4 }; // 色阶固定，刷新时颜色才可比
const FULL_DAY = 86400000, BEIJING = 8 * 3600000;

export function useFilter() {
  const [region, setRegion] = useLocal('markets.region', 'A 股');
  const [period, setPeriod] = useLocal('markets.period', 'day');
  const bar = html`<div class="mk-bar"><${Seg} label="市场" value=${region} onChange=${setRegion} items=${REGIONS} /><${Seg} label="区间" value=${period} onChange=${setPeriod} items=${PERIODS} /></div>`;
  return { region, period, name: PERIODS.find(p => p.id === period).label, bar };
}

export function Overview() {
  const f = useFilter();
  const rows = useBoard(f.region);
  const [size, setSize] = useLocal('markets.size', 'cap');
  const items = rows.map(r => ({ id: r.symbol, label: r.name, group: r.sector, value: size === 'even' ? 1 : r[size], change: r.chg[f.period], hint: `现价 ${fmt.price(r.symbol, r.price)}` }));
  const amount = v => `${fmt.num(v, v < 100 ? 1 : 0)} 亿元`;
  const brief = () => ({
    说明: '模拟行情，公司虚构', 市场: f.region, 区间: f.name, 指数: INDEX.map(s => ({ 名称: market.get(s).name, 今日: market.quote(s).pct })),
    宽度: (({ highs, lows, ...b }) => ({ ...b, 新高: highs.map(r => r.name), 新低: lows.map(r => r.name) }))(breadth(rows)),
    涨跌: [...rows].sort((a, b) => b.chg[f.period] - a.chg[f.period]).map(r => ({ 名称: r.name, 行业: r.sector, 涨跌: r.chg[f.period] })),
  });
  return html`
    <${Indices} />
    ${f.bar}
    <${Panel} title="热力图" sub=${`${f.region === ALL ? '全部市场' : f.region} ${rows.length} 只，颜色是${f.name}涨跌幅，点开看 K 线`} actions=${html`<${AskAI} title="AI 解读盘面" prompt="概括这个模拟市场的盘面：强弱板块、宽度是否支持指数、值得留意的个股，三到五条。" data=${brief} /><${Select} label="面积" value=${size} onChange=${setSize} options=${SIZES} />`}>
      <${Treemap} height=${470} items=${items} range=${RANGE[f.period]} fmt=${size === 'even' ? () => '' : amount} onClick=${d => go('chart', { symbol: d.id })} />
    <//>
    <div class="grid g2"><${Breadth} rows=${rows} /><${Temperature} region=${f.region} /></div>
    <${Ranks} rows=${rows} f=${f} />`;
}

/* ---------- 指数 ---------- */
function Indices() {
  const [span, setSpan] = useLocal('markets.span', 'day');
  return html`<${Panel} title="指数" actions=${html`<${Seg} label="走势区间" value=${span} onChange=${setSpan} items=${SPANS} />`}>
    <div class="mk-idx">${INDEX.map(s => html`<${IndexTile} key=${s} symbol=${s} span=${span} />`)}</div>
  <//>`;
}
function IndexTile({ symbol, span }) {
  const tick = useTick(span === 'day' ? 15000 : 60000);
  const q = useQuote(symbol);
  const values = useMemo(() => {
    if (span !== 'day') return market.closes(symbol, +span + 1).c;
    const from = Math.floor((Date.now() + BEIJING) / FULL_DAY) * FULL_DAY - BEIJING;
    const bars = market.bars(symbol, '5m', { count: 288 });
    const today = bars.filter(b => b.t >= from);
    return today.length > 6 ? [market.quote(symbol).prevClose, ...today.map(b => b.c)] : bars.map(b => b.c); // 刚过零点时看前 24 小时
  }, [symbol, span, tick]);
  const move = values[values.length - 1] / values[0] - 1;
  return html`<button type="button" onClick=${() => go('chart', { symbol })}>
    <span>${market.get(symbol).name.replace(' 模拟', '')}</span>
    <strong class="tnum">${fmt.price(symbol, q.price)}</strong>
    <${Change} pct=${q.pct} />
    <${Sparkline} values=${values} width="100%" height=${38} dir=${span === 'day' ? q.pct : move} />
    ${span !== 'day' && html`<small>${SPANS.find(s => s.id === span).label} ${fmt.spct(move)}</small>`}
  </button>`;
}

/* ---------- 宽度 ---------- */
const Names = ({ rows }) => rows.map((r, i) => html`${i > 0 && '、'}<button type="button" class="link" key=${r.symbol} onClick=${() => go('chart', { symbol: r.symbol })}>${r.name}</button>`);
function Breadth({ rows }) {
  const b = breadth(rows);
  return html`<${Panel} title="市场宽度" sub=${`今日涨跌幅中位数 ${fmt.spct(b.median)}`}>
    <${ShareBar} table=${false} fmt=${v => `${v} 只`} items=${[{ label: '上涨', value: b.up, color: 'var(--rise)' }, { label: '平盘', value: b.flat, color: 'var(--ink-3)' }, { label: '下跌', value: b.down, color: 'var(--fall)' }].filter(x => x.value)} />
    <${Histogram} height=${190} bins=${distribution(rows.map(r => r.chg.day))} split=${0} colors=${['var(--fall)', 'var(--rise)']} fmt=${v => fmt.pct(v, 0)} ariaLabel="今日涨跌幅分布" />
    <${Stats} class="mk-four" items=${[
      { label: '站上 20 日均线', value: fmt.pct(b.above20, 0) }, { label: '站上 60 日均线', value: fmt.pct(b.above60, 0) },
      { label: '创 52 周新高', value: `${b.highs.length} 只` }, { label: '创 52 周新低', value: `${b.lows.length} 只` },
    ]} />
    ${b.highs.length + b.lows.length > 0 && html`<p class="small mk-names">${b.highs.length > 0 && html`<span>新高：<${Names} rows=${b.highs} /></span>`}${b.lows.length > 0 && html`<span>新低：<${Names} rows=${b.lows} /></span>`}</p>`}
  <//>`;
}

/* ---------- 温度 ---------- */
const READ = { breadth: v => `均线上方 ${fmt.pct(v, 0)}`, momentum: v => fmt.spct(v, 1), calm: v => fmt.pct(v, 1), high: v => fmt.spct(v, 1) };
function Temperature({ region }) {
  const tick = useTick(60000);
  const { t, x } = useMemo(() => {
    const list = market.list({ type: 'stock', source: 'sim' }).filter(i => region === ALL || REGIONS[['CNY', 'HKD', 'USD', 'JPY'].indexOf(i.currency)] === region).map(i => market.closes(i.symbol, 520));
    const temp = temperature(list.map(s => s.c));
    return { t: temp, x: temp ? list[0].t.slice(-temp.history.length) : [] };
  }, [region, tick]);
  if (!t) return null;
  return html`<${Panel} title="市场温度" sub="0 最冷，100 最热，四项平均">
    <div class="mk-temp"><p><strong class="tnum">${fmt.num(t.score, 0)}</strong><span>${TEMP_WORD(t.score)}</span></p>
      <div class="mk-scale" aria-hidden="true"><i style=${`left:${t.score}%`}></i><b></b><b></b><b></b><b></b><b></b></div></div>
    <ul class="mk-parts">${t.parts.map(p => html`<li key=${p.key}><span>${p.name}</span><span class="tnum">${READ[p.key](p.value)}</span><i><b style=${`width:${p.score}%`}></b></i><span class="num">${fmt.num(p.score, 0)}</span></li>`)}</ul>
    <${LineChart} height=${150} x=${x} xType="date" series=${[{ name: '市场温度', values: t.history }]} yFmt=${v => fmt.num(v, 0)} refs=${[{ y: 50, label: '中性' }]} />
    <${Disclosure} title="怎么算的"><p class="small muted">四项各 0 到 100 分，取平均。上涨广度：站上 20 日和 60 日均线的股票占比的平均。20 日动量：等权指数 20 日涨幅在一年里的百分位。20 日波动率：越低分越高，按一年百分位取反。离一年高点：各股距一年最高收盘的跌幅取中位数，0 为 100 分，跌 30% 为 0 分。</p><//>
  <//>`;
}

/* ---------- 排行 ---------- */
function Ranks({ rows, f }) {
  const by = (get, s = -1) => [...rows].filter(r => Number.isFinite(get(r))).sort((a, b) => (get(a) - get(b)) * s).slice(0, 8);
  const chg = r => r.chg[f.period];
  const lists = [
    ['涨幅榜', f.name, by(chg), r => html`<${Change} plain pct=${chg(r)} />`], ['跌幅榜', f.name, by(chg, 1), r => html`<${Change} plain pct=${chg(r)} />`],
    ['成交额榜', '今日，亿元', by(r => r.amount), r => fmt.num(r.amount, 1)], ['波动率榜', '20 日年化', by(r => r.vol20), r => fmt.pct(r.vol20, 1)],
  ];
  return html`<${Panel} title="排行" actions=${html`<${Button} kind="ghost" size="sm" onClick=${() => go('screener')}>选股器<//>`}><div class="grid g4 mk-ranks">${lists.map(([name, sub, list, show]) => html`<div key=${name}>
    <h3>${name}<small>${sub}</small></h3>
    <ol>${list.map(r => html`<li key=${r.symbol}><button type="button" onClick=${() => go('chart', { symbol: r.symbol })}>${r.name}</button><span class="num">${show(r)}</span></li>`)}</ol>
  </div>`)}</div><//>`;
}
