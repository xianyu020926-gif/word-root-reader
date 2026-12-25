import { html, useMemo } from '../../vendor/preact.js';
import { Disclosure, KV, Panel, Stats } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart, ShareBar } from '../../charts/basic.js';
import { iit } from '../../lib/tax.js';
import { fmt } from '../../core/format.js';
import { SalaryForm, derive, useTax, yuan } from './shared.js';

export function Annual() {
  const [v, set] = useTax();
  const put = x => set({ ...v, ...x });
  const d = derive(v);
  const input = { income: d.income + v.bonus, labor: v.labor, author: v.author, royalty: v.royalty, social: d.social, special: d.special.total, other: v.other, withheld: v.withheld };
  const r = iit(input);
  const take = r.gross - d.social - r.tax;
  const curve = useMemo(() => {
    const top = Math.max(300000, (d.income + v.bonus) * 2), x = Array.from({ length: 61 }, (_, i) => (top * i) / 60);
    const t = x.map(income => iit({ income, social: d.social, special: d.special.total, other: v.other }));
    return { x, eff: t.map(k => (k.gross ? k.tax / k.gross : 0)), mar: t.map(k => (k.taxable > 0 ? k.rate : 0)) };
  }, [d.social, d.special.total, v.other, d.income, v.bonus]);
  const diff = r.settle.diff;
  return html`
    <${SalaryForm} v=${v} set=${set}><${Num} label="年终奖并入工资" hint="想单独计税就填 0" suffix="元" value=${v.bonus} onChange=${bonus => put({ bonus })} /><${Num} label="今年已预缴" suffix="元" value=${v.withheld} onChange=${withheld => put({ withheld })} /><//>
    <${Disclosure} title="其他收入和扣除"><div class="form"><${Num} label="劳务报酬" suffix="元" value=${v.labor} onChange=${labor => put({ labor })} /><${Num} label="稿酬" suffix="元" value=${v.author} onChange=${author => put({ author })} /><${Num} label="特许权使用费" suffix="元" value=${v.royalty} onChange=${royalty => put({ royalty })} /><${Num} label="其他扣除" hint="企业年金、个人养老金、捐赠等" suffix="元" value=${v.other} onChange=${other => put({ other })} /></div><//>
    <${Stats} items=${[
      { label: '全年应缴个税', value: yuan(r.tax, 2), hint: `平均税率 ${fmt.pct(r.tax / r.gross, 1)}` }, { label: '适用税率', value: fmt.pct(r.rate, 0), hint: r.toNext > 0 && Number.isFinite(r.toNext) ? `再多 ${yuan(r.toNext)} 进入下一档` : '已是最高档' },
      { label: '到手收入', value: yuan(take), hint: `平均每月 ${yuan(take / 12)}` },
      v.withheld > 0 ? { label: diff > 0 ? '汇算要补' : diff < 0 ? '汇算可退' : '不补不退', value: yuan(Math.abs(diff), 2), hint: r.settle.exempt && diff > 0 ? '符合免补条件' : diff > 0 ? '次年 3 至 6 月办理' : '' } : { label: '再多挣 1,000 元', value: `到手 ${yuan(1000 * (1 - r.rate))}`, hint: `多缴 ${yuan(1000 * r.rate)}` },
    ]} />
    <div class="grid g2">
      <${Panel} title="钱去了哪里"><${ShareBar} fmt=${x => yuan(x)} items=${[{ label: '到手', value: take }, { label: '社保公积金', value: d.social }, { label: '个税', value: r.tax }]} />
        <${KV} items=${[['收入合计', yuan(r.gross, 2)], ['基本减除', yuan(60000)], ['社保公积金', yuan(d.social, 2)], ['专项附加扣除', yuan(d.special.total)], ['其他扣除', yuan(v.other)], ['应纳税所得额', yuan(r.taxable, 2)], ['速算扣除数', yuan(r.quick)]]} />
      <//>
      <${Panel} title="收入越高，税率怎么变" sub="扣除不变，只改变收入"><${LineChart} height=${270} x=${curve.x} xType="num" xFmt=${x => fmt.compact(x)} yFmt=${x => fmt.pct(x, 0)} zero refs=${[{ x: d.income + v.bonus, label: '现在' }]} series=${[{ name: '平均税率', values: curve.eff, area: true }, { name: '边际税率', values: curve.mar, dash: true, color: 'var(--c2)' }]} /><//>
    </div>`;
}
