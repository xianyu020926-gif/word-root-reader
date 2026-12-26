import { html, useMemo, useState } from '../../vendor/preact.js';
import { Badge, Button, Check, Field, Input, Note, Panel, Seg, Select, Stats, Table, Textarea, toast } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { decode, parseBars } from '../../lib/csv.js';
import { TYPE_NAME, market } from '../../core/market.js';
import { useCollection } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { fmt } from '../../core/format.js';
import { platform } from '../../core/platform.js';
import { go } from '../../core/router.js';

const TEMPLATE = '日期,开盘,最高,最低,收盘,成交量\n2026-01-05,10.02,10.35,9.98,10.30,1250000\n2026-01-06,10.31,10.48,10.20,10.22,980000\n';
const day = t => new Date(t).toISOString().slice(0, 10);

export function ImportBars() {
  const [text, setText] = useState('');
  const [file, setFile] = useState('');
  const [adjusted, setAdjusted] = useState(false);
  const [over, setOver] = useState(false);
  const read = async f => {
    if (!f) return;
    if (f.size > 20e6) { toast('文件超过 20 MB，请先按年份拆分', { tone: 'warn' }); return; }
    setText(decode(await f.arrayBuffer()));
    setFile(f.name);
  };
  const r = useMemo(() => (text.trim() ? parseBars(text, { adjusted }) : null), [text, adjusted]);
  return html`
    <${Panel} title="选择文件" sub="支持常见行情软件和 Yahoo、Investing 导出的日线 CSV，自动识别中英日文表头与编码。"
      actions=${html`<${Button} size="sm" icon="download" onClick=${() => platform.saveFile('行情模板.csv', TEMPLATE)}>下载模板<//>`}>
      <label class=${`dt-drop ${over ? 'on' : ''}`} onDragOver=${e => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
        onDrop=${e => { e.preventDefault(); setOver(false); read(e.dataTransfer.files[0]); }}>
        <input type="file" accept=".csv,.txt,.tsv,text/csv" onChange=${e => { read(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
        <span><strong>选择 CSV 文件</strong>，或拖到这里${file && html`<br /><small>当前：${file}</small>`}</span>
      </label>
      <${Field} label="也可以直接粘贴"><${Textarea} rows=${4} value=${file ? '' : text} placeholder=${TEMPLATE} onInput=${v => { setFile(''); setText(v); }} class="mono" /><//>
    <//>
    ${r && (r.bars.length ? html`<${Preview} key=${file || 'paste'} r=${r} file=${file} adjusted=${adjusted} setAdjusted=${setAdjusted} hasAdj=${/adj/i.test(text.slice(0, 400))} done=${() => { setText(''); setFile(''); }} />`
      : html`<${Note} tone="warn">没有认出日期和收盘价。请检查第一行是不是表头，或对照模板调整。<//>`)}`;
}

function Preview({ r, file, adjusted, setAdjusted, hasAdj, done }) {
  const mine = useCollection('instruments');
  const guess = /([A-Za-z0-9^][A-Za-z0-9.\-]{1,14})/.exec(file.replace(/\.[a-z]+$/i, ''))?.[1]?.toUpperCase() ?? '';
  const [mode, setMode] = useState('new');
  const [v, set] = useState({ symbol: guess, name: '', type: 'stock', currency: 'CNY' });
  const [target, setTarget] = useState(mine[0]?.symbol);
  const { bars } = r;
  const first = bars[0], last = bars[bars.length - 1];
  const code = v.symbol.trim().toUpperCase();
  const clash = mode === 'new' && code && market.get(code);
  const bad = mode === 'new' ? !code || !v.name.trim() || !!clash || !/^[A-Z0-9.\-=^_]{1,24}$/.test(code) : !target;
  const jumps = bars.filter((b, i) => i && Math.abs(b.c / bars[i - 1].c - 1) > 0.35).length;
  const save = () => {
    const inst = mode === 'new' ? { ...v, symbol: code, name: v.name.trim(), source: 'csv', dp: last.c < 1 ? 4 : 2 } : { ...mine.find(x => x.symbol === target), source: 'csv' };
    delete inst.price;
    delete inst.priceDate;
    market.addCustom(inst, bars);
    toast(`已导入 ${inst.name}，${Math.min(bars.length, 5000)} 根日线`, { action: '看走势', onAction: () => go('chart', { symbol: inst.symbol }) });
    done();
  };
  return html`
    <${Panel} title="检查识别结果" sub=${`${r.format}${r.closeOnly ? '，只有收盘价' : ''}${r.merged ? '，分钟数据已合并成日线' : ''}`}>
      <${Stats} items=${[
        { label: '日线', value: `${fmt.int(bars.length)} 根`, hint: bars.length > 5000 ? '只保留最近 5000 根' : undefined },
        { label: '起止', value: `${day(first.t)}`, hint: `到 ${day(last.t)}` },
        { label: '最新收盘', value: fmt.trim(last.c, 4) },
        { label: '跳过的行', value: r.skipped, hint: r.duplicates ? `其中重复 ${r.duplicates}` : undefined },
      ]} />
      ${jumps > 0 && html`<${Note} tone="warn">有 ${jumps} 天的涨跌超过 35%，可能是没有复权或小数点错位，导入前请看一眼曲线。<//>`}
      ${hasAdj && html`<${Check} checked=${adjusted} onChange=${setAdjusted} label="按 Adj Close 复权" />`}
      <${LineChart} height=${220} x=${bars.map(b => b.t)} xType="date" series=${[{ name: '收盘', values: bars.map(b => b.c), area: true }]} />
      <${Table} rows=${bars.slice(-5).reverse()} rowKey=${b => b.t} columns=${[
        { key: 't', label: '日期', render: b => day(b.t) },
        ...[['o', '开'], ['h', '高'], ['l', '低'], ['c', '收']].map(([key, label]) => ({ key, label, align: 'r', render: b => fmt.trim(b[key], 4) })),
        { key: 'v', label: '量', align: 'r', hideSm: true, render: b => fmt.compact(b.v) },
      ]} />
    <//>
    <${Panel} title="保存为">
      ${mine.length > 0 && html`<${Seg} label="保存方式" value=${mode} onChange=${setMode} items=${[{ id: 'new', label: '新标的' }, { id: 'old', label: '更新已有标的' }]} />`}
      ${mode === 'new' ? html`<div class="form">
        <${Field} label="代码" error=${clash ? `已被「${clash.name}」使用` : ''}><${Input} value=${v.symbol} onInput=${symbol => set({ ...v, symbol })} /><//>
        <${Field} label="名称"><${Input} value=${v.name} onInput=${name => set({ ...v, name })} /><//>
        <${Field} label="类型"><${Select} value=${v.type} onChange=${type => set({ ...v, type })} options=${['stock', 'etf', 'fund', 'bond', 'index', 'fx', 'commodity', 'crypto', 'custom'].map(value => ({ value, label: TYPE_NAME[value] }))} /><//>
        <${Field} label="币种"><${Select} value=${v.currency} onChange=${currency => set({ ...v, currency })} options=${fx.list.map(c => c.code)} /><//>
      </div>` : html`<${Field} label="标的" hint="原有日线会被这次导入的数据替换。"><${Select} value=${target} onChange=${setTarget} options=${mine.map(x => ({ value: x.symbol, label: `${x.name} ${x.symbol}` }))} /><//>`}
      <div class="row"><${Button} kind="primary" disabled=${bad} onClick=${save}>导入 ${fmt.int(Math.min(bars.length, 5000))} 根日线<//>${bad && mode === 'new' && !clash && html`<${Badge}>还差代码或名称<//>`}</div>
    <//>`;
}
