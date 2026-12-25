import { html } from '../../vendor/preact.js';
import { Check, Disclosure, Field, Select, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { specialTotal } from '../../lib/tax.js';
import { fmt } from '../../core/format.js';

export const yuan = (x, dp = 0) => fmt.money(x, 'CNY', dp);
export const useTax = () => useLocal('tax.base', { salary: 20000, months: 12, socialBase: 20000, cap: 35000, pension: 0.08, medical: 0.02, unemployment: 0.005, fund: 0.07, bonus: 40000, labor: 0, author: 0, royalty: 0, other: 0, withheld: 0, children: 0, infants: 0, share: 1, elderly: 0, home: 'none', degree: false, certificate: false, med: 0 });

/** 表单 → 各计算函数要的口径（年额） */
export function derive(v) {
  const socialMonth = +(Math.min(v.socialBase, v.cap) * (v.pension + v.medical + v.unemployment + v.fund)).toFixed(2);
  const special = specialTotal({ children: v.children, infants: v.infants, share: v.share, elderly: +v.elderly, loan: v.home === 'loan', rent: ['none', 'loan'].includes(v.home) ? 0 : +v.home, degree: v.degree, certificate: v.certificate, medical: v.med, months: v.months });
  const monthly = specialTotal({ children: v.children, infants: v.infants, share: v.share, elderly: +v.elderly, loan: v.home === 'loan', rent: ['none', 'loan'].includes(v.home) ? 0 : +v.home, degree: v.degree, months: 1 });
  return { income: v.salary * v.months, socialMonth, social: +(socialMonth * v.months).toFixed(2), special, specialMonth: monthly.total };
}
export function SalaryForm({ v, set, children }) {
  const put = x => set({ ...v, ...x });
  const d = derive(v);
  return html`<div class="stack">
    <div class="form">
      <${Num} label="税前月薪" suffix="元" value=${v.salary} onChange=${salary => put({ salary, ...(v.socialBase === v.salary ? { socialBase: salary } : {}) })} />
      <${Num} label="领薪月数" min=${1} max=${12} dp=${0} suffix="个月" value=${v.months} onChange=${m => put({ months: Math.round(m) })} />
      ${children}
    </div>
    <${Disclosure} title=${`社保和公积金：每月 ${yuan(d.socialMonth, 2)}`}><div class="form">
      <${Num} label="缴费基数" suffix="元" value=${v.socialBase} onChange=${socialBase => put({ socialBase })} /><${Num} label="基数上限" suffix="元" hint="各地每年公布，请按当地修改" value=${v.cap} onChange=${cap => put({ cap })} />
      <${Num} label="养老" pct max=${0.2} value=${v.pension} onChange=${pension => put({ pension })} /><${Num} label="医疗" pct max=${0.2} value=${v.medical} onChange=${medical => put({ medical })} /><${Num} label="失业" pct max=${0.05} value=${v.unemployment} onChange=${unemployment => put({ unemployment })} /><${Num} label="公积金" pct max=${0.12} hint="5% 到 12%" value=${v.fund} onChange=${fund => put({ fund })} />
    </div><//>
    <${Disclosure} title=${`专项附加扣除：全年 ${yuan(d.special.total)}`}><div class="form">
      <${Num} label="子女（3 岁以上在读）" max=${10} dp=${0} suffix="个" value=${v.children} onChange=${children => put({ children: Math.round(children) })} /><${Num} label="3 岁以下婴幼儿" max=${10} dp=${0} suffix="个" value=${v.infants} onChange=${infants => put({ infants: Math.round(infants) })} />
      <${Field} label="夫妻怎么分"><${Select} value=${String(v.share)} onChange=${s => put({ share: +s })} options=${[{ value: '1', label: '我全额扣' }, { value: '0.5', label: '各扣一半' }]} /><//>
      <${Field} label="赡养老人"><${Select} value=${String(v.elderly)} onChange=${e => put({ elderly: +e })} options=${[{ value: '0', label: '没有' }, { value: '3000', label: '独生子女 3,000' }, { value: '1500', label: '非独生 1,500' }]} /><//>
      <${Field} label="住房"><${Select} value=${v.home} onChange=${home => put({ home })} options=${[{ value: 'none', label: '不扣除' }, { value: 'loan', label: '首套房贷 1,000' }, { value: '1500', label: '租房 大城市 1,500' }, { value: '1100', label: '租房 中等城市 1,100' }, { value: '800', label: '租房 其他 800' }]} /><//>
      <${Num} label="大病自付" hint="医保目录内，超 15,000 的部分可扣" suffix="元" value=${v.med} onChange=${med => put({ med })} />
      <${Check} checked=${v.degree} onChange=${degree => put({ degree })} label="在读学历" /><${Check} checked=${v.certificate} onChange=${certificate => put({ certificate })} label="今年拿到职业资格证" />
    </div><//>
  </div>`;
}
