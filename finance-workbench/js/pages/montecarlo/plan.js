// 财务计划：先存后取的成功率、安全提取额、提取额 × 年限热力图、收益顺序的影响。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Field, NumInput, Panel, Seg, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { FanChart, Heatmap, LineChart } from '../../charts/basic.js';
import { holdings } from '../../core/holdings.js';
import { useCollection } from '../../core/store.js';
import { fmt } from '../../core/format.js';
import { planSimAsync } from '../../lib/montecarlo.js';
import { safeWithdraw, sequence, successAt, withdrawTask } from '../../lib/montecarlo-page.js';
import { SeedField, SimBar, useSim } from './common.js';

const DEFAULTS = { start: 500000, monthly: 5000, raise: 0.02, save: 20, last: 30, withdraw: 8000, mu: 0.06, sigma: 0.12, inflation: 0.02, age: 40, n: 10000, seed: 42, real: true };
const LAST = [20, 25, 30, 35, 40];

export function Plan() {
  const [saved, save] = useLocal('mc.plan', DEFAULTS), s = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch })), num = (key, min = -Infinity) => v => Number.isFinite(v) && v >= min && set({ [key]: v });
  useCollection('transactions');
  const own = holdings('all'), ccy = own.base, money = v => fmt.money(v, ccy, 0), short = v => fmt.cmoney(v, ccy, 1);
  const plan = { start: s.start, monthly: s.monthly, raise: s.raise, mu: s.mu, sigma: s.sigma, inflation: s.inflation, seed: s.seed }, deps = [...Object.values(plan), s.save], ok = s.mu > -0.9 && s.sigma >= 0 && s.last >= 1 && s.save + s.last <= 90;
  const sim = useSim(n => (ok ? ctl => planSimAsync({ ...plan, years: s.save + s.last, withdrawAfter: s.save, withdraw: s.withdraw, age: s.age, n }, ctl) : null), [...deps, s.last, s.withdraw, s.age], { full: s.n });
  const years = useMemo(() => [...new Set([...LAST, s.last])].sort((a, b) => a - b), [s.last]);
  const lim = useSim(n => (ok ? withdrawTask({ ...plan, save: s.save, years, n }) : null), [...deps, years], { full: s.n });
  const { res } = sim, limit = lim.res?.limit, cur = limit?.[lim.res.years.indexOf(s.last)];
  const fan = res && (s.real ? res.real : res.fan), at = res ? res.x.findIndex(v => v >= s.age + s.save - 1e-9) : 0, nest = s.save > 0 ? res?.real?.mid[at] : s.start;
  const safe = p => (cur ? Math.max(0, safeWithdraw(cur, p)) : NaN);
  const amounts = useMemo(() => { const u = s.withdraw >= 5000 ? 500 : s.withdraw >= 1000 ? 100 : 10; return [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(k => (k === 1 ? s.withdraw : Math.max(u, Math.round(s.withdraw * k / u) * u))); }, [s.withdraw]);
  const seq = useMemo(() => (nest > 0 && ok && s.last >= 3 ? sequence({ start: nest, withdraw: s.withdraw * 12, years: s.last, mu: (1 + s.mu) / (1 + s.inflation) - 1, sigma: s.sigma, seed: s.seed }) : null), [nest, s.withdraw, s.last, s.mu, s.sigma, s.inflation, s.seed]);
  const first = a => a.order.slice(0, 5).reduce((v, x) => v * (1 + x), 1) ** (1 / 5) - 1, end = a => (a.dead < Infinity ? `第 ${a.dead + 1} 年取空` : `还剩 ${short(a.final)}`);
  const rate = res?.successRate, tone = rate >= 0.9 ? '把握较大' : rate >= 0.75 ? '有一定风险' : rate >= 0.5 ? '风险偏高' : '多半不够';
  return html`<div class="grid g12">
    <${Panel} title="计划"><div class="rk-side">
      <div class="form">
        <${Field} label="现在的资产"><${NumInput} value=${s.start} min=${0} step=${10000} dp=${0} onChange=${num('start', 0)} /><//><${Field} label="现在年龄"><${NumInput} value=${s.age} min=${0} max=${100} dp=${0} onChange=${num('age', 0)} /><//>
        <${Field} label="每月存入"><${NumInput} value=${s.monthly} min=${0} step=${500} dp=${0} onChange=${num('monthly', 0)} /><//><${Field} label="存入每年增加"><${NumInput} pct value=${s.raise} min=${0} max=${0.5} step=${0.005} dp=${1} onChange=${num('raise', 0)} /><//>
        <${Field} label="再存几年"><${NumInput} value=${s.save} min=${0} max=${60} dp=${0} onChange=${v => v >= 0 && v <= 60 && set({ save: Math.round(v) })} /><//><${Field} label="之后取几年"><${NumInput} value=${s.last} min=${1} max=${70} dp=${0} onChange=${v => v >= 1 && v <= 70 && set({ last: Math.round(v) })} /><//>
        <${Field} label="每月取出" hint="按今天的购买力"><${NumInput} value=${s.withdraw} min=${0} step=${500} dp=${0} onChange=${num('withdraw', 1)} /><//><${Field} label="通胀"><${NumInput} pct value=${s.inflation} min=${-0.02} max=${0.2} step=${0.005} dp=${1} onChange=${num('inflation')} /><//>
        <${Field} label="年收益"><${NumInput} pct value=${s.mu} min=${-0.5} max=${0.5} step=${0.005} dp=${1} onChange=${num('mu')} /><//><${Field} label="年波动率"><${NumInput} pct value=${s.sigma} min=${0} max=${1} step=${0.01} dp=${1} onChange=${num('sigma', 0)} /><//>
        <${Field} label="路径数量"><${Select} value=${s.n} onChange=${n => set({ n: +n })} options=${[2000, 10000, 20000].map(v => ({ value: v, label: fmt.int(v) }))} /><//><${SeedField} value=${s.seed} onChange=${seed => set({ seed })} />
      </div>
      <div class="row"><${Button} size="sm" onClick=${() => set({ mu: 0.04, sigma: 0.06 })}>稳健<//><${Button} size="sm" onClick=${() => set({ mu: 0.06, sigma: 0.12 })}>平衡<//><${Button} size="sm" onClick=${() => set({ mu: 0.08, sigma: 0.18 })}>进取<//></div>
      ${own.total > 0 && html`<${Button} size="sm" icon="briefcase" onClick=${() => set({ start: Math.round(own.total) })}>用我的组合现值 ${short(own.total)}<//>`}
      <p class="small muted">三个档位是便于试算的假设值，不是预测。</p>
    </div><//>
    <div class="stack">
      <${SimBar} sim=${sim} />
      ${res && html`
        <p class="rk-say">按这个计划，资产能撑到 ${s.age + s.save + s.last} 岁的概率是 <b>${fmt.pct(rate, 0)}</b>，${tone}。${cur ? html`想有九成把握，每月最多取 <b>${money(safe(0.9))}</b>。` : ''}</p>
        <${Stats} items=${[
          { label: '成功率', value: fmt.pct(rate, 1), hint: `取满 ${s.last} 年` }, { label: s.save ? `${s.age + s.save} 岁时的资产` : '开始时的资产', value: short(nest), hint: '中位数，今天的购买力' },
          { label: '每年取出占比', value: fmt.pct(s.withdraw * 12 / nest, 1), hint: '占开始取时的资产' }, { label: '没撑到时', value: Number.isFinite(res.ruinAge) ? `${fmt.num(res.ruinAge, 0)} 岁` : '—', hint: '取空年龄的中位数' }, { label: '累计存入', value: short(res.contributed) },
        ]} />
        <${Panel} title="资产的可能范围" actions=${html`<${Seg} label="金额口径" value=${s.real ? 'real' : 'nominal'} onChange=${v => set({ real: v === 'real' })} items=${[{ id: 'real', label: '今天的购买力' }, { id: 'nominal', label: '名义金额' }]} /><${AskAI} title="计划解读" prompt="解读这份财务计划的模拟结果：成功率主要取决于哪几个假设，哪些调整最有效，还有哪些重要的事没有计入。" data=${() => ({ 币种: ccy, 参数: s, 成功率: rate, 九成把握每月可取: safe(0.9), 期末: res.final, 取空年龄中位数: res.ruinAge })} />`}>
          <${FanChart} height=${330} x=${res.x} xType="num" xFmt=${v => `${fmt.num(v, 0)} 岁`} yFmt=${short} bands=${fan.bands} mid=${fan.mid} midName="中位数" zero refs=${s.save > 0 ? [{ x: s.age + s.save, label: '开始取出' }] : []} />
        <//>`}
      ${limit && html`<${Panel} title="每月取多少、取多久，成功率各是多少" sub="点一格就用那组数">
          <${Heatmap} rows=${amounts.map(money)} cols=${lim.res.years.map(y => `${y} 年`)} values=${amounts.map(a => limit.map(l => successAt(l, a)))} scale="seq" min=${0} max=${1} fmt=${v => fmt.pct(v, 0)} showValues onCell=${(r, c) => set({ withdraw: amounts[r], last: lim.res.years[c] })} />
        <//>
        <${Panel} title=${`取 ${s.last} 年，每月最多能取多少`}><${Table} rows=${[0.95, 0.9, 0.8, 0.5].map(p => ({ p, v: safe(p) }))} rowKey=${r => r.p} onRow=${r => set({ withdraw: Math.max(1, Math.floor(r.v / 10) * 10) })} columns=${[
          { key: 'p', label: '希望的把握', render: r => fmt.pct(r.p, 0) }, { key: 'v', label: '每月取出', align: 'r', render: r => html`<strong>${money(r.v)}</strong>` }, { key: 'y', label: '一年占资产', align: 'r', render: r => fmt.pct(r.v * 12 / nest, 1) },
        ]} /><//>`}
      ${seq && html`<${Panel} title="收益的先后顺序有多重要" sub=${`同一组年收益（平均 ${fmt.pct(seq.avg, 1)}，已扣通胀），只是换了顺序`}>
        <p class="rk-say">前几年行情差的走法，前 5 年平均每年 ${fmt.spct(first(seq.bad), 1)}，<b>${end(seq.bad)}</b>；前几年行情好的，前 5 年平均 ${fmt.spct(first(seq.good), 1)}，<b>${end(seq.good)}</b>。</p>
        <${LineChart} height=${260} x=${seq.mid.path.map((_, i) => i)} xType="num" xFmt=${v => `第 ${fmt.num(v, 0)} 年`} yFmt=${short} zero series=${[{ name: '顺序靠后 10%', values: seq.bad.path, color: 'var(--c2)' }, { name: '居中', values: seq.mid.path, color: 'var(--ink-3)', dash: true }, { name: '顺序靠前 10%', values: seq.good.path, color: 'var(--teal)' }]} />
      <//>`}
      <${Disclosure} title="口径"><p class="small muted">按月模拟，收益服从对数正态分布。存入在月末，取出在月初并随通胀上涨；资产不够取时算失败。没有计入税、社保养老金、大额医疗支出，也没有考虑行情差时少花一点。</p><//>
    </div>
  </div>`;
}
