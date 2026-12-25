import { html, useMemo } from '../../vendor/preact.js';
import { Button, Empty, Menu, Panel, Sym, Table, useLocal } from '../../ui/kit.js';
import { platform } from '../../core/platform.js';
import { go } from '../../core/router.js';
import { fmt, today } from '../../core/format.js';
import { stringify } from '../../lib/csv.js';
import { FIELDS, fieldOf } from '../../lib/screener-fields.js';
import { complete, describe, relax, show } from '../../lib/screener.js';
import { Move, Pct, Price, addToList, symbolMenu } from '../markets/shared.js';
import { pickFields } from './pick.js';

const FIXED = new Set(['price', 'pct', 'sector']);
const label = f => (f.unit && f.type === 'num' ? `${f.name}（${f.unit}）` : f.name);
const cell = (f, v) => (f.move ? html`<${Move} v=${v} />` : f.type === 'num' ? fmt.num(v, f.dp) : show(f, v));

export function Results({ rows, result, screen, onChange }) {
  const [extra, setExtra] = useLocal('screener.cols', ['cap', 'pe', 'roe', 'r20']);
  const used = [...new Set(screen.groups.flatMap(g => g.rules.filter(complete).map(r => r.field)))];
  const keys = [...new Set([...used, ...extra])].filter(k => !FIXED.has(k) && fieldOf(k));
  // 默认按第一个数值条件排序，条件要求越小越好就从小到大
  const lead = screen.groups.flatMap(g => g.rules).find(r => complete(r) && ['num', 'pct'].includes(fieldOf(r.field).type));
  const sort = lead ? { key: lead.field, dir: ['<=', '<'].includes(lead.op) ? 'asc' : 'desc' } : { key: 'cap', dir: 'desc' };
  const list = useMemo(() => [...result.rows].sort((a, b) => (a[sort.key] - b[sort.key]) * (sort.dir === 'asc' ? 1 : -1) || 0), [result, sort.key, sort.dir]);
  const symbols = list.map(r => r.symbol);
  const exportCsv = () => {
    const cols = ['price', 'pct', 'sector', 'region', ...keys.filter(k => k !== 'region')].map(fieldOf);
    const head = f => (f.type === 'pct' ? `${f.name}%` : label(f));
    const out = list.map(r => ({ 代码: r.symbol, 名称: r.name, ...Object.fromEntries(cols.map(f => [head(f), f.type === 'pct' ? (Number.isFinite(r[f.key]) ? +(r[f.key] * 100).toFixed(f.dp + 1) : '') : f.type === 'num' ? (Number.isFinite(r[f.key]) ? +r[f.key].toFixed(f.dp) : '') : show(f, r[f.key])])) }));
    platform.saveFile(`选股结果-${today()}.csv`, stringify(out, ['代码', '名称', ...cols.map(head)]));
  };
  const actions = html`
    <${Button} size="sm" icon="table" onClick=${() => pickFields({ title: '另外显示哪些列', multi: true, chosen: extra, fields: FIELDS.filter(f => !FIXED.has(f.key)), onPick: setExtra })}>选列<//>
    <${Button} size="sm" icon="star" disabled=${!list.length} onClick=${() => addToList(symbols)}>全部加自选<//>
    <${Button} size="sm" icon="compare" disabled=${list.length < 2} onClick=${() => go('compare', { symbols: symbols.slice(0, 8), tab: 'trend' })}>${list.length > 8 ? '对比前 8 只' : '去对比'}<//>
    <${Button} size="sm" icon="download" disabled=${!list.length} onClick=${exportCsv}>导出 CSV<//>`;
  if (!list.length) {
    const ways = relax(rows, screen).slice(0, 3);
    return html`<${Panel} title="结果" sub="0 只"><${Empty} icon="filter" title="没有股票同时满足这些条件" desc=${ways.length ? '去掉其中一条就有结果：' : '试着放宽数值，或者减少条件。'}
      action=${ways.length > 0 && html`<div class="sc-ways">${ways.map(w => html`<${Button} size="sm" key=${`${w.gi}${w.ri}`} onClick=${() => onChange(w.next)}>去掉「${describe(w.rule)}」，剩 ${w.left} 只<//>`)}</div>`} /><//>`;
  }
  return html`<${Panel} title="结果" sub=${`${list.length} 只，占全部的 ${fmt.pct(list.length / rows.length, 0)}`} actions=${actions}>
    <${Table} rows=${list} rowKey=${r => r.symbol} onRow=${r => go('company', { symbol: r.symbol })} sort=${sort} columns=${[
      { key: 'name', label: '名称', sort: true, render: r => html`<${Sym} symbol=${r.symbol} to="company" sub=${`${r.symbol} ${r.region}`} />` },
      { key: 'price', label: '现价', align: 'r', sort: true, render: r => html`<${Price} symbol=${r.symbol} />` },
      { key: 'pct', label: '涨跌幅', align: 'r', sort: true, render: r => html`<${Pct} symbol=${r.symbol} />` },
      { key: 'sector', label: '行业', sort: true, render: r => html`<span class="nowrap">${r.sector}</span>` },
      ...keys.map(k => { const f = fieldOf(k); return { key: k, label: label(f), align: f.type === 'set' || f.type === 'bool' ? 'c' : 'r', sort: true, render: r => cell(f, r[k]) }; }),
      { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${r.name} 的操作`} items=${symbolMenu(r.symbol)} />` },
    ]} />
  <//>`;
}
