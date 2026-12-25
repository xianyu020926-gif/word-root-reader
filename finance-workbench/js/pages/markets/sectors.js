import { html, useMemo, useState } from '../../vendor/preact.js';
import { Change, Icon, Panel, Table, Sym } from '../../ui/kit.js';
import { BarChart, Scatter } from '../../charts/basic.js';
import { rotation, sectorStats } from '../../lib/markets.js';
import { market, useTick } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { useBoard } from './data.js';
import { useFilter } from './overview.js';
import { SortHead } from './shared.js';

const COLOR = { 领先: 'var(--c1)', 改善: 'var(--c5)', 转弱: 'var(--c4)', 落后: 'var(--c-rest)' };

export function Sectors() {
  const f = useFilter();
  const rows = useBoard(f.region);
  const list = useMemo(() => sectorStats(rows, f.period), [rows, f.period]);
  return html`${f.bar}
    <div class="grid g2">
      <${Panel} title="板块涨跌" sub=${`${f.name}平均涨幅`}>
        <${BarChart} horizontal signed fmt=${v => fmt.pct(v)} items=${list.map(s => ({ label: s.sector, value: s.avg, hint: `${s.n} 只，${fmt.pct(s.up, 0)} 上涨` }))} />
      <//>
      <${Rotation} rows=${rows} />
    </div>
    <${SectorTable} list=${list} period=${f.period} name=${f.name} />`;
}

function Rotation({ rows }) {
  const tick = useTick(60000);
  const [pick, setPick] = useState(null);
  const members = rows.map(r => r.symbol).join();
  const points = useMemo(() => {
    const by = new Map();
    for (const r of rows) by.set(r.sector, [...(by.get(r.sector) ?? []), market.closes(r.symbol, 60).c]);
    return rotation([...by].map(([name, closes]) => ({ name, closes })));
  }, [members, tick]);
  const cur = points.find(p => p.name === pick);
  const pct = v => `${fmt.signed(v * 100, 1)}`;
  return html`<${Panel} title="板块轮动" sub=${cur ? `${cur.name}：${cur.quadrant}，折线是近 5 周的轨迹` : '点一个板块看它近 5 周的轨迹'}>
    <${Scatter} height=${430} labels points=${points.map(p => ({ x: p.x, y: p.y, label: p.name, group: p.quadrant, color: COLOR[p.quadrant] }))} line=${cur?.trail ?? []} lineName="近 5 周"
      xFmt=${pct} yFmt=${pct} xLabel="20 日相对强弱（百分点）" yLabel="相对强弱 10 日变化（百分点）" onPoint=${p => setPick(p.label === pick ? null : p.label)} />
    <p class="small muted">横轴：20 日平均涨幅减全市场平均。右上领先，右下转弱，左下落后，左上改善。</p>
  <//>`;
}

function SectorTable({ list, period, name }) {
  const [open, setOpen] = useState(null);
  const [order, setOrder] = useState({ key: 'avg', dir: 'desc' });
  const rows = useMemo(() => {
    const k = order.dir === 'asc' ? 1 : -1;
    const sorted = [...list].sort((a, b) => (typeof a[order.key] === 'string' ? a[order.key].localeCompare(b[order.key], 'zh-CN') : (Number.isFinite(a[order.key]) ? a[order.key] : -Infinity * k) - (Number.isFinite(b[order.key]) ? b[order.key] : -Infinity * k)) * k);
    return sorted.flatMap(s => [s, ...(open === s.sector ? s.list.map(r => ({ ...r, child: true })) : [])]);
  }, [list, order, open]);
  const col = (key, label, align, show, child, extra) => ({
    key, align, ...extra, render: r => (r.child ? child(r) : show(r)),
    label: html`<${SortHead} label=${label} on=${order.key === key} dir=${order.dir} onClick=${() => setOrder(o => ({ key, dir: o.key === key && o.dir === 'desc' ? 'asc' : 'desc' }))} />`,
  });
  const yi = v => `${fmt.num(v, 0)} 亿`;
  return html`<${Panel} title="板块明细" sub=${`${name}，点一行展开成分股`}>
    <${Table} class="mk-sec" rows=${rows} rowKey=${r => (r.child ? r.symbol : r.sector)} onRow=${r => !r.child && setOpen(open === r.sector ? null : r.sector)} columns=${[
      col('sector', '板块', 'l', r => html`<button type="button" class="mk-exp" aria-expanded=${open === r.sector} onClick=${() => setOpen(open === r.sector ? null : r.sector)}><${Icon} name=${open === r.sector ? 'down' : 'right'} size=${14} />${r.sector}<small>${r.n} 只</small></button>`, r => html`<span class="mk-child"><${Sym} symbol=${r.symbol} /></span>`),
      col('avg', '平均涨幅', 'r', r => html`<${Change} plain pct=${r.avg} />`, r => html`<${Change} plain pct=${r.chg[period]} />`),
      col('capAvg', '市值加权', 'r', r => html`<${Change} plain pct=${r.capAvg} />`, () => ''),
      col('up', '上涨占比', 'r', r => fmt.pct(r.up, 0), () => ''),
      col('pe', '平均市盈率', 'r', r => fmt.num(r.pe, 1), r => fmt.num(r.pe, 1)),
      col('cap', '总市值', 'r', r => yi(r.cap), r => yi(r.cap)),
      { key: 'lead', label: '领涨股', hideSm: true, render: r => (r.child ? '' : html`<span class="nowrap">${r.leader?.name} <${Change} plain pct=${r.leader?.chg[period]} /></span>`) },
    ]} />
    <p class="small muted">平均市盈率是板块总市值除以总利润，不受个别亏损股影响。市值按参考汇率折成人民币。</p>
  <//>`;
}
