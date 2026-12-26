import { html } from '../../vendor/preact.js';
import { Button, Check, Empty, Field, IconButton, Note, Panel, Slider, Stats, Sym, Table, promptBox, toast } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { summary } from '../../lib/valuation-page.js';
import { store, useCollection } from '../../core/store.js';
import { go } from '../../core/router.js';
import { fmt, today, uid } from '../../core/format.js';
import { Bars } from './relative.js';
import { gapText } from './dcf.js';

const px = v => (Number.isFinite(v) ? fmt.num(v, Math.abs(v) >= 1000 ? 0 : 2) : '—');
export function SummaryTab({ f, a, set, peers, onSave }) {
  const s = summary(f, a, peers), toggle = id => set({ use: a.use.includes(id) ? a.use.filter(x => x !== id) : [...a.use, id] });
  const rows = [...(Number.isFinite(f.low52) ? [{ id: '52w', label: '最近一年股价', head: '最近一年股价', note: '仅供参照，不计入平均', lo: f.low52, mid: (f.low52 + f.high52) / 2, hi: f.high52, on: false }] : []), ...s.list.map(x => ({ ...x, head: html`<${Check} checked=${x.on} onChange=${() => toggle(x.id)} label=${x.label} />` }))];
  const note = () => go('notes', { action: 'new', title: `${f.name} 估值 ${today()}`, symbol: f.symbol || undefined, tags: ['估值'], body: `${f.symbol ? `[[${f.symbol}]] ` : ''}现价 ${px(f.price)} ${f.currency}\n\n| 方法 | 低 | 中 | 高 | 计入 |\n|---|---|---|---|---|\n${s.list.map(x => `| ${x.label} | ${px(x.lo)} | ${px(x.mid)} | ${px(x.hi)} | ${x.on ? '是' : '否'} |`).join('\n')}\n\n中间值平均 **${px(s.center)}**，比现价${gapText(s.center, f.price)}。留 ${fmt.pct(a.mos, 0)} 安全边际，买入价不高于 **${px(s.buy)}**。\n\n## 主要假设\n${f.financial ? '' : `- 前 ${a.n1} 年每年增长 ${fmt.pct(a.g1, 1)}，营业利润率 ${fmt.pct(a.margin, 1)}\n- 折现率 ${fmt.pct(a.k, 1)}，永续增长 ${fmt.pct(a.gT, 1)}\n`}- 股权成本 ${fmt.pct(a.ke, 1)}\n\n## 我觉得哪个假设最没把握\n` });
  return html`<${Stats} items=${[{ label: '几种方法的平均', value: px(s.center), hint: `${f.currency}，${a.use.length ? `用了 ${s.list.filter(x => x.on).length} 种方法` : '没有勾选方法'}` }, { label: '和现价比', value: gapText(s.center, f.price), hint: `现价 ${px(f.price)}` }, { label: '买入价上限', value: px(s.buy), hint: `留 ${fmt.pct(a.mos, 0)} 安全边际` }, { label: '各方法都认可的区间', value: s.overlap ? `${px(s.overlap[0])} – ${px(s.overlap[1])}` : '没有', hint: s.overlap ? '' : '方法之间分歧大' }]} />
    <${Panel} title="估值区间" sub="勾选的方法计入平均" actions=${html`<${Button} size="sm" icon="note" onClick=${note}>写成笔记<//><${Button} size="sm" kind="primary" icon="flag" onClick=${onSave}>保存估值<//><${AskAI} title="AI 看看假设" prompt="检查这份估值的假设是否自洽：增速、利润率、资本开支、折现率、永续增长之间有没有矛盾，哪一项对结果影响最大、最值得怀疑，给出你会怎么改以及理由。引用具体数字，300 字以内，不给买卖建议。公司若无真实名称来源则按虚构公司处理。" data=${() => ({ 公司: f, 假设: { ...a, use: undefined }, 结果: s.list.map(x => ({ 方法: x.label, 低: x.lo, 中: x.mid, 高: x.hi })) })} />`}>
      <${Bars} rows=${rows} price=${f.price} min=${Math.min(s.min, f.low52 ?? Infinity)} max=${Math.max(s.max, f.high52 ?? 0)} />
      <div class="va-mos"><${Field} label="安全边际" hint="买入价要比算出的价值便宜多少"><${Slider} value=${a.mos} min=${0} max=${0.6} step=${0.05} fmt=${v => fmt.pct(v, 0)} onChange=${mos => set({ mos })} /><//></div><//>
    ${s.center && f.price > s.center * 1.8 && html`<${Note}>现价比多数方法的结果高很多。看看「现价隐含了什么」，判断市场期待的增长有没有可能做到。<//>`}`;
}

export function SavedTab({ resolve, onOpen }) {
  const list = useCollection('valuations');
  if (!list.length) return html`<${Empty} icon="scale" title="还没有保存的估值" desc="在「汇总」里点「保存估值」，以后可以对照当时的假设和现在的价格。" />`;
  const rows = list.map(v => { const x = resolve(v); return { ...v, ...x, gap: x.center / x.price - 1 }; });
  const drop = r => { const undo = store.remove('valuations', r.id); toast('已删除估值', { action: '撤销', onAction: undo }); };
  const rename = async r => { const name = await promptBox({ title: '改名', label: '名称', value: r.name }); if (name) store.patch('valuations', r.id, { name }); };
  return html`<${Table} rows=${rows} onRow=${onOpen} sort=${{ key: 'updatedAt', dir: 'desc' }} columns=${[{ key: 'name', label: '估值', sort: true, render: r => html`<button type="button" class="link" onClick=${() => onOpen(r)}>${r.name}</button>` }, { key: 'symbol', label: '标的', render: r => (r.symbol ? html`<${Sym} symbol=${r.symbol} to="company" />` : r.company) }, { key: 'center', label: '每股价值', align: 'r', sort: true, render: r => px(r.center) }, { key: 'price', label: '现价', align: 'r', render: r => px(r.price) }, { key: 'gap', label: '和现价比', align: 'r', sort: true, render: r => gapText(r.center, r.price) }, { key: 'savedCenter', label: '保存时', align: 'r', hideSm: true, render: r => px(r.savedCenter) }, { key: 'updatedAt', label: '保存日期', align: 'r', sort: true, render: r => fmt.date(r.updatedAt) },
    { key: 'x', label: '', align: 'r', render: r => html`<span class="nowrap"><${IconButton} icon="edit" size=${16} label=${`改名 ${r.name}`} onClick=${() => rename(r)} /><${IconButton} icon="trash" size=${16} label=${`删除 ${r.name}`} onClick=${() => drop(r)} /></span>` }]} />`;
}
export const saveValuation = async ({ f, a, over, form, peers }) => { const name = await promptBox({ title: '保存估值', label: '名称', value: `${f.name} ${today()}` }); if (!name) return; store.put('valuations', { id: uid('v'), name, symbol: f.symbol, company: f.name, model: 'mix', inputs: { a: over, form: f.symbol ? null : form }, savedCenter: summary(f, a, peers).center, savedPrice: f.price, updatedAt: Date.now() }); toast('已保存，可在「我的估值」里查看'); };
