// 债券各标签页共用：示例曲线、债券参数表单。
import { html } from '../../vendor/preact.js';
import { DateInput, Field, NumInput, Select, useLocal } from '../../ui/kit.js';
import { market } from '../../core/market.js';
import { addDays, addMonths, daysBetween, today } from '../../core/format.js';

export const TENORS = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30];
export const tenorName = t => (t < 1 ? `${Math.round(t * 12)} 个月` : `${t} 年`);
export const FREQS = [{ value: 1, label: '每年 1 次' }, { value: 2, label: '每年 2 次' }, { value: 4, label: '每年 4 次' }, { value: 0, label: '零息' }];

// 用模拟市场的几个关键期限补出整条曲线，短端和长端按常见形状外推
const KEYS = { CNY: [[2, 'CN2Y'], [10, 'CN10Y'], [30, 'CN30Y']], USD: [[2, 'US2Y'], [10, 'US10Y']] };
export function simCurve(ccy = 'CNY') {
  const k = KEYS[ccy].map(([t, s]) => [t, market.quote(s).price / 100]);
  const y2 = k[0][1], y10 = k[1][1], y30 = k[2]?.[1] ?? y10 + (y10 - y2) * 0.35;
  return TENORS.map(t => {
    const r = t <= 2 ? y2 - (y10 - y2) * 0.45 * (1 - Math.log(1 + t * 4) / Math.log(9)) : t <= 10 ? y2 + (y10 - y2) * Math.log(t / 2) / Math.log(5) : y10 + (y30 - y10) * Math.log(t / 10) / Math.log(3);
    return { t, rate: +r.toFixed(5) };
  });
}

export const DEFAULT_BOND = () => ({ face: 100, coupon: 0.025, freq: 1, mode: 'years', years: 10, settle: today(), maturity: addMonths(today(), 120), ytm: 0.022, conv: 'ACT/ACT' });
export const useBond = () => useLocal('bonds.bond', DEFAULT_BOND());
/** 传给 lib/bonds.js 的参数 */
export const toArgs = b => (b.mode === 'date' ? { face: b.face, coupon: b.freq ? b.coupon : 0, freq: b.freq || 1, settle: b.settle, maturity: b.maturity, conv: b.conv } : { face: b.face, coupon: b.freq ? b.coupon : 0, freq: b.freq || 1, years: b.years });
export const yearsOf = b => (b.mode === 'date' ? daysBetween(b.settle, b.maturity) / 365.25 : b.years);

export function BondForm({ b, set, children }) {
  const put = x => set({ ...b, ...x });
  return html`<div class="form">
    <${Field} label="面值"><${NumInput} value=${b.face} min=${1} onChange=${face => face > 0 && put({ face })} /><//>
    <${Field} label="付息"><${Select} value=${b.freq} onChange=${freq => put({ freq })} options=${FREQS} /><//>
    ${b.freq > 0 && html`<${Field} label="票面利率"><${NumInput} pct value=${b.coupon} min=${0} max=${1} onChange=${coupon => coupon >= 0 && put({ coupon })} /><//>`}
    <${Field} label="期限写法"><${Select} value=${b.mode} onChange=${mode => put({ mode })} options=${[{ value: 'years', label: '剩余年数' }, { value: 'date', label: '到期日' }]} /><//>
    ${b.mode === 'years' ? html`<${Field} label="剩余年数"><${NumInput} value=${b.years} min=${0.05} max=${100} onChange=${years => years > 0 && put({ years })} suffix="年" /><//>`
      : html`<${Field} label="结算日"><${DateInput} value=${b.settle} onChange=${settle => put({ settle })} /><//><${Field} label="到期日"><${DateInput} value=${b.maturity} min=${addDays(b.settle, 1)} onChange=${maturity => put({ maturity })} /><//>
        <${Field} label="计息规则"><${Select} value=${b.conv} onChange=${conv => put({ conv })} options=${['ACT/ACT', '30/360', 'ACT/365', 'ACT/360']} /><//>`}
    ${children}
  </div>`;
}
