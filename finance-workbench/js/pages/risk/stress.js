// 压力测试：内置情景、自定义冲击、真实历史重放。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Field, IconButton, Loading, NumInput, Panel, Select, Stats, Table, promptBox, toast, useLocal } from '../../ui/kit.js';
import { LineChart, Waterfall } from '../../charts/basic.js';
import { store, useCollection } from '../../core/store.js';
import { TYPE_NAME, market, useHistory } from '../../core/market.js';
import { dir, fmt } from '../../core/format.js';
import { cov, drawdown, returns, variance } from '../../lib/stats.js';
import { SCENARIOS } from '../../lib/risk.js';
import { activeShocks, asof, replay, stressWith } from '../../lib/risk-page.js';
import { homeIndex, isHist } from './basket.js';

const keyName = k => (k.startsWith('ccy:') ? `${k.slice(4)} 对美元` : k === 'stock' ? '股票（没有单列的）' : TYPE_NAME[k] ?? market.get(k)?.name ?? k);

export function Stress({ b }) {
  const mine = useCollection('scenarios');
  const [id, setId] = useLocal('risk.scenario', 'gfc2008');
  const [draft, setDraft] = useState(null);
  const list = useMemo(() => [...SCENARIOS, ...mine].map(x => ({ ...x, r: stressWith(b.positions, x.shocks, { base: b.base, bp: x.bp }) })).sort((x, y) => x.r.total - y.r.total), [b, mine]);
  const cur = list.find(x => x.id === id) ?? list[0], own = mine.some(x => x.id === cur.id);
  const now = draft ?? { shocks: cur.shocks, bp: cur.bp ?? 0 };
  const r = stressWith(b.positions, now.shocks, { base: b.base, bp: now.bp });
  const pick = x => { setId(x.id); setDraft(null); };
  const setShock = (k, v) => setDraft({ ...now, shocks: { ...now.shocks, [k]: v } });
  const drop = k => { const { [k]: _, ...shocks } = now.shocks; setDraft({ ...now, shocks }); };
  const hit = [...activeShocks(b.positions, now.shocks)], extra = Object.keys(now.shocks).filter(k => Number.isFinite(now.shocks[k]) && !hit.some(h => h[0] === k)).length;
  const more = [...new Set(b.positions.flatMap(p => [p.type, p.sector, `ccy:${p.currency}`, p.symbol]))].filter(k => k && k !== 'ccy:USD' && !(k in now.shocks));
  const save = async () => {
    const name = await promptBox({ title: '保存情景', label: '名称', value: own ? cur.name : `${cur.name}（改）` });
    if (!name) return;
    const clean = Object.fromEntries(Object.entries(now.shocks).filter(([, v]) => Number.isFinite(v)));
    pick(store.put('scenarios', { ...(own && name === cur.name ? { id: cur.id } : {}), name, desc: '自己设定的冲击', shocks: clean, bp: now.bp || 0 }));
    toast(`已保存「${name}」`);
  };
  const big = [...r.items].sort((x, y) => Math.abs(y.pnl) - Math.abs(x.pnl)), rest = big.slice(8).reduce((a, x) => a + x.pnl, 0);
  const steps = [...big.slice(0, 8).sort((x, y) => x.pnl - y.pnl).map(x => ({ label: x.name, value: x.pnl })), ...(big.length > 8 ? [{ label: '其他', value: rest }] : []), { label: '合计', value: r.total, total: true }];
  return html`
    <div class="grid g12">
      <${Panel} title="情景" sub="各情景下组合的损益">
        <${Table} rows=${list} rowKey=${x => x.id} onRow=${pick} columns=${[
          { key: 'name', label: '情景', render: x => html`<span class=${x.id === cur.id ? 'rk-on' : ''} aria-current=${x.id === cur.id}>${x.name}</span>` },
          { key: 'pct', label: '占总额', align: 'r', sort: x => x.r.total, render: x => html`<span class=${dir(x.r.total)}>${fmt.spct(x.r.total / b.total, 1)}</span>` },
          { key: 'pnl', label: '损益', align: 'r', render: x => fmt.smoney(x.r.total, b.base, 0) },
        ]} />
      <//>
      <${Panel} title=${`${cur.name}${draft ? '（已改动）' : ''}`} sub=${cur.desc}
        actions=${html`${own && html`<${Button} size="sm" icon="trash" onClick=${() => { const undo = store.remove('scenarios', cur.id); setDraft(null); toast(`已删除「${cur.name}」`, { action: '撤销', onAction: undo }); }}>删除<//>`}`}>
        <p class="rk-say">组合约${r.total < 0 ? '亏' : '赚'} <b>${fmt.money(Math.abs(r.total), b.base, 0)}</b>，占总额 ${fmt.pct(Math.abs(r.total) / b.total, 1)}。${r.total < 0 ? `之后要涨 ${fmt.pct(1 / (1 + r.total / b.total) - 1, 1)} 才能回本。` : ''}</p>
        <${Waterfall} height=${300} signed items=${steps} fmt=${v => fmt.cmoney(v, b.base, 1)} />
        <h3>冲击幅度</h3>
        <p class="small muted">幅度是方便比较的粗略参考，不是精确的历史复现。改成你认为合理的数，结果立即更新。</p>
        <div class="rk-shock">
          ${hit.map(([k, n]) => html`<div key=${k} class="rk-shock-i"><${Field} label=${`${keyName(k)}，${n} 个资产`}><${NumInput} pct value=${now.shocks[k]} min=${-1} max=${5} step=${0.05} dp=${1} onChange=${v => setShock(k, v)} /><//>
            <${IconButton} icon="x" size=${15} label=${`去掉 ${keyName(k)}`} onClick=${() => drop(k)} /></div>`)}
          <div class="rk-shock-i"><${Field} label="利率变动"><${NumInput} suffix="bp" value=${now.bp} min=${-500} max=${1000} step=${25} onChange=${bp => setDraft({ ...now, bp: bp || 0 })} /><//></div>
          ${more.length > 0 && html`<div class="rk-shock-i"><${Field} label="加一项"><${Select} value="" onChange=${k => setShock(k, -0.1)} options=${more.map(k => ({ value: k, label: keyName(k) }))} /><//></div>`}
        </div>
        <div class="row"><${Button} icon="plus" onClick=${save}>保存为我的情景<//>${draft && html`<${Button} kind="ghost" onClick=${() => setDraft(null)}>恢复原值<//>`}${extra > 0 && html`<span class="small muted">另有 ${extra} 项和现在的持仓无关</span>`}</div>
        <${Disclosure} title="逐个资产的结果">
          <${Table} rows=${big} rowKey=${x => x.symbol} columns=${[
            { key: 'name', label: '资产' }, { key: 'value', label: '现值', align: 'r', hideSm: true, render: x => fmt.money(x.value, b.base, 0) },
            { key: 'shock', label: '涨跌', align: 'r', sort: true, render: x => html`<span class=${dir(x.shock)}>${fmt.spct(x.shock, 1)}</span>` }, { key: 'pnl', label: '损益', align: 'r', sort: true, render: x => fmt.smoney(x.pnl, b.base, 0) },
            { key: 'by', label: '依据', hideSm: true, render: x => ({ symbol: '单独设定', sector: '行业', type: '类型', default: '按股票处理', rate: '利率', none: '未受冲击' })[x.by] },
          ]} />
          <p class="small muted">先看标的有没有单独设定，再看行业，最后看类型。汇率和利率的影响连乘在后面。</p>
        <//>
      <//>
    </div>
    <${Replay} b=${b} />`;
}

const PERIODS = [
  { id: 'gfc', label: '2007–2009 金融危机', from: '2007-10-09', to: '2009-03-09' }, { id: 'autumn', label: '2008 年秋', from: '2008-09-12', to: '2008-11-20' },
  { id: 'covid', label: '2020 年 2–3 月', from: '2020-02-19', to: '2020-03-23' }, { id: 'hike', label: '2022 年加息', from: '2022-01-03', to: '2022-10-12' },
  { id: 'q4', label: '2018 年四季度', from: '2018-09-20', to: '2018-12-24' }, { id: 'debt', label: '2011 年夏', from: '2011-07-22', to: '2011-10-03' },
  { id: 'dotcom', label: '2000–2002 科技股泡沫', from: '2000-03-24', to: '2002-10-09' },
];

/** 用标普 500 当时的逐日涨跌乘以每个资产的 Beta；有当时真实行情的样本直接用真实行情 */
function Replay({ b }) {
  const ready = useHistory();
  const [id, setId] = useLocal('risk.replay', 'gfc');
  const p = PERIODS.find(x => x.id === id) ?? PERIODS[0];
  const d = useMemo(() => {
    if (!ready) return null;
    const spx = market.bars('H.SPX.C', '1d', { from: p.from, to: p.to }), t = spx.map(x => x.t), mkt = returns(spx.map(x => x.c));
    const rows = b.positions.map((x, i) => {
      const own = isHist(x.symbol) ? returns(asof(t, market.closes(x.symbol))) : [], real = own.length > 0 && own.every(Number.isFinite);
      const idx = isHist(x.symbol) ? b.benchRets : b.series(homeIndex(x.currency), true), beta = cov(b.rets[i], idx) / variance(idx);
      return { ...x, real, beta, path: real ? own : mkt.map(r => r * beta) };
    });
    const out = replay(b.w, rows.map(x => x.path));
    let level = 1;
    return { t, spx: [0, ...mkt.map(r => (level *= 1 + r) - 1)], nav: out.nav.map(v => v - 1), dd: drawdown(out.nav).max, worst: Math.min(...returns(out.nav)), rows: rows.map((x, i) => ({ ...x, gain: out.gain[i] })).sort((x, y) => x.gain - y.gain) };
  }, [ready, id, b]);
  const end = d?.nav.at(-1), months = d ? Math.round((d.t.at(-1) - d.t[0]) / 2629746000) : 0;
  return html`<${Panel} title="历史重放" sub="把真实的标普 500 逐日行情按 Beta 套到现在的组合上，是近似估算" actions=${html`<${Select} label="时期" value=${p.id} onChange=${setId} options=${PERIODS.map(x => ({ value: x.id, label: x.label }))} />`}>
    ${!d ? html`<${Loading} label="正在载入历史样本" />` : html`
      <${Stats} items=${[
        { label: '组合约', value: fmt.spct(end, 1), hint: fmt.smoney(end * b.total, b.base, 0) }, { label: '同期标普 500', value: fmt.spct(d.spx.at(-1), 1), hint: months >= 2 ? `${months} 个月` : `${d.t.length} 个交易日` },
        { label: '途中最大回撤', value: fmt.pct(d.dd, 1) }, { label: '最差一天', value: fmt.spct(d.worst, 1), hint: fmt.smoney(d.worst * b.total, b.base, 0) },
      ]} />
      <${LineChart} height=${270} x=${d.t} xType="date" zero yFmt=${v => fmt.spct(v, 0)} series=${[{ name: '现在的组合（近似）', values: d.nav, area: true }, { name: '标普 500', values: d.spx, color: 'var(--ink-3)', dash: true }]} />
      <${Disclosure} title="每个资产怎么算的">
        <${Table} rows=${d.rows} rowKey=${x => x.symbol} columns=${[
          { key: 'name', label: '资产' }, { key: 'beta', label: 'Beta', align: 'r', render: x => (x.real ? '—' : fmt.num(x.beta)) },
          { key: 'chg', label: '近似涨跌', align: 'r', render: x => (x.weight ? fmt.spct(x.gain / x.weight, 1) : '—') }, { key: 'gain', label: '损益', align: 'r', render: x => fmt.smoney(x.gain * b.total, b.base, 0) },
          { key: 'src', label: '来源', hideSm: true, render: x => (x.real ? '当时的真实行情' : `对${market.get(isHist(x.symbol) ? b.bench : homeIndex(x.currency))?.name}的 Beta`) },
        ]} />
        <p class="small muted">假设各地大盘和标普 500 同步，Beta 在危机里不变；没有计入汇率、利率和个股自身的意外。债券和黄金在真实危机里常常上涨，这里只反映它们和大盘的关系。</p>
      <//>`}
  <//>`;
}
