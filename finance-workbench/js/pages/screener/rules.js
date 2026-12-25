// 方案列表和条件编辑器。右侧两列是漏斗：每条单独符合多少只，依次用到这一条后还剩多少只。
import { html } from '../../vendor/preact.js';
import { Button, IconButton, Menu, NumInput, Panel, Seg, Select, promptBox, toast } from '../../ui/kit.js';
import { usePlatform } from '../../core/platform.js';
import { store, useCollection } from '../../core/store.js';
import { SECTORS } from '../../core/market.js';
import { FIELDS, fieldOf } from '../../lib/screener-fields.js';
import { SCHEMES } from '../../lib/screener-schemes.js';
import { OP, complete, describeScreen, emptyScreen, newRule, opsOf, readScreen } from '../../lib/screener.js';
import { describeRules, pickFields, pickOptions } from './pick.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function Schemes({ screen, active, onApply }) {
  const { ai } = usePlatform();
  const mine = useCollection('screens');
  const own = mine.find(s => s.id === active), built = SCHEMES.find(s => s.id === active);
  const changed = own ? !same(readScreen(own.rules).screen, screen) : built ? !same(built.screen, screen) : true;
  const saveAs = async () => {
    const name = await promptBox({ title: '保存方案', label: '方案名称', value: own ? own.name : built && changed ? `${built.name}（改）` : '', placeholder: '如：便宜的好公司' });
    if (!name) return;
    onApply(screen, store.put('screens', { name, rules: screen }).id);
    toast(`已保存方案「${name}」`);
  };
  const remove = s => { const undo = store.remove('screens', s.id); toast(`已删除方案「${s.name}」`, { action: '撤销', onAction: undo }); };
  const rename = async s => { const name = await promptBox({ title: '重命名方案', label: '方案名称', value: s.name }); if (name) store.patch('screens', s.id, { name }); };
  const ready = screen.groups.some(g => g.rules.some(complete));
  return html`<${Panel} title="方案" sub=${own ? `${own.name}${changed ? '（改过，还没保存）' : ''}` : built ? `${built.name}：${built.logic}${changed ? '（改过）' : ''}` : '自己写的条件'}
    actions=${html`${ai && html`<${Button} size="sm" icon="spark" onClick=${() => describeRules(s => onApply(s, ''))}>用一句话描述<//>`}
      ${own && changed && html`<${Button} size="sm" onClick=${() => { store.patch('screens', own.id, { rules: screen }); toast('方案已更新'); }}>更新方案<//>`}
      <${Button} size="sm" icon="plus" disabled=${!ready} onClick=${saveAs}>${own ? '另存一份' : '保存为我的方案'}<//>`}>
    ${mine.length > 0 && html`<div class="sc-schemes"><span class="small muted">我的</span>${mine.map(s => html`<span key=${s.id} class="sc-own"><button type="button" aria-pressed=${s.id === active} title=${describeScreen(readScreen(s.rules).screen)} onClick=${() => onApply(readScreen(s.rules).screen, s.id)}>${s.name}</button><${Menu} label=${`方案「${s.name}」的操作`} items=${[{ label: '重命名', icon: 'edit', onClick: () => rename(s) }, { label: '删除', icon: 'trash', danger: true, onClick: () => remove(s) }]} /></span>`)}</div>`}
    <div class="sc-schemes"><span class="small muted">内置</span>${SCHEMES.map(s => html`<button type="button" key=${s.id} aria-pressed=${s.id === active} title=${s.logic} onClick=${() => onApply(s.screen, s.id)}>${s.name}</button>`)}</div>
  <//>`;
}

const JOIN = [{ id: 'and', label: '全部满足' }, { id: 'or', label: '满足任一' }];
const OPTIONS = FIELDS.map(f => ({ value: f.key, label: `${f.cat}：${f.name}` }));

export function Builder({ screen, steps, total, onChange }) {
  const setGroup = (gi, patch) => onChange({ ...screen, groups: screen.groups.map((g, i) => (i === gi ? { ...g, ...patch } : g)) });
  const setRule = (gi, ri, rule) => setGroup(gi, { rules: screen.groups[gi].rules.map((r, i) => (i === ri ? rule : r)) });
  const dropGroup = gi => onChange(screen.groups.length > 1 ? { ...screen, groups: screen.groups.filter((_, i) => i !== gi) } : emptyScreen());
  const dropRule = (gi, ri) => (screen.groups.length > 1 && screen.groups[gi].rules.length === 1 ? dropGroup(gi) : setGroup(gi, { rules: screen.groups[gi].rules.filter((_, i) => i !== ri) }));
  const add = gi => pickFields({ title: '添加条件', onPick: key => setGroup(gi, { rules: [...screen.groups[gi].rules, newRule(key)] }) });
  const many = screen.groups.length > 1, any = screen.groups.some(g => g.rules.length);
  return html`<${Panel} title="条件" sub=${`全部股票 ${total} 只`} actions=${html`
      ${many && html`<${Seg} label="各组之间" value=${screen.join} onChange=${join => onChange({ ...screen, join })} items=${[{ id: 'and', label: '各组都要满足' }, { id: 'or', label: '满足一组即可' }]} />`}
      ${any && html`<${Button} size="sm" kind="ghost" onClick=${() => onChange(emptyScreen())}>清空<//>`}`}>
    ${screen.groups.map((g, gi) => html`<div class=${`sc-group${many ? ' many' : ''}`} key=${gi}>
      ${(g.rules.length > 1 || many) && html`<div class="sc-join">${many && html`<h3>第 ${gi + 1} 组</h3>`}${g.rules.length > 1 && html`<${Seg} label="组内条件" value=${g.join} onChange=${join => setGroup(gi, { join })} items=${JOIN} />`}${many && html`<${Button} size="sm" kind="ghost" onClick=${() => dropGroup(gi)}>删除这组<//>`}</div>`}
      ${g.rules.length > 0 && gi === 0 && html`<div class="sc-rule sc-head" aria-hidden="true"><span>条件</span><span></span><span></span><span class="num">单独符合</span><span class="num">依次剩下</span><span></span></div>`}
      ${g.rules.map((r, ri) => html`<${Rule} key=${`${ri}${r.field}`} rule=${r} total=${total} step=${steps.find(s => s.gi === gi && s.ri === ri)} onChange=${x => setRule(gi, ri, x)} onRemove=${() => dropRule(gi, ri)} />`)}
      <div class="row"><${Button} size="sm" icon="plus" onClick=${() => add(gi)}>添加条件<//>${gi === screen.groups.length - 1 && any && html`<${Button} size="sm" kind="ghost" onClick=${() => onChange({ ...screen, groups: [...screen.groups, { join: 'or', rules: [newRule('pe'), newRule('pb')] }] })}>再加一组<//>`}</div>
    </div>`)}
  <//>`;
}

function Rule({ rule, step, total, onChange, onRemove }) {
  const f = fieldOf(rule.field);
  const setOp = op => {
    const was = rule.op === 'between', pair = [].concat(rule.value);
    onChange({ ...rule, op, value: op === 'between' && !was ? [pair[0], f.type === 'pct' ? +(pair[0] + 0.1).toFixed(4) : pair[0] * 2] : was && op !== 'between' ? pair[0] : rule.value });
  };
  const num = (value, set, label) => html`<${NumInput} label=${label} value=${value} onChange=${set} pct=${f.type === 'pct'} suffix=${f.type === 'pct' ? '%' : f.unit} />`;
  const n = v => (Number.isFinite(v) ? `${v} 只` : '—');
  return html`<div class="sc-rule">
    <span title=${f.hint}><${Select} label="字段" value=${rule.field} onChange=${key => onChange(newRule(key))} options=${OPTIONS} /></span>
    ${f.type === 'bool' ? html`<span></span>` : html`<${Select} label="比较方式" value=${rule.op} onChange=${setOp} options=${opsOf(f).map(o => ({ value: o, label: OP[o] }))} />`}
    <div class="sc-value">${f.type === 'set' ? html`<${Button} class="sc-set" onClick=${() => pickOptions({ title: f.name, options: f.options ?? SECTORS, chosen: rule.value, onPick: value => onChange({ ...rule, value }) })}>${rule.value.length ? rule.value.join('、') : `选择${f.name}`}<//>`
      : f.type === 'bool' ? html`<${Seg} label=${f.name} value=${rule.value ? 'y' : 'n'} onChange=${v => onChange({ ...rule, value: v === 'y' })} items=${[{ id: 'y', label: '是' }, { id: 'n', label: '否' }]} />`
      : rule.op === 'between' ? html`${num(rule.value[0], v => onChange({ ...rule, value: [v, rule.value[1]] }), '下限')}<span>到</span>${num(rule.value[1], v => onChange({ ...rule, value: [rule.value[0], v] }), '上限')}` : num(rule.value, value => onChange({ ...rule, value }), f.name)}</div>
    <span class="num sc-n" data-l="单独符合">${n(step?.alone)}</span>
    <span class="num sc-n sc-left" data-l="依次剩下" style=${`--p:${Number.isFinite(step?.left) ? (step.left / total) * 100 : 0}%`}>${n(step?.left)}</span>
    <${IconButton} icon="x" label=${`删除条件 ${f.name}`} onClick=${onRemove} />
  </div>`;
}
