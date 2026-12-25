// Black-Litterman 观点编辑：市场隐含收益 → 加入观点后的收益 → 权重。
import { html } from '../../vendor/preact.js';
import { Button, Check, Disclosure, Field, IconButton, NumInput, Panel, Select, Slider, Table } from '../../ui/kit.js';
import { GroupedBars } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';

export function Views({ m, o, set, choose, goTab }) {
  const { ctx, bl } = m, { run } = bl, opts = ctx.symbols.map((s, i) => ({ value: s, label: ctx.names[i] })), ok = !bl.mu.reason;
  const put = (id, patch) => set({ views: o.views.map(v => (v.id === id ? { ...v, ...patch } : v)) });
  const add = type => set({ views: [...o.views, { id: Date.now().toString(36), on: true, type, a: ctx.symbols[0], b: ctx.symbols[1], q: type === 'rel' ? 0.05 : +(bl.pi[0] + 0.05).toFixed(2), conf: 0.5 }] });
  const rows = ctx.symbols.map((s, i) => ({ s, name: ctx.names[i], pi: bl.pi[i], mu: bl.mu[i], w0: bl.wMkt[i], w1: run.w[i] }));
  return html`<${Panel} title="你的观点" sub="没有观点的资产沿用市场隐含的收益" actions=${html`<${Button} size="sm" icon="plus" onClick=${() => add('abs')}>某个资产的收益<//><${Button} size="sm" icon="plus" onClick=${() => add('rel')}>两个资产比较<//>`}>
      ${!o.views.length && html`<p class="muted">还没有观点。比如“黄金今年涨 10%”，或“科技比银行多涨 5%”，加进来看权重怎么变。</p>`}
      ${o.views.map(v => {
        const gone = !ctx.symbols.includes(v.a) || (v.type === 'rel' && !ctx.symbols.includes(v.b));
        return html`<div key=${v.id} class="rk-view">
          <${Check} label="" checked=${v.on} onChange=${on => put(v.id, { on })} />
          <${Field} label=${v.type === 'rel' ? '看好' : '资产'}><${Select} value=${v.a} onChange=${a => put(v.id, { a })} options=${opts} /><//>
          ${v.type === 'rel' && html`<${Field} label="胜过"><${Select} value=${v.b} onChange=${x => put(v.id, { b: x })} options=${opts} /><//>`}
          <${Field} label=${v.type === 'rel' ? '每年多涨' : '年收益'}><${NumInput} pct value=${v.q} min=${-0.9} max=${2} step=${0.01} dp=${1} onChange=${q => put(v.id, { q })} /><//>
          <${Field} label="把握"><${Slider} value=${v.conf} min=${0.05} max=${0.95} step=${0.05} fmt=${x => fmt.pct(x, 0)} onChange=${conf => put(v.id, { conf })} /><//>
          <${IconButton} icon="x" label="删除这条观点" onClick=${() => set({ views: o.views.filter(x => x.id !== v.id) })} />
          ${gone ? html`<small class="rk-warn">这条里的资产不在当前篮子里，没有计入。</small>` : v.type === 'rel' && v.a === v.b ? html`<small class="rk-warn">请选两个不同的资产。</small>` : ''}
        </div>`;
      })}
      <div class="form">
        <${Field} label="市场权重取自"><${Select} value=${o.prior} onChange=${prior => set({ prior })} options=${[{ value: 'now', label: '现在的权重' }, { value: 'equal', label: '等权' }, ...(bl.hasCap ? [{ value: 'cap', label: '市值' }] : [])]} /><//>
        <${Field} label="风险厌恶系数"><${NumInput} value=${o.delta} min=${0.5} max=${15} step=${0.5} dp=${1} onChange=${v => v > 0 && set({ delta: v })} /><//>
        <${Field} label="先验误差 τ"><${NumInput} value=${o.tau} min=${0.005} max=${1} step=${0.01} dp=${3} onChange=${v => v > 0 && set({ tau: v })} /><//>
      </div>
    <//>
    <${Panel} title="收益预期怎么变" actions=${html`<${Button} disabled=${!run.ok} onClick=${() => { choose('bl'); goTab('weights'); }}>用这组权重<//>`}>
      ${ok ? html`<${GroupedBars} height=${280} labels=${ctx.names} fmt=${v => fmt.pct(v, 1)} series=${[{ name: '市场隐含', values: bl.pi, color: 'var(--c-rest)' }, { name: bl.used.length ? `加入 ${bl.used.length} 条观点后` : '没有观点时', values: bl.mu, color: 'var(--teal)' }]} />
        <${Table} rows=${rows} rowKey=${r => r.s} columns=${[
          { key: 'name', label: '资产', class: 'rk-name' }, { key: 'pi', label: '隐含收益', align: 'r', sort: true, render: r => fmt.pct(r.pi, 1) }, { key: 'mu', label: '加入后', align: 'r', sort: true, render: r => fmt.pct(r.mu, 1) },
          { key: 'd', label: '变化', align: 'r', sort: r => r.mu - r.pi, render: r => (Math.abs(r.mu - r.pi) < 5e-5 ? '—' : fmt.spct(r.mu - r.pi, 1)) },
          { key: 'w0', label: '市场权重', align: 'r', sort: true, render: r => fmt.pct(r.w0, 1) }, { key: 'w1', label: '新权重', align: 'r', sort: true, render: r => html`<strong>${fmt.pct(r.w1, 1)}</strong>` },
        ]} />` : html`<p class="rk-warn">${bl.mu.reason}</p>`}
      <${Disclosure} title="口径"><p class="small muted">隐含收益 = 无风险利率 + 风险厌恶系数 × 协方差 × 市场权重，也就是让市场权重恰好最优的那组收益。观点按把握程度把它往你的数字拉近：把握 50% 走一半，相关的资产也会跟着动。新权重再按左侧限制求最大夏普。</p><//>
    <//>`;
}
