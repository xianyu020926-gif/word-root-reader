// 多因子打分：每个因子换成 0–100 的百分位，按权重加权平均后排名。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Check, Disclosure, Empty, IconButton, Menu, Panel, Seg, Select, Slider, Sym, Table, useLocal } from '../../ui/kit.js';
import { colorAt } from '../../charts/basic.js';
import { platform } from '../../core/platform.js';
import { go } from '../../core/router.js';
import { fmt, today } from '../../core/format.js';
import { stringify } from '../../lib/csv.js';
import { fieldOf } from '../../lib/screener-fields.js';
import { FACTOR_SETS, SCORABLE, scoreRows, show } from '../../lib/screener.js';
import { addToList, symbolMenu } from '../markets/shared.js';
import { pickFields } from './pick.js';

const DIR = [{ id: 'high', label: '越高越好' }, { id: 'low', label: '越低越好' }];
const MAX = 8;

export function Factors({ rows, picked }) {
  const [saved, setFactors] = useLocal('screener.factors', FACTOR_SETS[0].factors);
  const [neutral, setNeutral] = useLocal('screener.neutral', false);
  const [pool, setPool] = useLocal('screener.pool', 'all');
  const factors = (Array.isArray(saved) ? saved : []).filter(f => fieldOf(f?.key)).slice(0, MAX);
  const base = pool === 'all' ? rows : picked;
  const list = useMemo(() => scoreRows(base, factors, { neutral }), [base, saved, neutral]);
  const set = (i, patch) => setFactors(factors.map((f, k) => (k === i ? { ...f, ...patch } : f)));
  const preset = FACTOR_SETS.find(s => JSON.stringify(s.factors) === JSON.stringify(factors));
  const add = () => pickFields({
    title: '添加因子', fields: SCORABLE.filter(f => !factors.some(x => x.key === f.key)),
    onPick: key => setFactors([...factors, { key, dir: ['<=', '<'].includes(fieldOf(key).def[0]) ? 'low' : 'high', weight: 2 }]),
  });
  const top = list.filter(r => Number.isFinite(r.score));
  const exportCsv = () => platform.saveFile(`多因子打分-${today()}.csv`, stringify(top.map((r, i) => ({ 排名: i + 1, 代码: r.symbol, 名称: r.name, 行业: r.sector, 总分: +r.score.toFixed(1), ...Object.fromEntries(r.parts.map(p => [`${fieldOf(p.key).name}百分位`, Number.isFinite(p.score) ? +p.score.toFixed(1) : ''])) })), ['排名', '代码', '名称', '行业', '总分', ...factors.filter(f => f.weight > 0).map(f => `${fieldOf(f.key).name}百分位`)]));
  return html`<div class="grid sc-score">
    <${Panel} title="因子" sub="权重是相对大小">
      <${Seg} label="预设" value=${preset?.id} onChange=${id => setFactors(FACTOR_SETS.find(s => s.id === id).factors)} items=${FACTOR_SETS.map(s => ({ id: s.id, label: s.name }))} />
      <ul class="sc-factors">${factors.map((f, i) => html`<li key=${f.key}>
        <div><i style=${`background:${colorAt(i)}`}></i><strong title=${fieldOf(f.key).hint}>${fieldOf(f.key).name}</strong><${IconButton} icon="x" size=${15} label=${`去掉因子 ${fieldOf(f.key).name}`} onClick=${() => setFactors(factors.filter((_, k) => k !== i))} /></div>
        <div><${Select} label="方向" value=${f.dir} onChange=${dir => set(i, { dir })} options=${DIR.map(d => ({ value: d.id, label: d.label }))} /><${Slider} label=${`${fieldOf(f.key).name}的权重`} value=${f.weight} min=${0} max=${5} step=${0.5} onChange=${weight => set(i, { weight })} fmt=${v => fmt.trim(v, 1)} /></div>
      </li>`)}</ul>
      <div class="row"><${Button} size="sm" icon="plus" disabled=${factors.length >= MAX} onClick=${add}>添加因子<//></div>
      <${Check} checked=${neutral} onChange=${setNeutral} label="行业中性（和同行业比）" />
      <${Seg} label="范围" value=${pool} onChange=${setPool} items=${[{ id: 'all', label: `全部 ${rows.length} 只` }, { id: 'picked', label: `筛选结果 ${picked.length} 只` }]} />
      <${Disclosure} title="怎么算的"><p class="small muted">每个因子先换成 0 到 100 的百分位，"越低越好"的反过来，再按权重加权平均。行业中性时，先用各股数值减去所在行业的平均值。缺数据的因子不计，权重分给其余因子；有数据的权重不到一半就不给分。分数只说明在这批股票里的相对位置。</p><//>
    <//>
    <${Panel} title="排名" sub=${`${top.length} 只有分数`} actions=${html`<${Button} size="sm" icon="star" disabled=${!top.length} onClick=${() => addToList(top.slice(0, 10).map(r => r.symbol), '多因子前十')}>前 10 名加自选<//><${Button} size="sm" icon="compare" disabled=${top.length < 2} onClick=${() => go('compare', { symbols: top.slice(0, 8).map(r => r.symbol), tab: 'trend' })}>对比前 8 名<//><${Button} size="sm" icon="download" disabled=${!top.length} onClick=${exportCsv}>导出 CSV<//>`}>
      ${!top.length ? html`<${Empty} icon="filter" title=${factors.length ? '算不出分数' : '还没有因子'} desc=${factors.length ? '范围里没有股票，或者所有权重都是 0。' : '选一套预设，或者自己添加。'} />`
        : html`<${Table} rows=${top.map((r, i) => ({ ...r, rank: i + 1 }))} rowKey=${r => r.symbol} max=${60} onRow=${r => go('company', { symbol: r.symbol })} columns=${[
          { key: 'name', label: '名称', render: r => html`<span class="sc-name"><b class="tnum">${r.rank}</b><${Sym} symbol=${r.symbol} to="company" sub=${`${r.symbol} ${r.sector}`} /></span>` },
          { key: 'score', label: '总分', align: 'r', sort: true, render: r => html`<strong>${fmt.num(r.score, 1)}</strong>` },
          { key: 'parts', label: '各因子贡献', render: r => html`<span class="sc-bar" title=${r.parts.map(p => `${fieldOf(p.key).name} ${fmt.num(p.add, 1)}`).join('，')}>${r.parts.map(p => html`<i key=${p.key} style=${`width:${p.add}%;background:${colorAt(factors.findIndex(f => f.key === p.key))}`}></i>`)}</span>` },
          ...factors.map(f => ({ key: f.key, label: fieldOf(f.key).name, align: 'r', sort: true, render: r => html`${show(fieldOf(f.key), r[f.key])}<small class="sc-rank">${fmt.num(r.parts.find(p => p.key === f.key)?.score, 0)}</small>` })),
          { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${r.name} 的操作`} items=${symbolMenu(r.symbol)} />` },
        ]} /><p class="small muted">因子列里，前面是原始数值，后面小字是换算后的百分位。</p>`}
    <//>
  </div>`;
}
