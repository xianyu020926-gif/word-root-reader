// 组合优化：同一组资产用不同方法配权重，比较预期、样本外表现，并生成调仓单。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Button, DemoNote, Disclosure, Empty, Field, NumInput, Page, Panel, Select, Switch, Table, Tabs, openModal, useLocal } from '../ui/kit.js';
import { TYPE_NAME, market } from '../core/market.js';
import { useDoc } from '../core/store.js';
import { fx } from '../core/fx.js';
import { fmt } from '../core/format.js';
import { cov as covOf, covMatrix, mean, variance } from '../lib/stats.js';
import { blackLitterman, evaluate, randomPorts, shrink } from '../lib/optimize.js';
import { riskContribution } from '../lib/risk.js';
import { efficient, runMethod, withinCaps } from '../lib/optimizer-page.js';
import { BasketBar, BasketEmpty, useBasket } from './risk/basket.js';
import { Frontier, Weights } from './optimizer/frontier.js';
import { Oos } from './optimizer/oos.js';
import { Views } from './optimizer/views.js';
import { Trade } from './optimizer/trade.js';

export const METHODS = [
  { id: 'equal', name: '等权', desc: '每个资产一样多，不需要任何估计' },
  { id: 'minVar', name: '最小方差', desc: '波动最低，不看预期收益' },
  { id: 'maxSharpe', name: '最大夏普', desc: '单位波动的收益最高，最依赖预期收益' },
  { id: 'riskParity', name: '风险平价', desc: '每个资产贡献一样多的风险' },
  { id: 'invVol', name: '逆波动', desc: '波动越大配得越少，不看相关性' },
  { id: 'maxDiv', name: '最大分散', desc: '分散化比率最高' },
  { id: 'hrp', name: 'HRP', desc: '先按相关性分组，再逐层分配风险' },
  { id: 'target', name: '目标收益', desc: '达到目标收益时波动最低' },
  { id: 'bl', name: '观点组合', desc: 'Black-Litterman：市场隐含收益加上你的观点' },
];
const TABS = [{ id: 'frontier', label: '有效前沿', view: Frontier }, { id: 'weights', label: '权重对比', view: Weights }, { id: 'oos', label: '样本外检验', view: Oos }, { id: 'views', label: '观点', view: Views }, { id: 'trade', label: '调仓', view: Trade }];
const RF = { CNY: 0.02, USD: 0.04, HKD: 0.035, JPY: 0.005 };
const DEFAULTS = {
  mu: 'hist', cov: 'shrunk', rf: null, erp: 0.05, lo: -0.2, hi: 0.4, short: false, group: 'none', cap: 0.5, caps: {}, manual: {}, limits: {}, ret: null,
  views: [], prior: 'now', delta: 2.5, tau: 0.05, cash: 0, band: 0, minTrade: 1000, noSell: false,
};
const GROUPS = { sector: i => i.sector || TYPE_NAME[i.type] || '其他', currency: i => i.currency, type: i => TYPE_NAME[i.type] ?? '其他' };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function outcome(m, w, ctx) {
  const ok = w.every(Number.isFinite), e = ok ? evaluate(w, ctx) : { ret: NaN, vol: NaN, sharpe: NaN }, top = ok ? w.reduce((k, x, i) => (x > w[k] ? i : k), 0) : -1;
  return {
    ...m, ...e, w: [...w], ok, note: w.note, reason: w.reason, top: ok ? { name: ctx.names[top], w: w[top] } : null, rc: ok ? riskContribution(w, ctx.cov).map(x => x.pct) : w.map(() => NaN),
    div: ok ? w.reduce((a, x, i) => a + Math.abs(x) * Math.sqrt(ctx.cov[i][i]), 0) / e.vol : NaN,
  };
}

/** 估计 → 限制 → 各方法结果。b.rets 只在换资产、换样本或跨天时变，价格跳动不会触发重算 */
function useModel(b, o, pick, rf) {
  const est = useMemo(() => {
    const raw = o.cov === 'sample' ? covMatrix(b.rets) : shrink(b.rets), vb = variance(b.benchRets);
    return { cov: raw.map(r => r.map(v => v * b.ppy)), hist: b.rets.map(r => mean(r) * b.ppy), beta: b.rets.map(r => covOf(r, b.benchRets) / vb) };
  }, [b.rets, b.benchRets, o.cov]);
  const ctx = useMemo(() => {
    const { symbols } = b, n = symbols.length, insts = symbols.map(s => market.get(s));
    const hi = symbols.map(s => o.limits[s]?.hi ?? Math.max(o.hi, 1 / n)), lo = symbols.map((s, i) => Math.min(hi[i], o.limits[s]?.lo ?? (o.short ? o.lo : 0)));
    const tags = GROUPS[o.group] ? insts.map(GROUPS[o.group]) : [];
    return {
      ...est, symbols, names: insts.map(i => i.name), rf, lo, hi,
      mu: symbols.map((s, i) => (o.mu === 'capm' ? rf + est.beta[i] * o.erp : o.mu === 'manual' ? o.manual[s] ?? est.hist[i] : est.hist[i])),
      groups: [...new Set(tags)].map(name => ({ name, ids: tags.flatMap((t, i) => (t === name ? [i] : [])), cap: o.caps[name] ?? o.cap })),
    };
  }, [est, JSON.stringify([rf, o.mu, o.erp, o.lo, o.hi, o.short, o.group, o.cap, o.caps, o.manual, o.limits])]);
  const base = useMemo(() => ({
    runs: METHODS.slice(0, 7).map(m => outcome(m, runMethod(m.id, ctx), ctx)), line: efficient(ctx, 32), cloud: randomPorts(ctx, 900, 11).filter(p => withinCaps(p.w, ctx.groups)),
  }), [ctx]);
  const span = base.line.length ? [base.line[0].ret, base.line[base.line.length - 1].ret] : [0, 0], goal = clamp(o.ret ?? (span[0] + span[1]) / 2, ...span);
  const aim = useMemo(() => outcome(METHODS[7], runMethod('target', { ...ctx, ret: goal }), ctx), [ctx, goal]);
  const held = b.w.reduce((a, x) => a + x, 0) || 1, nowW = b.w.map(x => x / held), nowKey = nowW.map(x => x.toFixed(3)).join();
  const now = useMemo(() => outcome({ id: 'now', name: '现在' }, nowW, ctx), [ctx, nowKey]);
  const bl = useMemo(() => {
    const n = ctx.symbols.length, caps = ctx.symbols.map(s => market.fundamentals(s)?.marketCap * fx.rate(market.get(s).currency, b.base)), all = caps.reduce((a, x) => a + x, 0);
    const wMkt = o.prior === 'equal' ? ctx.symbols.map(() => 1 / n) : o.prior === 'cap' && all > 0 ? caps.map(x => x / all) : now.w;
    const views = o.views.filter(v => v.on && Number.isFinite(v.q) && ctx.symbols.includes(v.a) && (v.type === 'abs' || (ctx.symbols.includes(v.b) && v.a !== v.b)));
    const out = blackLitterman({
      cov: ctx.cov, wMkt, delta: o.delta, tau: o.tau, rf, conf: views.map(v => v.conf),
      P: views.map(v => ctx.symbols.map(s => (s === v.a ? 1 : 0) - (v.type === 'rel' && s === v.b ? 1 : 0))), Q: views.map(v => (v.type === 'rel' ? v.q : v.q - rf)),
    });
    return { ...out, wMkt, used: views, hasCap: all > 0, run: outcome(METHODS[8], out.mu.reason ? out.mu : runMethod('maxSharpe', { ...ctx, mu: out.mu, cov: out.cov }), ctx) };
  }, [ctx, now, JSON.stringify([o.views, o.prior, o.delta, o.tau])]);
  const runs = [...base.runs, aim, bl.run];
  const own = pick.id === 'custom' && ctx.symbols.some(s => pick.w?.[s] > 0) ? ctx.symbols.map(s => pick.w[s] ?? 0) : null, sum = own?.reduce((a, x) => a + x, 0);
  const chosen = own ? outcome({ id: 'custom', name: pick.name ?? '自选权重' }, own.map(x => x / sum), ctx) : runs.find(r => r.id === pick.id) ?? runs[3];
  return { ctx, ...base, runs, span, goal, now, bl, chosen };
}

export default function Optimizer({ params }) {
  const b = useBasket();
  return html`<${Page} title="组合优化">
    ${b.kind === 'portfolio' && html`<${DemoNote} names=${['transactions']} />`}
    <${BasketBar} b=${b} />
    ${!b.ok ? html`<${BasketEmpty} b=${b} />` : b.rets.length < 2 ? html`<${Empty} icon="scatter" title="至少要两个资产" desc="只有一个资产时没有权重可以分配。换一个组合，或自定义一组标的。" />` : html`<${Bench} b=${b} params=${params} />`}
  <//>`;
}

function Bench({ b, params }) {
  const [prefs] = useDoc('prefs');
  const [saved, save] = useLocal('opt', DEFAULTS), [tab, setTab] = useLocal('opt.tab', 'frontier'), [pick, setPick] = useLocal('opt.pick', null);
  const o = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch }));
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); }, [params]);
  const rf = o.rf ?? prefs?.rf ?? RF[b.base] ?? 0.02, m = useModel(b, o, pick ?? { id: 'riskParity' }, rf);
  const [narrow] = useState(() => innerWidth < 900);
  const choose = (id, w, name) => setPick(id === 'custom' ? { id, name, w: Object.fromEntries(m.ctx.symbols.map((s, i) => [s, w[i]])) } : { id });
  const { view: View } = TABS.find(t => t.id === tab) ?? TABS[0], form = html`<${Settings} b=${b} o=${o} set=${set} m=${m} rf=${rf} />`;
  return html`<div class="grid g12">
    ${narrow ? html`<${Disclosure} title="参数与限制">${form}<//>` : html`<${Panel} title="参数与限制">${form}<//>`}
    <div class="stack"><${Tabs} value=${tab} onChange=${setTab} items=${TABS} /><${View} b=${b} o=${o} set=${set} m=${m} choose=${choose} goTab=${setTab} /></div>
  </div>`;
}

function Settings({ b, o, set, m, rf }) {
  const { ctx } = m, num = key => v => Number.isFinite(v) && set({ [key]: v }), n = ctx.symbols.length;
  const edited = Object.keys(o.limits).filter(s => ctx.symbols.includes(s)).length;
  const edit = () => openModal(({ close }) => html`<${Assets} ctx=${ctx} o=${o} close=${close} onSave=${set} />`, { title: '逐个资产设置', width: 620 });
  return html`<div class="rk-side">
    <div class="form">
      <${Field} label="预期收益"><${Select} value=${o.mu} onChange=${mu => set({ mu })} options=${[{ value: 'hist', label: '历史平均' }, { value: 'capm', label: 'CAPM 隐含' }, { value: 'manual', label: '手动填写' }]} /><//>
      <${Field} label="协方差"><${Select} value=${o.cov} onChange=${cov => set({ cov })} options=${[{ value: 'shrunk', label: '收缩（更稳）' }, { value: 'sample', label: '样本' }]} /><//>
      <${Field} label="无风险利率"><${NumInput} pct value=${rf} min=${-0.02} max=${0.3} step=${0.0025} dp=${2} onChange=${num('rf')} /><//>
      ${o.mu === 'capm' && html`<${Field} label="股票风险溢价"><${NumInput} pct value=${o.erp} min=${0} max=${0.2} step=${0.005} dp=${2} onChange=${num('erp')} /><//>`}
      <${Field} label="单个上限" hint=${o.hi < 1 / n ? `资产少，按 ${fmt.pct(1 / n, 0)} 计算` : ''}><${NumInput} pct value=${o.hi} min=${0.01} max=${2} step=${0.05} dp=${1} onChange=${num('hi')} /><//>
      ${o.short && html`<${Field} label="单个下限"><${NumInput} pct value=${o.lo} min=${-2} max=${0} step=${0.05} dp=${1} onChange=${num('lo')} /><//>`}
      <${Field} label="分组上限"><${Select} value=${o.group} onChange=${group => set({ group })} options=${[{ value: 'none', label: '不限制' }, { value: 'sector', label: '按行业' }, { value: 'currency', label: '按币种' }, { value: 'type', label: '按类型' }]} /><//>
      ${o.group !== 'none' && html`<${Field} label="每组最多"><${NumInput} pct value=${o.cap} min=${0.01} max=${1} step=${0.05} dp=${1} onChange=${num('cap')} /><//>`}
    </div>
    <${Switch} label="允许做空" checked=${o.short} onChange=${short => set({ short })} />
    ${o.mu === 'hist' && html`<p class="small muted">历史平均的误差很大：波动 20% 的资产，看 ${fmt.num(b.rets[0].length / b.ppy, 0)} 年数据，年收益的误差约 ±${fmt.pct(0.2 / Math.sqrt(b.rets[0].length / b.ppy), 0)}。</p>`}
    <div class="row"><${Button} icon="sliders" onClick=${edit}>${o.mu === 'manual' ? '填写预期收益' : '逐个资产设置'}<//>${edited > 0 && html`<span class="small muted">${edited} 个单独设过上下限</span>`}</div>
    ${ctx.groups.length > 0 && html`<${Disclosure} title="逐组设置上限"><div class="form">${ctx.groups.map(g => html`<${Field} key=${g.name} label=${`${g.name}，${g.ids.length} 个`}>
      <${NumInput} pct value=${g.cap} min=${0} max=${1} step=${0.05} dp=${1} onChange=${v => { const { [g.name]: _, ...rest } = o.caps; set({ caps: Number.isFinite(v) ? { ...rest, [g.name]: v } : rest }); }} /><//>`)}</div><//>`}
  </div>`;
}

function Assets({ ctx, o, onSave, close }) {
  const [manual, setManual] = useState(o.manual), [limits, setLimits] = useState(o.limits);
  const put = (s, key, v) => setLimits(x => { const { [key]: _, ...rest } = x[s] ?? {}, next = Number.isFinite(v) ? { ...rest, [key]: v } : rest, { [s]: gone, ...others } = x; return Object.keys(next).length ? { ...others, [s]: next } : others; });
  const cell = (label, value, onChange, min, max) => html`<${NumInput} pct label=${label} value=${value} min=${min} max=${max} step=${0.01} dp=${1} onChange=${onChange} />`;
  const save = () => { onSave({ manual, limits, ...(JSON.stringify(manual) !== JSON.stringify(o.manual) ? { mu: 'manual' } : {}) }); close(); };
  return html`<div class="stack">
    <${Table} rows=${ctx.symbols.map((s, i) => ({ s, i }))} rowKey=${r => r.s} columns=${[
      { key: 'n', label: '资产', render: r => ctx.names[r.i] }, { key: 'h', label: '历史年化', align: 'r', hideSm: true, render: r => fmt.spct(ctx.hist[r.i], 1) },
      { key: 'm', label: '预期收益', width: 112, render: r => cell(`${ctx.names[r.i]} 预期收益`, manual[r.s] ?? +(o.mu === 'capm' ? ctx.mu : ctx.hist)[r.i].toFixed(3), v => setManual(x => { const { [r.s]: _, ...rest } = x; return Number.isFinite(v) ? { ...rest, [r.s]: v } : rest; }), -0.9, 3) },
      { key: 'l', label: '最低', width: 100, render: r => cell(`${ctx.names[r.i]} 最低`, limits[r.s]?.lo ?? ctx.lo[r.i], v => put(r.s, 'lo', v), -2, 1) }, { key: 'u', label: '最高', width: 100, render: r => cell(`${ctx.names[r.i]} 最高`, limits[r.s]?.hi ?? ctx.hi[r.i], v => put(r.s, 'hi', v), -1, 2) },
    ]} />
    <div class="dlg-f"><${Button} onClick=${() => { setManual({}); setLimits({}); }}>全部恢复默认<//><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${save}>应用<//></div>
  </div>`;
}
