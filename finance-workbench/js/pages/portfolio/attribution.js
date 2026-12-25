// 归因：各持仓贡献、行业配置与选股、本币收益与汇率。
import { html, useMemo } from '../../vendor/preact.js';
import { Waterfall } from '../../charts/basic.js';
import { priceAt, useCurve } from '../../core/curve.js';
import { fmt, pctDir, today } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { useCollection } from '../../core/store.js';
import { UNIVERSE } from '../../core/universe.js';
import { twr } from '../../lib/portfolio.js';
import { attribute, basket, contributions, currencySplit, periodStart, windowOf } from '../../lib/portfolio-page.js';
import { Empty, Panel, Seg, Table, useLocal } from '../../ui/kit.js';
import { CCY_NAME, assetClass, nameOf, trackOf } from './parts.js';
import { market } from '../../core/market.js';

const RANGES = [{ id: 'month', label: '本月' }, { id: '3m', label: '近三月' }, { id: 'ytd', label: '今年' }, { id: '1y', label: '近一年' }, { id: 'all', label: '成立以来' }];
// 模拟指数没有公布成分，用同一市场的模拟股票按市值加权来近似
const MEMBERS = {
  IDX300: x => x.market === 'CN', TECH50: x => x.market === 'CN' && ['半导体', '软件与云'].includes(x.sector), SMID500: x => x.market === 'CN' && x.sim.cap < 1000,
  HKIDX: x => x.market === 'HK', USX500: x => x.market === 'US', JPX225: x => x.market === 'JP',
};
const members = index => UNIVERSE.filter(x => x.type === 'stock' && MEMBERS[index](x)).map(x => ({ symbol: x.symbol, sector: x.sector, shares: x.sim.cap / x.sim.px }));
const USD = { USD: () => 1, CNY: d => 1 / priceAt('USDCNY', d), HKD: d => 1 / priceAt('USDHKD', d), JPY: d => 1 / priceAt('USDJPY', d), EUR: d => priceAt('EURUSD', d), GBP: d => priceAt('GBPUSD', d) };
const cross = (a, b, d) => (USD[a] && USD[b] ? USD[a](d) / USD[b](d) : NaN);
const S = (x, dp = 2) => html`<span class=${pctDir(x)}>${fmt.spct(x, dp)}</span>`, pts = x => `${fmt.signed(x * 100, 2)}`;

export function Attribution({ id, base, bench }) {
  const curve = useCurve(id, base), txs = useCollection('transactions'), portfolios = useCollection('portfolios'), [range, setRange] = useLocal('pf.attr', 'ytd');
  const now = today(), index = MEMBERS[bench] ? bench : 'IDX300';
  const d = useMemo(() => {
    const { series } = twr(curve), from = periodStart(range, now), w = windowOf(series, from);
    if (!w || curve.length < 2) return null;
    const own = new Set(portfolios.map(p => p.id)), list = txs.filter(t => (id === 'all' ? own.has(t.portfolioId) : t.portfolioId === id));
    const c = contributions(list, curve, series, { from, priceAt, convert: fx.convert, base }), start = w.points[0].date, end = curve.at(-1).date;
    const baskets = new Map(), of = i => { if (!baskets.has(i)) baskets.set(i, basket(members(i), priceAt, start, end)); return baskets.get(i); };
    const ref = of(index), sectors = attribute(c, s => (MEMBERS[trackOf(s)] ? of(trackOf(s)) : market.get(s)?.type === 'stock' ? market.get(s).sector || '其他' : assetClass(s)), ref).map(r => ({ ...r, pick: r.selection + r.interaction }));
    const big = [...c.rows].filter(r => Math.abs(r.contrib) > 5e-6).sort((a, b) => Math.abs(b.contrib) - Math.abs(a.contrib)), shown = big.slice(0, 9).sort((a, b) => b.contrib - a.contrib), rest = big.slice(9).reduce((a, r) => a + r.contrib, 0);
    return {
      c, ref, sectors, start: w.whole ? series[0].date : from, whole: w.whole, own: priceAt(index, end) / priceAt(index, start) - 1, total: k => sectors.reduce((a, r) => a + r[k], 0),
      falls: [...shown.map(r => ({ label: nameOf(r.symbol), value: r.contrib })), ...(rest ? [{ label: `其余 ${big.length - 9} 只`, value: rest }] : []), ...(Math.abs(c.cash.contrib) > 5e-5 ? [{ label: '利息与费用', value: c.cash.contrib }] : []), { label: '合计', value: c.total, total: true }],
      money: currencySplit(c.rows, base, ccy => cross(ccy, base, end) / cross(ccy, base, start) - 1),
    };
  }, [curve, txs, portfolios, id, base, range, index, now]);
  if (!d) return html`<${Empty} title="还没有可以归因的记录" desc="有持仓并过了一天之后，这里会列出每只标的贡献了多少。" />`;
  const { c, ref } = d, excess = c.total - ref.ret, fxSum = d.money.reduce((a, r) => a + (r.fx || 0), 0);
  return html`<div class="stack pf-sections">
    <div class="row"><${Seg} label="区间" items=${RANGES} value=${range} onChange=${setRange} /><span class="muted small">${d.start} 起${d.whole && range !== 'all' ? '（首笔交易）' : ''}</span></div>
    <${Panel} title="谁贡献了收益" sub=${`这段时间组合收益 ${fmt.spct(c.total)}，盈亏 ${fmt.smoney(c.pnl, base, 0)}。每只标的的贡献逐日累计，加起来等于时间加权收益率。`}>
      <${Waterfall} items=${d.falls} signed height=${300} fmt=${v => fmt.spct(v, 2)} />
      <${Table} rows=${c.rows} rowKey=${r => r.symbol} sort=${{ key: 'contrib', dir: 'desc' }} max=${12} columns=${[
        { key: 'symbol', label: '标的', render: r => html`${nameOf(r.symbol)}${!r.qty && html` <span class="muted small">已清仓</span>`}` }, { key: 'weight', label: '平均占比', align: 'r', sort: true, render: r => fmt.pct(r.weight, 1) },
        { key: 'contrib', label: '贡献', align: 'r', sort: true, render: r => S(r.contrib) }, { key: 'pnl', label: '盈亏', align: 'r', sort: true, render: r => html`<span class=${pctDir(r.pnl)}>${fmt.smoney(r.pnl, base, 0)}</span>` },
      ]} />
    <//>
    <${Panel} title="行业配置还是选股" sub=${`相对基准 ${pts(excess)} 个百分点：行业配置 ${pts(d.total('allocation'))}，行业内选股 ${pts(d.total('pick'))}。`}>
      <${Table} rows=${d.sectors} rowKey=${r => r.sector} max=${12} columns=${[
        { key: 'sector', label: '行业' }, { key: 'wp', label: '组合占比', align: 'r', render: r => fmt.pct(r.wp, 1) }, { key: 'wb', label: '基准占比', align: 'r', render: r => fmt.pct(r.wb, 1) },
        { key: 'rp', label: '组合贡献', align: 'r', render: r => (Math.abs(r.wp * r.rp) > 5e-6 ? S(r.wp * r.rp) : '—') }, { key: 'rb', label: '基准收益', align: 'r', render: r => (r.wb > 5e-4 ? S(r.rb, 1) : '—') },
        { key: 'allocation', label: '配置', align: 'r', render: r => pts(r.allocation) }, { key: 'pick', label: '选股', align: 'r', render: r => pts(r.pick) }, { key: 'total', label: '合计', align: 'r', render: r => html`<b>${pts(r.total)}</b>` },
      ]} foot=${html`<tr><td>合计</td><td class="num">${fmt.pct(d.total('wp'), 0)}</td><td class="num">${fmt.pct(d.total('wb'), 0)}</td><td class="num">${fmt.spct(c.total)}</td><td class="num">${fmt.spct(ref.ret, 1)}</td>${['allocation', 'pick', 'total'].map(k => html`<td class="num" key=${k}>${pts(d.total(k))}</td>`)}</tr>`} />
      <p class="muted small">基准用 ${ref.n} 只同市场模拟股票按市值加权近似，这段时间 ${fmt.spct(ref.ret)}；${nameOf(index)} 本身 ${fmt.spct(d.own)}。${index !== bench ? `${nameOf(bench)} 没有行业数据，改用 ${nameOf(index)}。` : ''}指数 ETF 按成分行业拆开计入。占比取每日平均，选股含交互项。</p>
    <//>
    <${Panel} title="本币涨跌与汇率" sub="市值按固定参考汇率折算，上面的收益只含本币涨跌。汇率一栏用同期模拟汇率估算，另行列出。">
      <${Table} rows=${d.money} rowKey=${r => r.currency} columns=${[
        { key: 'currency', label: '币种', render: r => CCY_NAME[r.currency] ?? r.currency }, { key: 'weight', label: '平均占比', align: 'r', render: r => fmt.pct(r.weight, 1) }, { key: 'contrib', label: '本币涨跌贡献', align: 'r', render: r => S(r.contrib) },
        { key: 'move', label: `对${CCY_NAME[base] ?? base}变动`, align: 'r', render: r => (r.currency === base ? '—' : S(r.move)) }, { key: 'fx', label: '汇率影响（估算）', align: 'r', render: r => (r.currency === base ? '—' : S(r.fx)) },
      ]} foot=${html`<tr><td>合计</td><td></td><td class="num">${fmt.spct(c.total - c.cash.contrib)}</td><td></td><td class="num">${fmt.spct(fxSum)}</td></tr>`} />
    <//>
  </div>`;
}
