import { html, useMemo, useState } from '../../vendor/preact.js';
import { Disclosure, Field, KV, Note, NumInput, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { duration, priceBond, ytm as solve } from '../../lib/bonds.js';
import { fmt } from '../../core/format.js';
import { BondForm, toArgs, useBond, yearsOf } from './shared.js';

export function Pricing() {
  const [b, set] = useBond();
  const [by, setBy] = useLocal('bonds.by', 'ytm');
  const [price, setPrice] = useState(NaN);
  const args = toArgs(b);
  const key = JSON.stringify([args, b.ytm, by, price]);
  const r = useMemo(() => {
    const y = by === 'price' && price > 0 ? solve({ ...args, price }) : b.ytm;
    const p = priceBond({ ...args, ytm: y });
    const d = duration({ ...args, ytm: y });
    const x = Array.from({ length: 61 }, (_, i) => Math.max(-0.02, y - 0.03) + i * 0.001);
    const curve = x.map(v => priceBond({ ...args, ytm: v }).dirty);
    return { y, p, d, x, curve, line: x.map(v => p.dirty * (1 - d.modified * (v - y))) };
  }, [key]);
  const { p, d, y } = r;
  const ok = Number.isFinite(p.dirty);
  const money = x => fmt.num(x, 3);
  const flows = p.flows ?? [];
  return html`
    <${BondForm} b=${b} set=${set}>
      <${Field} label="已知"><${Seg} value=${by} onChange=${v => { setBy(v); if (v === 'price') setPrice(+p.clean.toFixed(3)); }} items=${[{ id: 'ytm', label: '收益率' }, { id: 'price', label: '净价' }]} /><//>
      ${by === 'ytm' ? html`<${Field} label="到期收益率"><${NumInput} pct value=${b.ytm} min=${-0.05} max=${2} step=${0.0001} onChange=${v => Number.isFinite(v) && set({ ...b, ytm: v })} /><//>` : html`<${Field} label="净价"><${NumInput} value=${price} min=${0.01} step=${0.1} onChange=${setPrice} /><//>`}
    <//>
    ${!ok ? html`<${Note} tone="warn">这组参数算不出价格，请检查到期日是否晚于结算日、价格是否合理。<//>` : html`
    <${Stats} items=${[
      { label: '净价', value: money(p.clean), hint: `全价 ${money(p.dirty)}，应计利息 ${money(p.accrued)}` },
      { label: '到期收益率', value: fmt.pct(y, 3), hint: `当期收益率 ${fmt.pct(args.coupon * args.face / p.clean, 2)}` },
      { label: '修正久期', value: fmt.num(d.modified, 2), hint: `利率升 1 个百分点，价格约跌 ${fmt.pct(d.modified * 0.01 - 0.5 * d.convexity * 0.0001, 2)}` },
      { label: '基点价值', value: fmt.num(d.dv01, 4), hint: '利率变 1 个基点，全价变动' },
    ]} />
    <div class="grid g21">
      <${Panel} title="价格与收益率" sub="实线是真实价格，虚线是只用久期估算，差距来自凸性">
        <${LineChart} height=${280} x=${r.x} xType="num" xFmt=${v => fmt.pct(v, 2)} yFmt=${v => fmt.num(v, 2)} refs=${[{ x: y, label: '现在' }]} series=${[{ name: '全价', values: r.curve }, { name: '久期估算', values: r.line, dash: true, color: 'var(--c2)' }]} />
      <//>
      <${Panel} title="风险指标"><${KV} cols=${1} items=${[['麦考利久期', `${fmt.num(d.macaulay, 3)} 年`], ['修正久期', fmt.num(d.modified, 3)], ['凸性', fmt.num(d.convexity, 2)], ['剩余期限', `${fmt.num(yearsOf(b), 2)} 年`], ['持有到期总现金', money(flows.reduce((s, f) => s + f.amount, 0))], ['折价或溢价', fmt.spct(p.clean / args.face - 1, 2)]]} /><//>
    </div>
    <${Panel} title="现金流" sub=${`共 ${flows.length} 笔`}>
      <${Table} rows=${flows} rowKey=${f => f.n} max=${12} columns=${[
        { key: 'n', label: '期数', render: f => f.n }, { key: 'date', label: b.mode === 'date' ? '日期' : '距今', render: f => (f.date ? fmt.date(f.date) : `${fmt.num(f.t, 2)} 年`) },
        { key: 'coupon', label: '利息', align: 'r', render: f => money(f.coupon) }, { key: 'principal', label: '本金', align: 'r', render: f => money(f.principal) },
        { key: 'df', label: '折现因子', align: 'r', hideSm: true, render: f => fmt.num(f.df, 5) }, { key: 'pv', label: '现值', align: 'r', render: f => money(f.pv) },
      ]} />
    <//>
    <${Disclosure} title="计算口径"><p class="small muted">收益率按付息频率复利；用到期日时按所选规则计算应计利息，付息日从到期日往回推。零息债按年复利。</p><//>`}`;
}
