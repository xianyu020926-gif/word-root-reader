// 资产路径：一个标的或手填参数，四种随机模型。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Field, Loading, NumInput, Panel, Seg, Select, Stats, SymbolPicker, useLocal } from '../../ui/kit.js';
import { FanChart, Histogram, LineChart } from '../../charts/basic.js';
import { market, useHistory } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { barsPerYear, kurt, mean, quantileSorted, returns, std } from '../../lib/stats.js';
import { bootstrapAsync, gbmAsync } from '../../lib/montecarlo.js';
import { compound, jumpTask, jumpVolTotal, pathStats, tTask } from '../../lib/montecarlo-page.js';
import { dailyCloses } from '../risk/basket.js';
import { SeedField, SimBar, useSim } from './common.js';

const DAY = 86400000;
const MODELS = [{ value: 'gbm', label: '几何布朗运动' }, { value: 'boot', label: '历史抽样' }, { value: 't', label: '厚尾 Student-t' }, { value: 'jump', label: '跳跃扩散' }];
const ABOUT = {
  gbm: '每天的涨跌服从正态分布，波动率不变。最常用，但低估极端行情。', boot: '从真实（或模拟市场）的历史里成段抽取涨跌，保留厚尾和短期的连续性。',
  t: '涨跌的极端值更多。自由度越小尾巴越厚，30 以上接近正态。', jump: '平时按正态波动，偶尔突然跳一下，用来描述财报、政策这类冲击。',
};
const SPANS = [{ value: 0.25, label: '3 个月' }, { value: 0.5, label: '半年' }, { value: 1, label: '1 年' }, { value: 3, label: '3 年' }, { value: 5, label: '5 年' }, { value: 10, label: '10 年' }];
const DEFAULTS = { src: 'symbol', symbol: 'IDX300', win: 30, s0: 100, mu: null, sigma: null, model: 'gbm', df: null, lambda: 1, jumpMean: -0.1, jumpVol: 0.08, years: 1, n: 10000, seed: 42, up: null, down: null, view: 'fan' };

function fromHistory(symbol, win) {
  let { t, c } = dailyCloses(symbol);
  const from = t[t.length - 1] - win * 365.25 * DAY, i = Math.max(0, t.findIndex(x => x >= from));
  t = t.slice(i); c = c.slice(i);
  if (c.length < 60) return null;
  const rets = returns(c), logs = rets.map(Math.log1p), ppy = barsPerYear(t), sigma = std(logs) * Math.sqrt(ppy), k = kurt(logs);
  return { rets, ppy, s0: market.quote(symbol).price, sigma, mu: mean(logs) * ppy + sigma ** 2 / 2, df: k > 0 ? Math.min(30, Math.max(3, 4 + 6 / k)) : 30, years: rets.length / ppy };
}

export function Asset() {
  const [saved, save] = useLocal('mc.asset', DEFAULTS), s = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch }));
  const ready = useHistory(), manual = s.src === 'manual', inst = market.get(s.symbol);
  const est = useMemo(() => (!manual && inst ? fromHistory(s.symbol, s.win) : null), [manual, s.symbol, s.win, ready]);
  const s0 = manual ? s.s0 : est?.s0, mu = s.mu ?? +(est?.mu ?? 0.06).toFixed(4), sigma = s.sigma ?? +(est?.sigma ?? 0.2).toFixed(4), df = s.df ?? +(est?.df ?? 5).toFixed(1), model = s.model === 'boot' && !est ? 'gbm' : s.model;
  const ppy = est?.ppy ?? 252, k = Math.max(1, Math.ceil(s.years * ppy / 250)), steps = Math.max(2, Math.round(s.years * ppy / k)), dt = k / ppy;
  const up = s.up ?? s0 * 1.2, down = s.down ?? s0 * 0.8, valid = s0 > 0 && sigma > 0 && sigma < 5 && Number.isFinite(mu) && (manual || est);
  const sim = useSim(n => {
    if (!valid) return null;
    const opt = { s0, mu, sigma, steps, dt, n, seed: s.seed };
    if (model === 't') return tTask({ ...opt, df: Math.max(2.1, df) });
    if (model === 'jump') return jumpTask({ ...opt, lambda: s.lambda, jumpMean: s.jumpMean, jumpVol: s.jumpVol });
    if (model === 'gbm') return ctl => gbmAsync(opt, ctl);
    const r = compound(est.rets, k), shift = Math.expm1(mu * dt) - mean(r);
    return ctl => bootstrapAsync({ rets: r.map(x => Math.max(-0.95, x + shift)), s0, steps, n, block: Math.max(1, Math.round(20 / k)), seed: s.seed }, ctl);
  }, [valid, s0, mu, sigma, df, model, steps, dt, s.lambda, s.jumpMean, s.jumpVol, s.seed, est], { full: s.n });
  const num = key => v => Number.isFinite(v) && set({ [key]: v }), { res } = sim;
  const r = useMemo(() => (res ? pathStats(res.paths, { up, down }) : null), [res, up, down]);
  const x = useMemo(() => Array.from({ length: (res?.paths[0].length ?? 1) }, (_, i) => Math.floor((Date.now() + i * dt * 365.25 * DAY) / DAY) * DAY), [res]);
  const price = v => fmt.num(v, manual ? 2 : inst?.dp ?? 2), chg = v => fmt.spct(v / s0 - 1, 1), when = SPANS.find(o => o.value === s.years)?.label ?? `${s.years} 年`;
  const shown = useMemo(() => (r ? r.final.filter(v => v <= quantileSorted(r.final, 0.995)) : []), [r]);
  return html`<div class="grid g12">
    <${Panel} title="参数"><div class="rk-side">
      <${Seg} label="参数来源" value=${s.src} onChange=${src => set({ src, mu: null, sigma: null, up: null, down: null })} items=${[{ id: 'symbol', label: '选一个标的' }, { id: 'manual', label: '自己填' }]} />
      ${!manual && html`<${SymbolPicker} label="标的" value=${s.symbol} history types=${['stock', 'etf', 'index', 'commodity', 'crypto', 'fx', 'custom', 'history']} onChange=${symbol => set({ symbol, mu: null, sigma: null, df: null, up: null, down: null })} />`}
      <div class="form">
        ${manual ? html`<${Field} label="起始价"><${NumInput} value=${s.s0} min=${0.0001} onChange=${v => v > 0 && set({ s0: v, up: null, down: null })} /><//>`
          : html`<${Field} label="参考多长的历史"><${Select} value=${s.win} onChange=${win => set({ win: +win, mu: null, sigma: null, df: null })} options=${[{ value: 1, label: '1 年' }, { value: 3, label: '3 年' }, { value: 5, label: '5 年' }, { value: 30, label: '全部' }]} /><//>`}
        <${Field} label="模型"><${Select} value=${model} onChange=${v => set({ model: v })} options=${est ? MODELS : MODELS.filter(o => o.value !== 'boot')} /><//>
        <${Field} label="预期年收益" hint=${est ? `历史 ${fmt.pct(est.mu, 1)}，误差 ±${fmt.pct(est.sigma / Math.sqrt(est.years), 0)}` : ''}><${NumInput} pct value=${mu} min=${-2} max=${5} step=${0.01} dp=${2} onChange=${num('mu')} /><//>
        <${Field} label="年化波动率" hint=${model === 'jump' ? `含跳跃共 ${fmt.pct(jumpVolTotal({ sigma, lambda: s.lambda, jumpMean: s.jumpMean, jumpVol: s.jumpVol }), 1)}` : est ? `历史 ${fmt.pct(est.sigma, 1)}` : ''}><${NumInput} pct value=${sigma} min=${0.001} max=${4} step=${0.01} dp=${2} onChange=${num('sigma')} /><//>
        ${model === 't' && html`<${Field} label="自由度"><${NumInput} value=${df} min=${2.1} max=${100} step=${0.5} dp=${1} onChange=${num('df')} /><//>`}
        ${model === 'jump' && html`<${Field} label="每年跳几次"><${NumInput} value=${s.lambda} min=${0} max=${50} step=${0.5} dp=${1} onChange=${num('lambda')} /><//>
          <${Field} label="平均幅度"><${NumInput} pct value=${s.jumpMean} min=${-1} max=${1} step=${0.01} dp=${1} onChange=${num('jumpMean')} /><//><${Field} label="幅度波动"><${NumInput} pct value=${s.jumpVol} min=${0} max=${1} step=${0.01} dp=${1} onChange=${num('jumpVol')} /><//>`}
        <${Field} label="看多远"><${Select} value=${s.years} onChange=${v => set({ years: +v })} options=${SPANS} /><//>
        <${Field} label="目标价"><${NumInput} value=${+(up || 0).toPrecision(6)} min=${0} onChange=${num('up')} /><//>
        <${Field} label="跌破价"><${NumInput} value=${+(down || 0).toPrecision(6)} min=${0} onChange=${num('down')} /><//>
        <${Field} label="路径数量"><${Select} value=${s.n} onChange=${n => set({ n: +n })} options=${[1000, 5000, 10000, 20000].map(v => ({ value: v, label: fmt.int(v) }))} /><//>
        <${SeedField} value=${s.seed} onChange=${seed => set({ seed })} />
      </div>
      <p class="small muted">${ABOUT[model]}</p>
      ${(s.mu != null || s.sigma != null || s.up != null || s.down != null) && html`<${Button} size="sm" icon="undo" onClick=${() => set({ mu: null, sigma: null, df: null, up: null, down: null })}>恢复${manual ? '默认' : '历史'}值<//>`}
    </div><//>
    <div class="stack">
      <${SimBar} sim=${sim} />
      ${!manual && !est ? (s.symbol.startsWith('H.') && !ready ? html`<${Loading} label="正在载入历史样本" />` : html`<p class="muted">这个标的的历史行情不足 60 天。换一个标的，或自己填参数。</p>`) : r && html`
        <p class="rk-say">${manual ? '' : `${inst?.name}在 `}${when}后有九成把握落在 <b>${price(r.p5)}</b> 到 <b>${price(r.p95)}</b> 之间，低于现价的概率是 <b>${fmt.pct(r.loss, 0)}</b>。</p>
        <${Stats} items=${[
          { label: '期末中位数', value: price(r.median), hint: chg(r.median) }, { label: '期末平均', value: price(r.mean), hint: chg(r.mean) }, { label: '途中到过目标价', value: fmt.pct(r.hitUp, 1), hint: `期末仍在上方 ${fmt.pct(r.endUp, 1)}` },
          { label: '途中跌破', value: fmt.pct(r.hitDown, 1), hint: `期末仍在下方 ${fmt.pct(r.endDown, 1)}` }, { label: '平均最大回撤', value: fmt.pct(r.maxDD, 1), hint: `最差 5% 超过 ${fmt.pct(-r.maxDD95, 0)}` },
        ]} />
        <${Panel} title=${s.view === 'fan' ? '价格的可能范围' : '30 条样本路径'} actions=${html`<${Seg} label="图形" value=${s.view} onChange=${view => set({ view })} items=${[{ id: 'fan', label: '范围' }, { id: 'paths', label: '样本路径' }]} />`}>
          ${s.view === 'fan' ? html`<${FanChart} height=${320} x=${x} xType="date" yFmt=${price} bands=${res.quantiles.bands} mid=${res.quantiles.mid} midName="中位数" refs=${[{ y: up, label: '目标价' }, { y: down, label: '跌破价' }]} />`
            : html`<${LineChart} height=${320} x=${x} xType="date" yFmt=${price} legend=${false} table=${false} refs=${[{ y: up, label: '目标价' }, { y: down, label: '跌破价' }]} series=${res.paths.slice(0, 30).map((values, i) => ({ name: `路径 ${i + 1}`, values, width: 1, color: ['var(--c1)', 'var(--c-rest)', 'var(--c4)'][i % 3] }))} />`}
        <//>
        <${Panel} title=${`${when}后的价格分布`} sub="略去最高的 0.5%"><${Histogram} height=${250} bins=${50} values=${shown} fmt=${price} split=${s0} splitNames=${['低于现价', '高于现价']} refs=${[{ x: s0, label: '现价' }, { x: r.median, label: '中位数' }]} /><//>
        <${Disclosure} title="口径"><p class="small muted">四种模型用同样的预期收益和波动率，便于比较。${k > 1 ? `时间较长，每步 ${k} 天，途中触及的概率会略微偏低。` : '每步一天，按收盘价判断是否触及。'}预期收益的误差远大于路径数量带来的误差，换几个数看看结论会不会变。</p><//>`}
    </div>
  </div>`;
}
