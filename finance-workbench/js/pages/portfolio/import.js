// 导入：选文件或粘贴 → 对应列 → 预览 → 导入。导出与模板也在这里。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { fmt, today, uid } from '../../core/format.js';
import { market } from '../../core/market.js';
import { platform } from '../../core/platform.js';
import { store, useCollection } from '../../core/store.js';
import { decode, parseTransactions, stringify, TRANSACTION_TEMPLATE } from '../../lib/csv.js';
import { canonical, columnsReady, markDuplicates, readColumns, TX_FIELDS } from '../../lib/portfolio-page.js';
import { Button, Field, Icon, Note, Panel, Select, Table, Textarea, cx, toast } from '../../ui/kit.js';
import { newPortfolio } from './edit.js';
import { CCY_OPTIONS, guessKind, KIND_BASE, KIND_OPTIONS, nameOf } from './parts.js';
import { TYPES } from './trade-form.js';

const COLS = [
  ['日期', t => t.date], ['类型', t => TYPES[t.type]], ['代码', t => t.symbol ?? ''], ['数量', t => t.qty ?? ''], ['价格', t => t.price ?? ''], ['费用', t => t.fee ?? ''], ['税费', t => t.tax ?? ''],
  ['币种', t => t.currency], ['金额', t => t.amount ?? ''], ['拆分比例', t => t.ratio ?? ''], ['备注', t => t.note ?? ''],
].map(([label, value]) => ({ key: label, label, value }));
export const toCsv = list => stringify([...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)), COLS, { bom: true });
export async function exportCsv(list) {
  if (!list.length) return toast('没有可以导出的交易', { tone: 'warn' });
  await platform.saveFile(`交易记录-${today()}.csv`, toCsv(list));
}

export function Import({ id, portfolios, onDone }) {
  const existing = useCollection('transactions');
  const [text, setRaw] = useState(''), [edit, setEdit] = useState({}), [skip, setSkip] = useState({}), [kinds, setKinds] = useState({}), [over, setOver] = useState(false);
  const [target, setTarget] = useState(id === 'all' ? portfolios[0]?.id ?? '' : id), pf = portfolios.find(p => p.id === target);
  const [currency, setCurrency] = useState(pf?.currency ?? 'CNY');
  const setText = v => { setRaw(v); setEdit({}); setSkip({}); };
  const read = async file => { if (file) setText(decode(await file.arrayBuffer())); };
  const table = useMemo(() => (text.trim() ? readColumns(text) : null), [text]);
  const cols = { ...table?.cols, ...edit }, ready = table && columnsReady(cols);
  const parsed = useMemo(() => (ready ? parseTransactions(canonical(table.rows, cols), { currency }) : null), [table, edit, currency]);
  const rows = useMemo(() => (parsed ? markDuplicates(parsed.transactions, existing.filter(t => t.portfolioId === target)).map((t, i) => ({ ...t, key: i })) : []), [parsed, existing, target]);
  const on = t => skip[t.key] ?? !t.dup, chosen = rows.filter(on), dups = rows.filter(t => t.dup).length;
  const unknown = [...new Set(chosen.filter(t => t.symbol && !market.get(t.symbol)).map(t => t.symbol))];
  const kindOf = s => kinds[s] ?? guessKind(parsed.names[s]);

  const run = () => {
    let portfolioId = target;
    if (!pf) {
      const made = newPortfolio({ currency });
      store.put('portfolios', made);
      portfolioId = made.id;
    }
    for (const symbol of unknown) {
      const mine = chosen.filter(t => t.symbol === symbol), last = mine.filter(t => t.price > 0).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
      market.addCustom({ symbol, name: parsed.names[symbol] ?? symbol, type: kindOf(symbol), currency: mine[0].currency, ...KIND_BASE(kindOf(symbol)) });
      if (last) market.setManualPrice(symbol, last.price, { date: last.date, source: '导入的成交价' });
    }
    const items = chosen.map(({ key, dup, ...t }) => ({ ...t, id: uid('t'), portfolioId }));
    store.putMany('transactions', items);
    toast(`已导入 ${items.length} 笔交易`, { action: '撤销', onAction: () => store.remove('transactions', items.map(t => t.id)) });
    setText('');
    onDone?.(portfolioId);
  };

  return html`<div class="stack">
    <div class="grid g2 pf-in">
      <label class=${cx('dt-drop pf-drop', over && 'on')} onDragOver=${e => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)} onDrop=${e => { e.preventDefault(); setOver(false); read(e.dataTransfer.files[0]); }}>
        <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" onChange=${e => { read(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
        <${Icon} name="upload" size=${22} /><b>选择或拖入 CSV 文件</b><small>券商导出的成交、资金流水都可以，中文编码会自动识别</small>
      </label>
      <${Textarea} value=${text} onInput=${setText} rows=${7} placeholder="或者把表格内容直接粘贴到这里，第一行是列名" aria-label="粘贴交易记录" />
    </div>
    <div class="row"><${Button} size="sm" icon="download" onClick=${() => platform.saveFile('交易记录模板.csv', `\ufeff${TRANSACTION_TEMPLATE.replace(/^\ufeff/, '')}`)}>下载模板<//><${Button} size="sm" icon="download" onClick=${() => exportCsv(existing.filter(t => id === 'all' || t.portfolioId === id))}>导出现有交易<//>${text && html`<button type="button" class="link" onClick=${() => setText('')}>清空</button>`}</div>
    ${table && html`<${Panel} title="对应列" sub=${table.known ? '已按列名自动对应，不对的可以改。' : '没认出列名，请至少指定日期、代码、数量和价格。'}>
      <div class="pf-map">
        <${Field} label="导入到"><${Select} value=${target} onChange=${setTarget} label="导入到" options=${portfolios.length ? portfolios.map(p => ({ value: p.id, label: p.name })) : [{ value: '', label: '新建「我的组合」' }]} /><//>
        <${Field} label="没写币种时按"><${Select} value=${currency} onChange=${setCurrency} label="默认币种" options=${CCY_OPTIONS} /><//>
        ${TX_FIELDS.map(x => html`<${Field} key=${x.key} label=${x.label} hint=${cols[x.key] >= 0 ? `例：${table.rows[0]?.[cols[x.key]] || '空'}` : ''}><${Select} value=${String(cols[x.key] >= 0 ? cols[x.key] : -1)} onChange=${v => setEdit(e => ({ ...e, [x.key]: +v }))} label=${x.label} options=${[{ value: '-1', label: '（没有）' }, ...table.header.map((h, i) => ({ value: String(i), label: h || `第 ${i + 1} 列` }))]} /><//>`)}
      </div>
    <//>`}
    ${parsed && html`<${Panel} title="预览" sub=${`可导入 ${rows.length} 笔${dups ? `，其中 ${dups} 笔看起来已经录入过，默认不勾选` : ''}${parsed.errors.length ? `；${parsed.errors.length} 行无法识别` : ''}`}
      actions=${html`<${Button} kind="primary" disabled=${!chosen.length} onClick=${run}>导入 ${chosen.length} 笔<//>`}>
      ${parsed.errors.length > 0 && html`<${Note} tone="warn">${parsed.errors.slice(0, 5).map(e => html`<div key=${e.line}>第 ${e.line} 行：${e.reason}</div>`)}${parsed.errors.length > 5 && html`<div>还有 ${parsed.errors.length - 5} 行</div>`}<//>`}
      ${unknown.length > 0 && html`<div class="pf-new"><p class="small">${unknown.length} 个代码不在行情库，会建立为自定义标的，价格先用最近的成交价：</p><div class="pf-map">${unknown.slice(0, 40).map(s => html`<${Field} key=${s} label=${`${s} ${parsed.names[s] ?? ''}`}><${Select} value=${kindOf(s)} onChange=${v => setKinds(k => ({ ...k, [s]: v }))} options=${KIND_OPTIONS} label=${`${s} 的类型`} /><//>`)}</div></div>`}
      <${Table} rows=${rows} rowKey=${t => t.key} empty="没有识别出交易" columns=${[
        { key: 'on', label: '', width: 34, render: t => html`<label class="check pf-pick"><input type="checkbox" checked=${on(t)} aria-label="导入这一笔" onChange=${e => { const v = e.currentTarget.checked; setSkip(s => ({ ...s, [t.key]: v })); }} /></label>` },
        { key: 'date', label: '日期', sort: true }, { key: 'type', label: '类型', render: t => TYPES[t.type] },
        { key: 'symbol', label: '标的', render: t => (t.symbol ? parsed.names[t.symbol] ?? nameOf(t.symbol) : '现金') },
        { key: 'qty', label: '数量', align: 'r', render: t => (t.ratio ? `×${fmt.trim(t.ratio)}` : t.qty ? fmt.trim(t.qty) : '') }, { key: 'price', label: '价格', align: 'r', render: t => (t.price ? fmt.trim(t.price) : '') },
        { key: 'fee', label: '费税', align: 'r', hideSm: true, render: t => ((t.fee || 0) + (t.tax || 0) ? fmt.num((t.fee || 0) + (t.tax || 0), 2) : '') }, { key: 'amount', label: '金额', align: 'r', hideSm: true, render: t => (t.amount ? fmt.money(t.amount, t.currency) : '') },
        { key: 'state', label: '状态', render: t => (t.dup ? html`<span class="muted">已录入过</span>` : '新增') },
      ]} />
    <//>`}
  </div>`;
}
