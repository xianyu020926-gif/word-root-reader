// 假设调仓：拖动权重，看风险怎么变，不产生任何交易。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Panel, Slider, SymbolPicker, Table, toast, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { measure } from '../../lib/risk-page.js';
import { contributions } from './structure.js';

export function WhatIf({ b, m }) {
  const [w, setW] = useState({});
  const [extra, setExtra] = useState([]);
  const [, setPick] = useLocal('opt.pick', null), [, setOpt] = useLocal('opt', {});
  useEffect(() => { setW({}); setExtra([]); }, [b.rets]);
  const now = Object.fromEntries(b.positions.map((p, i) => [p.symbol, b.w[i]]));
  const rows = [...b.positions, ...extra], at = s => w[s] ?? now[s] ?? 0;
  const after = useMemo(() => measure(rows.map(p => at(p.symbol)), { rets: [...b.rets, ...extra.map(x => x.rets)], bench: b.benchRets, ppy: b.ppy }), [b, w, extra]);
  const cash = x => 1 - x.reduce((a, v) => a + v, 0), cashNow = cash(b.w), cashNew = cash(rows.map(p => at(p.symbol)));
  const changed = rows.some(p => Math.abs(at(p.symbol) - (now[p.symbol] ?? 0)) > 1e-6);
  const put = (s, v) => setW(x => ({ ...x, [s]: v }));
  const add = s => {
    const rets = b.series(s);
    if (!rets.every(Number.isFinite)) { toast(`${market.get(s)?.name ?? s} 在这段样本里的行情不完整，换短一点的样本再试`, { tone: 'warn' }); return; }
    setExtra([...extra, { symbol: s, name: market.get(s).name, rets }]);
    put(s, 0.05);
  };
  const halve = () => {
    const worst = contributions(b).reduce((x, y) => (y.pct > x.pct ? y : x));
    put(worst.symbol, at(worst.symbol) / 2);
  };
  const level = () => { const n = rows.length, all = 1 - Math.max(0, cashNow); setW(Object.fromEntries(rows.map(p => [p.symbol, all / n]))); };
  const send = () => {
    const all = rows.reduce((a, p) => a + Math.max(0, at(p.symbol)), 0) || 1;
    setPick({ id: 'custom', name: '假设调仓', w: Object.fromEntries(rows.map(p => [p.symbol, Math.max(0, at(p.symbol)) / all])) });
    setOpt(o => ({ ...o, cash: Math.max(0, +cashNew.toFixed(4)) }));
    go('optimizer', { tab: 'trade' });
  };
  const money = x => fmt.money(x * b.total, b.base, 0), diff = (f, x) => (Math.abs(x) < 5e-5 ? '不变' : f(x));
  const list = [
    ['年化波动率', m.vol, after.vol, v => fmt.pct(v, 2), v => fmt.spct(v, 2)], ['单日 VaR 95%', m.var95, after.var95, money, v => fmt.smoney(v * b.total, b.base, 0)],
    ['单日 CVaR 95%', m.cvar95, after.cvar95, money, v => fmt.smoney(v * b.total, b.base, 0)], ['最大回撤', m.maxDD, after.maxDD, v => fmt.pct(v, 1), v => fmt.spct(v, 1)],
    ['Beta', m.beta, after.beta, v => fmt.num(v), v => fmt.signed(v)], ['分散化比率', m.div, after.div, v => fmt.num(v), v => fmt.signed(v)],
    ['样本期年化收益', m.ret, after.ret, v => fmt.spct(v, 1), v => fmt.spct(v, 1)], ['现金', cashNow, cashNew, v => fmt.pct(v, 1), v => fmt.spct(v, 1)],
  ];
  const span = Math.max(0.5, Math.ceil(Math.max(...rows.map(p => now[p.symbol] ?? 0)) * 15) / 10);
  return html`<div class="grid g2">
    <${Panel} title="调整权重" sub="只是试算，不会下单" actions=${html`<${Button} size="sm" onClick=${level}>等权<//><${Button} size="sm" onClick=${halve}>最大风险减半<//><${Button} size="sm" disabled=${!changed && !extra.length} onClick=${() => { setW({}); setExtra([]); }}>恢复<//>`}>
      <div class="rk-slides">
        ${rows.map(p => html`<div key=${p.symbol} class="rk-slide">
          <span class="rk-slide-n">${p.name}<small>${p.symbol in now ? `现在 ${fmt.pct(now[p.symbol], 1)}` : html`新加入 <button type="button" class="link" onClick=${() => { setExtra(extra.filter(x => x !== p)); setW(({ [p.symbol]: _, ...x }) => x); }}>移除</button>`}</small></span>
          <${Slider} label=${`${p.name} 权重`} value=${at(p.symbol)} min=${Math.min(0, now[p.symbol] ?? 0)} max=${span} step=${0.005} fmt=${v => fmt.pct(v, 1)} onChange=${v => put(p.symbol, v)} />
        </div>`)}
      </div>
      <${SymbolPicker} label="加入一个标的" placeholder="加入一个标的试试" value=${null} types=${b.hist ? ['history'] : ['stock', 'etf', 'commodity', 'crypto', 'custom']} history=${b.hist} exclude=${rows.map(p => p.symbol)} onChange=${add} />
      ${cashNew < -1e-6 && html`<p class="rk-warn small">权重合计超过 100%，相当于借入 ${fmt.pct(-cashNew, 1)}。</p>`}
    <//>
    <${Panel} title="前后对比" sub=${changed ? '' : '拖动左侧滑块开始'} actions=${html`<${Button} size="sm" icon="swap" disabled=${!changed} onClick=${send}>生成调仓单<//>`}>
      <${Table} rows=${list} rowKey=${r => r[0]} columns=${[
        { key: 'k', label: '', render: r => r[0] }, { key: 'a', label: '现在', align: 'r', render: r => r[3](r[1]) }, { key: 'b', label: '调整后', align: 'r', render: r => html`<strong>${r[3](r[2])}</strong>` },
        { key: 'd', label: '变化', align: 'r', render: r => html`<span class="muted">${diff(r[4], r[2] - r[1])}</span>` },
      ]} />
      <${LineChart} height=${230} x=${b.t} xType="date" yFmt=${v => fmt.spct(v, 0)} series=${[{ name: '调整后', values: after.nav.map(v => v - 1) }, { name: '现在', values: m.nav.map(v => v - 1), color: 'var(--ink-3)', dash: true }]} />
      <${Disclosure} title="口径"><p class="small muted">两条线都假设样本期一直保持各自的权重。样本期收益只说明过去，不代表以后。</p><//>
    <//>
  </div>`;
}
