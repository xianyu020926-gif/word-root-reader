// 因子暴露与流动性。
import { html, useMemo } from '../../vendor/preact.js';
import { Disclosure, Field, Panel, Seg, Slider, Stats, Table, useLocal } from '../../ui/kit.js';
import { BarChart, ShareBar } from '../../charts/basic.js';
import { market, useHistory } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { estimateFees } from '../../core/fees.js';
import { fmt } from '../../core/format.js';
import { linreg, std } from '../../lib/stats.js';
import { daysToSell, ols, soldWithin } from '../../lib/risk-page.js';
import { homeIndex, isHist } from './basket.js';

const minus = (a, b) => a.map((x, i) => x - b[i]);
/** 收益率指标的日变动，单位 10bp */
const yieldMoves = level => level.slice(1).map((x, i) => (x - level[i]) * 10);

/** 按篮子里有什么资产挑因子。per 说明系数对应的变动 */
function factorsOf(b) {
  const ret = s => b.series(s, true), one = '每涨 1%';
  if (b.positions.every(p => isHist(p.symbol))) {
    const spx = ret('H.SPX.C'), style = (s, name) => ({ name, per: one, x: minus(ret(s), spx) });
    return [{ name: '标普 500', per: one, x: spx }, style('H.SIZE', '小市值相对大盘'), style('H.VLUE', '价值相对大盘'), style('H.MTUM', '动量相对大盘'), style('H.QUAL', '质量相对大盘'), style('H.USMV', '低波动相对大盘')];
  }
  const share = {};
  b.positions.forEach((p, i) => { share[p.currency] = (share[p.currency] ?? 0) + Math.abs(b.w[i]); });
  const ccys = Object.keys(share).filter(c => share[c] > 0.03).sort((x, y) => share[y] - share[x]), main = ccys[0] ?? 'CNY';
  const markets = [...new Set(ccys.map(homeIndex))].map(s => ({ name: market.get(s).name, per: one, x: ret(s) }));
  const cn = ret('IDX300'), rate = main === 'CNY' ? 'CN10Y' : main === 'JPY' ? 'JP10Y' : 'US10Y';
  return [
    ...markets,
    ...(share.CNY > 0.03 ? [{ name: '中小盘相对大盘', per: one, x: minus(ret('SMID500'), cn) }, { name: '科技相对大盘', per: one, x: minus(ret('TECH50'), cn) }] : []),
    { name: market.get(rate).name, per: '每升 10bp', x: yieldMoves(b.levels(rate)) },
    { name: '黄金', per: one, x: ret('XAU') }, { name: '原油', per: one, x: ret('WTIC') },
    ...(b.s.fx ? ccys.filter(c => c !== b.base).map(c => ({ name: `${fx.list.find(x => x.code === c)?.name ?? c}汇率`, per: '每升值 1%', x: b.fxRets(c) })) : []),
  ];
}

export function Factors({ b, m }) {
  const hist = b.positions.every(p => isHist(p.symbol));
  const d = useMemo(() => {
    const list = factorsOf(b), fit = ols(m.r, list.map(f => f.x));
    if (!fit) return null;
    const rows = list.map((f, i) => ({ ...f, b: fit.b[i], t: fit.t[i], share: fit.share[i] }));
    const own = b.positions.map((p, i) => {
      const idx = isHist(p.symbol) ? b.bench : homeIndex(p.currency), y = b.rets[i], x = b.series(idx, true), l = linreg(x, y);
      const e = y.map((v, k) => v - l.a - l.b * x[k]);
      return { symbol: p.symbol, name: p.name, idx: market.get(idx)?.name, beta: l.b, r2: l.r2, idio: std(e) * Math.sqrt(b.ppy), vol: std(y) * Math.sqrt(b.ppy) };
    });
    return { fit, rows, own };
  }, [b, m]);
  if (!d) return html`<p class="muted">样本期内因子数据不足，换更长或更近的样本。</p>`;
  const { fit, rows, own } = d, sig = rows.filter(r => Math.abs(r.t) >= 2), lead = [...rows].sort((x, y) => y.share - x.share)[0];
  return html`
    <${Panel} title="组合跟着什么动" sub=${`${fit.n} 天日收益的多元回归`}>
      <p class="rk-say">这些因子解释了组合 <b>${fmt.pct(fit.r2, 0)}</b> 的日波动，其余 ${fmt.pct(1 - fit.r2, 0)} 来自个别资产自身。影响最大的是${lead.name}，${lead.per}，组合约${lead.b >= 0 ? '涨' : '跌'} <b>${fmt.pct(Math.abs(lead.b) * (lead.per === '每升 10bp' ? 1 : 0.01), 2)}</b>。</p>
      <${ShareBar} table=${false} fmt=${v => fmt.pct(v, 0)} items=${[{ label: '共同因子带来的风险', value: fit.r2, color: 'var(--teal)' }, { label: '个别资产自身的风险', value: 1 - fit.r2, color: 'var(--c-rest)' }]} />
      <${Table} rows=${rows} rowKey=${r => r.name} columns=${[
        { key: 'name', label: '因子', render: r => html`<strong>${r.name}</strong><small class="rk-how">${r.per}</small>` },
        { key: 'b', label: '组合变动', align: 'r', sort: true, render: r => fmt.spct(r.b * (r.per === '每升 10bp' ? 1 : 0.01), 3) },
        { key: 't', label: 't 值', align: 'r', sort: r => Math.abs(r.t), render: r => html`<span class=${Math.abs(r.t) >= 2 ? '' : 'muted'}>${fmt.num(r.t, 1)}</span>` },
        { key: 'share', label: '解释的波动', align: 'r', sort: true, render: r => fmt.pct(r.share, 1) },
      ]} />
      <p class="small muted">${sig.length ? `t 值绝对值超过 2 的有 ${sig.map(r => r.name).join('、')}，其余和 0 分不清。` : '没有哪个因子的影响能和 0 明显区分开。'}</p>
      <${Disclosure} title="口径"><p class="small muted">${hist ? '风格因子用真实的因子 ETF 减去标普 500，2014 年起才有数据。' : '因子取自模拟市场的指数、国债收益率、黄金、原油和汇率。'}“相对大盘”是该指数收益减去大盘收益。负的“解释的波动”表示这个因子抵消了一部分其他波动。</p><//>
    <//>
    <${Panel} title="每个资产对大盘的 Beta">
      <${Table} rows=${own} rowKey=${r => r.symbol} sort=${{ key: 'beta', dir: 'desc' }} columns=${[
        { key: 'name', label: '资产', sort: true }, { key: 'idx', label: '对应大盘', hideSm: true }, { key: 'beta', label: 'Beta', align: 'r', sort: true, render: r => fmt.num(r.beta) },
        { key: 'r2', label: 'R²', align: 'r', sort: true, render: r => fmt.pct(r.r2, 0) }, { key: 'vol', label: '年化波动', align: 'r', sort: true, render: r => fmt.pct(r.vol, 1) }, { key: 'idio', label: '自身波动', align: 'r', sort: true, render: r => fmt.pct(r.idio, 1) },
      ]} />
    <//>`;
}

export function Liquidity({ b }) {
  const [share, setShare] = useLocal('risk.liq', 0.1);
  const [times, setTimes] = useLocal('risk.scale', 1);
  const base = useMemo(() => b.positions.map(p => {
    const inst = market.get(p.symbol), bars = market.bars(p.symbol, '1d', { count: 31 }).slice(0, inst?.source === 'sim' ? -1 : undefined).slice(-30);
    const adv = bars.reduce((a, x) => a + x.v, 0) / (bars.length || 1), fee = estimateFees(inst, 'sell', p.qty, p.price);
    return { ...p, value: p.marketValue, adv: adv || NaN, fee: (fee.fee + fee.tax) * fx.rate(p.currency, b.base) };
  }), [b]);
  const rows = base.map(r => ({ ...r, qty: r.qty * times, days: daysToSell({ ...r, qty: r.qty * times }, share) }));
  const known = rows.filter(r => Number.isFinite(r.days)), slow = known.reduce((a, r) => (r.days > (a?.days ?? -1) ? r : a), null), cost = rows.reduce((a, r) => a + r.fee, 0);
  const day = d => (!Number.isFinite(d) ? '—' : d < 0.01 ? '不到 0.01 天' : d < 1 ? `${fmt.num(d, 2)} 天` : `${fmt.num(d, 1)} 天`);
  const marks = [1, 5, 20, 60];
  return html`<${Panel} title="卖光要多久" sub=${b.hist ? '按样本末尾 30 天的真实成交量' : '按最近 30 天的模拟成交量'}>
    <div class="form rk-two">
      <${Field} label="每天最多成交日均量的"><${Slider} value=${share} min=${0.01} max=${0.3} step=${0.01} fmt=${v => fmt.pct(v, 0)} onChange=${setShare} /><//>
      <${Field} label="如果仓位放大"><${Seg} value=${times} onChange=${setTimes} items=${[1, 10, 100, 1000].map(id => ({ id, label: id === 1 ? '现在' : `${fmt.int(id)} 倍` }))} /><//>
    </div>
    ${slow && html`<p class="rk-say">${slow.days < 1 ? '按这个速度，全部持仓一天内就能卖完。' : html`最慢的是${slow.name}，需要 <b>${day(slow.days)}</b>。`}一次性全部卖出，佣金和税约 <b>${fmt.money(cost, b.base, 0)}</b>（按现在的仓位）。</p>`}
    ${known.length > 0 && html`<${BarChart} horizontal max=${1} table=${false} fmt=${v => fmt.pct(v, 0)} items=${marks.map(d => ({ label: `${d} 天内能变现`, value: soldWithin(rows, d) }))} />`}
    <${Table} rows=${rows} rowKey=${r => r.symbol} sort=${{ key: 'days', dir: 'desc' }} columns=${[
      { key: 'name', label: '资产', sort: true }, { key: 'qty', label: '持有数量', align: 'r', hideSm: true, render: r => fmt.compact(r.qty) }, { key: 'adv', label: '日均成交量', align: 'r', sort: true, render: r => fmt.compact(r.adv, 1) },
      { key: 'part', label: '占日均量', align: 'r', sort: r => r.qty / r.adv, render: r => (r.qty / r.adv < 0.0001 ? '< 0.01%' : fmt.pct(r.qty / r.adv, 2)) },
      { key: 'days', label: '变现时间', align: 'r', sort: true, render: r => day(r.days) }, { key: 'fee', label: '卖出费用', align: 'r', sort: true, hideSm: true, render: r => fmt.money(r.fee, b.base, 0) },
    ]} />
  <//>`;
}
