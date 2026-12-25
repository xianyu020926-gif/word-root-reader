// 股票、ETF、外汇、商品、加密资产列表，和真实历史样本列表。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Input, Loading, Menu, Panel, Seg, Select, Sym, Table, useLocal } from '../../ui/kit.js';
import { Sparkline } from '../../charts/basic.js';
import { rowMetrics } from '../../lib/watchlist.js';
import { perf } from '../../lib/perf.js';
import { REGION, baseline } from '../../lib/markets.js';
import { SECTORS, market, useHistory, useTick } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { ALL, REGIONS } from './data.js';
import { Move, Pct, Price, symbolMenu, useChunks } from './shared.js';

const TITLE = { stock: '股票', etf: 'ETF', fx: '外汇', commodity: '商品', crypto: '加密资产' };
const EXTRA = { stock: ['amount', 'cap', 'pe', 'pb', 'dy'], etf: ['amount'], fx: [], commodity: ['volRatio'], crypto: ['amount', 'volRatio'] };

export function Instruments({ type }) {
  const slow = useTick(60000), quick = useTick(5000);
  const [q, setQ] = useState('');
  const [region, setRegion] = useLocal('markets.stockRegion', ALL);
  const [sector, setSector] = useState('');
  const base = useMemo(() => market.list({ type, source: 'sim' }).map(i => {
    const bars = market.bars(i.symbol, '1d', { count: 400 }), b = baseline(bars), f = type === 'stock' ? market.fundamentals(i.symbol) : null;
    return { symbol: i.symbol, name: i.name, en: i.en, desc: i.desc, sector: i.sector, currency: i.currency, ...rowMetrics(bars, market.elapsed(i.symbol)), d60: b.from.d60, vol20: b.vol20, pe: f?.pe, pb: f?.pb, dy: f?.dividendYield, shares: f?.shares, k: fx.rate(i.currency, 'CNY') };
  }), [type, slow]);
  const live = useMemo(() => base.map(r => {
    const x = market.quote(r.symbol);
    return { ...r, price: x.price, pct: x.pct, r60: x.price / r.d60 - 1, amount: (x.turnover * r.k) / 1e8, cap: r.shares ? x.price * r.shares * r.k : NaN };
  }), [base, quick]);
  const s = q.trim().toLowerCase();
  const rows = live.filter(r => (type !== 'stock' || ((region === ALL || REGION[r.currency] === region) && (!sector || r.sector === sector)))
    && (!s || [r.symbol, r.name, r.en, r.sector, r.desc].some(x => x?.toLowerCase().includes(s))));
  const num = (key, label, dp, unit = '') => ({ key, label, align: 'r', sort: true, render: r => (Number.isFinite(r[key]) ? fmt.num(r[key], dp) + unit : '—') });
  const pct = (key, label) => ({ key, label, align: 'r', sort: true, render: r => html`<${Move} v=${r[key]} />` });
  const extra = {
    amount: num('amount', '成交额（亿元）', 1), cap: num('cap', '市值（亿元）', 0), pe: num('pe', '市盈率', 1), pb: num('pb', '市净率', 2), volRatio: num('volRatio', '量比', 2),
    dy: { key: 'dy', label: '股息率', align: 'r', sort: true, render: r => fmt.pct(r.dy) },
  };
  const sub = r => (type === 'stock' ? `${r.symbol} ${r.sector}` : type === 'fx' ? r.symbol : `${r.symbol} ${r.desc}`);
  return html`<${Panel} title=${TITLE[type]} sub=${`${rows.length} 个${type === 'stock' || type === 'etf' || type === 'crypto' ? '，市值和成交额折成人民币' : ''}`} actions=${html`
      ${type === 'stock' && html`<${Seg} label="市场" value=${region} onChange=${setRegion} items=${[ALL, ...REGIONS.filter(x => x !== ALL)]} /><${Select} label="行业" value=${sector} onChange=${setSector} options=${[{ value: '', label: '全部行业' }, ...SECTORS]} />`}
      <${Input} class="mk-find" label="查找" value=${q} onInput=${setQ} placeholder="代码、名称或行业" />`}>
    <${Table} rows=${rows} rowKey=${r => r.symbol} onRow=${r => go('chart', { symbol: r.symbol })} sort=${{ key: 'pct', dir: 'desc' }} empty="没有符合条件的标的" columns=${[
      { key: 'name', label: '名称', sort: true, render: r => html`<${Sym} symbol=${r.symbol} sub=${sub(r)} />` },
      { key: 'price', label: '现价', align: 'r', sort: true, render: r => html`<${Price} symbol=${r.symbol} />` },
      { key: 'pct', label: '涨跌幅', align: 'r', sort: true, render: r => html`<${Pct} symbol=${r.symbol} />` },
      { key: 'spark', label: '近 30 日', render: r => html`<${Sparkline} values=${r.spark} />` },
      pct('r5', '5 日'), pct('r20', '20 日'), pct('r60', '60 日'), pct('ytd', '今年'),
      { key: 'pos52', label: '52 周位置', align: 'r', sort: true, render: r => html`<span class="mk-pos" title=${`52 周 ${fmt.price(r.symbol, r.low52)} 到 ${fmt.price(r.symbol, r.high52)}`}><i><b style=${`left:${r.pos52 * 100}%`}></b></i>${fmt.pct(r.pos52, 0)}</span>` },
      { key: 'vol20', label: '20 日波动率', align: 'r', sort: true, render: r => fmt.pct(r.vol20, 1) },
      ...EXTRA[type].map(k => extra[k]),
      { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${r.name} 的操作`} items=${symbolMenu(r.symbol)} />` },
    ]} />
  <//>`;
}

/* ---------- 真实历史 ---------- */
const KIND = { index: '指数', stock: '股票', etf: 'ETF', fx: '外汇', commodity: '商品' };
export function HistoryTable() {
  const ready = useHistory();
  const [kind, setKind] = useLocal('markets.kind', ALL);
  const [q, setQ] = useState('');
  const list = useMemo(() => (ready ? market.list({ type: 'history' }) : null), [ready]);
  const { done, progress, out } = useChunks(list, i => {
    const b = market.bars(i.symbol).filter(x => x.c > 0), c = b.map(x => x.c), p = perf(c, b.map(x => x.t)), step = Math.max(1, Math.floor(c.length / 90)), asset = i.symbol !== 'H.VIX';
    return { symbol: i.symbol, name: i.name, kind: i.kind, from: i.from, to: i.to, ohlc: i.ohlc, origin: i.origin, license: i.license, last: c[c.length - 1], cagr: asset ? p.cagr : NaN, vol: p.vol, dd: asset ? p.maxDD : NaN, spark: c.filter((_, k) => k % step === 0) };
  }, [list]);
  if (!done) return html`<${Loading} label="正在载入历史样本" progress=${progress} />`;
  const s = q.trim().toLowerCase();
  const rows = out.filter(r => (kind === ALL || KIND[r.kind] === kind) && (!s || `${r.symbol} ${r.name}`.toLowerCase().includes(s)));
  const pct = (key, label, dp = 1) => ({ key, label, align: 'r', sort: true, render: r => (key === 'cagr' ? html`<${Move} v=${r.cagr} />` : fmt.pct(r[key], dp)) });
  return html`<${Panel} title="真实历史" sub=${`${rows.length} 条序列，可以在 K 线、对比、回测里使用`} actions=${html`<${Seg} label="类别" value=${kind} onChange=${setKind} items=${[ALL, ...Object.values(KIND)]} /><${Input} class="mk-find" label="查找" value=${q} onInput=${setQ} placeholder="代码或名称" />`}>
    <${Table} rows=${rows} rowKey=${r => r.symbol} onRow=${r => go('chart', { symbol: r.symbol })} empty="没有符合条件的序列" columns=${[
      { key: 'name', label: '名称', sort: true, render: r => html`<${Sym} symbol=${r.symbol} />` },
      { key: 'kind', label: '类别', sort: true, hideSm: true, render: r => KIND[r.kind] },
      { key: 'spark', label: '全程走势', render: r => html`<${Sparkline} values=${r.spark} width=${120} />` },
      { key: 'from', label: '开始', align: 'r', sort: true }, { key: 'to', label: '结束', align: 'r', sort: true },
      { key: 'last', label: '末值', align: 'r', render: r => fmt.price(r.symbol, r.last) },
      pct('cagr', '年化收益'), pct('vol', '年化波动'), pct('dd', '最大回撤'),
      { key: 'ohlc', label: '数据', hideSm: true, render: r => html`<small class="muted nowrap" title=${`${r.origin}，${r.license}`}>${r.ohlc ? '开高低收' : '只有收盘'}</small>` },
      { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${r.name} 的操作`} items=${symbolMenu(r.symbol)} />` },
    ]} />
    <p class="small muted">数据取自开源软件包附带的数据集：${[...new Set(rows.map(r => `${r.origin}（${r.license}）`))].join('；')}。</p>
  <//>`;
}
