// 配置：构成、目标与偏离、集中度、汇率敞口。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { ShareBar, Treemap } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { store } from '../../core/store.js';
import { rebalance } from '../../lib/optimize.js';
import { Button, Empty, Field, NumInput, Panel, Seg, Stats, SymbolPicker, Table, toast, useLocal } from '../../ui/kit.js';
import { CCY_NAME, GROUPS, lookCurrency, nameOf, useSlowHoldings } from './parts.js';
import { openTrade } from './trade-form.js';

const sum = (list, f = x => x) => list.reduce((a, x) => a + f(x), 0);

function Targets({ pf, h }) {
  const { base } = h, stored = pf.targets ?? {};
  const [t, setT] = useState(stored), [gap, setGap] = useLocal('pf.gap', 0.02), [min, setMin] = useLocal('pf.min', 1000);
  useEffect(() => setT(pf.targets ?? {}), [pf.id]);
  const held = new Map(h.positions.map(p => [p.symbol, p])), symbols = [...new Set([...held.keys(), ...Object.keys(t)])];
  const total = sum(Object.values(t).filter(Number.isFinite)), dirty = JSON.stringify(t) !== JSON.stringify(stored);
  const price = s => { const p = held.get(s); return p?.qty ? p.marketValue / p.qty : fx.convert(market.quote(s)?.price ?? NaN, market.get(s)?.currency ?? base, base); };
  const drift = s => (held.get(s)?.weight ?? 0) - t[s];
  const act = symbols.filter(s => Number.isFinite(t[s]) && Math.abs(drift(s)) >= (gap || 0));
  const plan = new Map(total <= 1.0001 ? rebalance({
    positions: act.filter(s => held.has(s)).map(s => ({ symbol: s, qty: held.get(s).qty, price: price(s), marketValue: held.get(s).marketValue, lot: market.get(s)?.lot ?? 1 })),
    targets: act.map(s => ({ symbol: s, weight: t[s], price: price(s), lot: market.get(s)?.lot ?? 1 })), cash: Math.max(0, h.cash), total: h.total, minTrade: min || 0, feeRate: 0.0005,
  }).map(x => [x.symbol, x]) : []);
  const set = (s, v) => setT(x => { const n = { ...x, [s]: v }; if (!Number.isFinite(v)) delete n[s]; return n; });
  const save = () => { store.patch('portfolios', pf.id, { targets: t }); toast('目标配置已保存'); };
  return html`<${Panel} title="目标配置" sub="填上想要的占比，看偏离多少、要买卖多少股。只是算术结果，不构成建议。"
    actions=${html`<${Button} size="sm" onClick=${() => setT(Object.fromEntries(h.positions.map(p => [p.symbol, +p.weight.toFixed(3)])))}>按现状填入<//><${Button} size="sm" onClick=${() => setT(Object.fromEntries(symbols.map(s => [s, Math.floor(1000 / symbols.length) / 1000])))}>平均分配<//><${Button} size="sm" kind="primary" disabled=${!dirty || total > 1.0001} onClick=${save}>保存目标<//>`}>
    <div class="form pf-tform"><${Field} label="偏离超过多少才调整"><${NumInput} value=${gap} onChange=${setGap} pct dp=${1} min=${0} label="偏离超过多少才调整" /><//><${Field} label=${`最小交易额（${base}）`}><${NumInput} value=${min} onChange=${setMin} min=${0} label="最小交易额" /><//><${Field} label="加入其他标的"><${SymbolPicker} value="" onChange=${s => set(s, 0.05)} types=${['stock', 'etf', 'fund', 'bond', 'commodity', 'crypto']} exclude=${symbols} label="加入其他标的" /><//></div>
    <${Table} rows=${symbols} rowKey=${s => s} columns=${[
      { key: 's', label: '标的', render: s => nameOf(s) }, { key: 'w', label: '现在', align: 'r', render: s => fmt.pct(held.get(s)?.weight ?? 0, 1) },
      { key: 't', label: '目标', align: 'r', width: 104, render: s => html`<${NumInput} value=${t[s] ?? NaN} onChange=${v => set(s, v)} pct dp=${1} min=${0} max=${1} label=${`${nameOf(s)} 的目标占比`} />` },
      { key: 'd', label: '偏离', align: 'r', render: s => (Number.isFinite(t[s]) ? `${fmt.signed(drift(s) * 100, 1)} 个点` : html`<span class="muted">未设</span>`) },
      { key: 'p', label: '差额', render: s => { const x = plan.get(s); return x ? html`${x.side === 'buy' ? '买入' : '卖出'} ${fmt.trim(x.qty)}，约 ${fmt.money(x.amount, base, 0)} <button type="button" class="link" onClick=${() => openTrade({ type: x.side, symbol: s, qty: x.qty, portfolioId: pf.id })}>记录</button>` : html`<span class="muted">${Number.isFinite(t[s]) ? '不用动' : ''}</span>`; } },
    ]} />
    <p class=${total > 1.0001 ? 'pf-err' : 'muted small'}>${total > 1.0001 ? `目标合计 ${fmt.pct(total, 1)}，超过了 100%。` : `目标合计 ${fmt.pct(total, 1)}，其余 ${fmt.pct(1 - total, 1)} 是现金和没设目标的持仓。`}</p>
  <//>`;
}

export function Allocation({ id, pf }) {
  const h = useSlowHoldings(id), { base } = h, [key, setKey] = useLocal('pf.alloc', 'class'), g = GROUPS.find(x => x.id === key) ?? GROUPS[0];
  const long = h.positions.filter(p => p.marketValue > 0), M = x => fmt.money(x, base, 0);
  const shares = useMemo(() => {
    const by = new Map(), add = (k, v) => by.set(k, (by.get(k) ?? 0) + v);
    for (const p of h.positions) add(g.of(p), p.marketValue);
    for (const [c, x] of Object.entries(h.cashByCcy)) add(g.id === 'currency' ? CCY_NAME[c] ?? c : '现金', fx.convert(x, c, base));
    return [...by].map(([label, value]) => ({ label, value })).filter(x => x.value > 0.5).sort((a, b) => b.value - a.value);
  }, [h, key]);
  const weights = long.map(p => p.marketValue / sum(long, x => x.marketValue)).sort((a, b) => b - a), hhi = sum(weights, w => w * w), top = [...long].sort((a, b) => b.marketValue - a.marketValue)[0];
  const money = new Map();
  const put = (c, k, v) => { const m = money.get(c) ?? { ccy: c, quoted: 0, look: 0 }; m[k] += v; money.set(c, m); };
  for (const p of h.positions) { put(p.currency, 'quoted', p.marketValue); put(lookCurrency(p), 'look', p.marketValue); }
  for (const [c, x] of Object.entries(h.cashByCcy)) { const v = fx.convert(x, c, base); put(c, 'quoted', v); put(c, 'look', v); }
  const risk = [...money.values()].filter(m => Math.abs(m.quoted) + Math.abs(m.look) > 0.5).sort((a, b) => b.look - a.look);
  if (!long.length) return html`<${Empty} title="没有持仓" desc="有了持仓，这里会显示构成和集中度。" />`;
  return html`<div class="stack pf-sections">
    <${Panel} title="构成" actions=${html`<${Seg} label="分类" items=${GROUPS} value=${g.id} onChange=${setKey} />`}>
      <${ShareBar} items=${shares} fmt=${M} />
      <${Treemap} height=${300} fmt=${M} onClick=${x => go('chart', { symbol: x.id })} items=${long.map(p => ({ id: p.symbol, label: p.name, value: p.marketValue, change: p.dayPct, group: g.id === 'symbol' ? undefined : g.of(p), hint: `占 ${fmt.pct(p.weight, 1)}` }))} />
      <p class="muted small">面积是市值，颜色是今日涨跌。</p>
    <//>
    <${Panel} title="集中度"><${Stats} items=${[
      { label: '最大一笔', value: fmt.pct(weights[0], 1), hint: top.name }, { label: '前五占比', value: fmt.pct(sum(weights.slice(0, 5)), 1), hint: `共 ${long.length} 只` },
      { label: 'HHI 指数', value: fmt.num(hhi * 10000, 0), hint: hhi > 0.25 ? '高度集中' : hhi > 0.15 ? '中度集中' : '较分散' }, { label: '有效持仓数', value: fmt.num(1 / hhi, 1), hint: '相当于平均持有几只' },
    ]} /><p class="muted small">按持仓市值计算，不含现金。</p><//>
    ${pf ? html`<${Targets} pf=${pf} h=${h} />` : html`<${Panel} title="目标配置"><p class="muted">目标按组合分别设置，请先在上方选一个组合。</p><//>`}
    <${Panel} title="汇率敞口" sub="穿透后：用人民币买的美股 ETF、黄金 ETF 算作美元资产。"><${Table} rows=${risk} rowKey=${m => m.ccy} columns=${[
      { key: 'ccy', label: '币种', render: m => CCY_NAME[m.ccy] ?? m.ccy }, { key: 'q', label: '按报价币种', align: 'r', render: m => fmt.pct(m.quoted / h.total, 1) }, { key: 'l', label: '穿透后', align: 'r', render: m => html`<b>${fmt.pct(m.look / h.total, 1)}</b>` },
      { key: 'u', label: `对${CCY_NAME[base] ?? base}升值 10%`, align: 'r', render: m => (m.ccy === base ? '—' : html`<span class="up">${fmt.smoney(m.look * 0.1, base, 0)}</span>`) }, { key: 'x', label: '贬值 10%', align: 'r', hideSm: true, render: m => (m.ccy === base ? '—' : html`<span class="down">${fmt.smoney(-m.look * 0.1, base, 0)}</span>`) },
    ]} /><//>
  </div>`;
}
