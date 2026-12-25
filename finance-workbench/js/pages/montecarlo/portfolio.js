// 组合路径：相关的多个资产、每月存取和再平衡。
import { html, useMemo } from '../../vendor/preact.js';
import { DemoNote, Disclosure, Field, NumInput, Panel, Select, Stats, useLocal } from '../../ui/kit.js';
import { FanChart, Histogram } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { mean, quantileSorted } from '../../lib/stats.js';
import { shrink } from '../../lib/optimize.js';
import { portfolioTask } from '../../lib/montecarlo-page.js';
import { BasketBar, BasketEmpty, useBasket } from '../risk/basket.js';
import { SeedField, SimBar, useSim } from './common.js';

const DEFAULTS = { monthly: 0, years: 10, rebalance: 'year', ret: null, rf: 0.015, goal: null, n: 5000, seed: 42 };

export function Portfolio() {
  const b = useBasket();
  return html`${b.kind === 'portfolio' && html`<${DemoNote} names=${['transactions']} />`}<${BasketBar} b=${b} />${b.ok ? html`<${Run} b=${b} />` : html`<${BasketEmpty} b=${b} />`}`;
}

function Run({ b }) {
  const [saved, save] = useLocal('mc.port', DEFAULTS), s = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch })), num = key => v => Number.isFinite(v) && set({ [key]: v });
  const est = useMemo(() => ({ mu: b.rets.map(r => Math.log1p(mean(r)) * b.ppy), cov: shrink(b.rets).map(r => r.map(v => v * b.ppy)) }), [b.rets]);
  const held = b.w.reduce((a, x) => a + x, 0) || 1, wKey = b.w.map(x => x.toFixed(3)).join(), w = useMemo(() => b.w, [wKey, b.rets]), v0 = useMemo(() => b.total, [wKey, b.rets, Math.round(b.total / (b.total * 0.002 || 1))]);
  const hist = Math.expm1(w.reduce((a, x, i) => a + x * est.mu[i], 0) / held), ret = s.ret ?? +hist.toFixed(3), goal = s.goal ?? Math.round(v0 * 2 / 1000) * 1000;
  const vol = Math.sqrt(w.reduce((a, x, i) => a + x * w.reduce((q, y, j) => q + y * est.cov[i][j], 0), 0));
  const sim = useSim(n => {
    const shift = Math.log1p(ret) - Math.log1p(hist);
    return ret > -0.95 && s.years > 0 ? portfolioTask({ mu: est.mu.map(m => m + shift), cov: est.cov, w, v0, monthly: s.monthly, years: s.years, rebalance: s.rebalance, rf: s.rf, goal, n, seed: s.seed }) : null;
  }, [est, w, v0, ret, s.monthly, s.years, s.rebalance, s.rf, goal, s.seed], { quick: 500, full: s.n });
  const { res } = sim, money = v => fmt.money(v, b.base, 0), short = v => fmt.cmoney(v, b.base, 1);
  const shown = useMemo(() => (res ? res.final.filter(v => v <= quantileSorted(res.final, 0.99)) : []), [res]);
  return html`<div class="grid g12">
    <${Panel} title="参数"><div class="rk-side">
      <div class="form">
        <${Field} label="每月存入" hint="取出填负数"><${NumInput} value=${s.monthly} step=${500} dp=${0} onChange=${num('monthly')} /><//>
        <${Field} label="年数"><${NumInput} value=${s.years} min=${1} max=${50} step=${1} dp=${0} onChange=${v => v >= 1 && v <= 50 && set({ years: v })} /><//>
        <${Field} label="资产部分的年收益" hint=${`历史 ${fmt.pct(hist, 1)}`}><${NumInput} pct value=${ret} min=${-0.9} max=${2} step=${0.01} dp=${1} onChange=${v => set({ ret: Number.isFinite(v) ? v : null })} /><//>
        <${Field} label="现金利率"><${NumInput} pct value=${s.rf} min=${-0.02} max=${0.2} step=${0.0025} dp=${2} onChange=${num('rf')} /><//>
        <${Field} label="再平衡"><${Select} value=${s.rebalance} onChange=${rebalance => set({ rebalance })} options=${[{ value: 'never', label: '不做' }, { value: 'month', label: '每月' }, { value: 'quarter', label: '每季' }, { value: 'year', label: '每年' }]} /><//>
        <${Field} label="目标金额"><${NumInput} value=${goal} min=${0} step=${10000} dp=${0} onChange=${v => set({ goal: v > 0 ? v : null })} /><//>
        <${Field} label="路径数量"><${Select} value=${s.n} onChange=${n => set({ n: +n })} options=${[1000, 5000, 10000, 20000].map(v => ({ value: v, label: fmt.int(v) }))} /><//>
        <${SeedField} value=${s.seed} onChange=${seed => set({ seed })} />
      </div>
      <p class="small muted">${b.positions.length} 个资产按样本期的相关性一起波动，组合年化波动率约 ${fmt.pct(vol, 1)}。历史收益误差很大，建议改成你自己认可的数。</p>
    </div><//>
    <div class="stack">
      <${SimBar} sim=${sim} />
      ${res && html`
        <p class="rk-say">${s.years} 年后资产的中位数是 <b>${money(res.median)}</b>，九成把握落在 ${short(res.p5)} 到 ${short(res.p95)} 之间。${s.monthly < 0 ? html`中途取空的概率是 <b>${fmt.pct(res.ruin, 1)}</b>。` : html`最后少于投入的概率是 <b>${fmt.pct(res.loss, 1)}</b>。`}</p>
        <${Stats} items=${[
          { label: '达到目标', value: fmt.pct(res.goalRate, 1), hint: short(goal) }, { label: '期末平均', value: short(res.mean) }, { label: s.monthly < 0 ? '计划取出' : '累计投入', value: short(s.monthly < 0 ? res.taken : res.paid) },
          { label: '平均最大回撤', value: fmt.pct(res.maxDD, 1), hint: '不含存取的影响' }, { label: '取空', value: fmt.pct(res.ruin, 1) },
        ]} />
        <${Panel} title="资产的可能范围"><${FanChart} height=${330} x=${res.x} xType="num" xFmt=${v => `${fmt.num(v, Number.isInteger(v) ? 0 : 1)} 年`} yFmt=${short} bands=${res.fan.bands} mid=${res.fan.mid} midName="中位数" series=${[{ name: s.monthly < 0 ? '本金减去取出' : '累计投入', values: res.base.map(v => Math.max(0, v)), color: 'var(--ink-3)', dash: true }]} refs=${[{ y: goal, label: '目标' }]} /><//>
        <${Panel} title=${`${s.years} 年后的分布`} sub="略去最高的 1%"><${Histogram} height=${240} bins=${48} values=${shown} fmt=${short} split=${goal} splitNames=${['没到目标', '达到目标']} refs=${[{ x: res.median, label: '中位数' }]} /><//>
        <${Disclosure} title="口径"><p class="small muted">按月推进，各资产服从相关的几何布朗运动，协方差用收缩估计。存入按目标比例分到各资产和现金，取出按当时比例卖出，不计交易费用和税。金额没有扣除通胀。</p><//>`}
    </div>
  </div>`;
}
