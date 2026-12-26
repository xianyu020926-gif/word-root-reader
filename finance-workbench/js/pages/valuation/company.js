// 自己填公司数据，或让 AI 联网查。
import { html, useState } from '../../vendor/preact.js';
import { Button, Field, Input, NumInput, Note, Select, Switch, openModal } from '../../ui/kit.js';
import { platform, usePlatform } from '../../core/platform.js';
import { missing } from '../../lib/valuation-page.js';

const FIELDS = [['price', '股价', ''], ['shares', '总股本', '亿股'], ['revenue', '最近一年收入', '亿'], ['ebit', '营业利润 EBIT', '亿', '不填时按净利润倒推'], ['netIncome', '净利润', '亿'], ['equity', '净资产', '亿'], ['debt', '有息负债', '亿', '不填按 0'], ['cash', '现金', '亿', '不填按 0'], ['da', '折旧与摊销', '亿', '不填按收入的 4%'], ['capex', '资本开支', '亿', '不填按收入的 5%'], ['dps', '每股分红', '', '一年合计，不填按 0'], ['growth', '近三年收入年均增速', '%', '', true], ['tax', '所得税率', '%', '不填按 25%', true], ['beta', 'Beta', '', '不填按 1']];
const PROMPT = name => `请联网查找上市公司「${name}」最近一个完整财年（或最近四个季度合计）的财务数据和最新股价，用于估值练习。只返回一个 JSON 对象，不要其他文字。查不到的字段填 null，不要猜。金额一律换算成“亿”（报表币种），股本换算成“亿股”，比率用小数。如果股价币种和报表币种不同，把股价和每股分红换算成报表币种。
字段：{"name":"公司简称","currency":"CNY|HKD|USD|JPY|EUR","period":"数据期间","price":股价,"priceDate":"YYYY-MM-DD","shares":总股本,"revenue":收入,"ebit":营业利润,"netIncome":归母净利润,"equity":归母净资产,"debt":有息负债,"cash":现金及等价物,"da":折旧摊销,"capex":资本开支,"dps":近一年每股分红,"growth":近三年收入年均增速,"tax":实际税率,"beta":Beta,"financial":是否银行保险券商(true/false),"sources":[{"title":"","url":""}]}`;

function Form({ value, close }) {
  const { ai, search } = usePlatform();
  const [x, setX] = useState({ currency: 'CNY', ...value }), [state, setState] = useState(''), [info, setInfo] = useState(null), [tried, setTried] = useState(false);
  const set = p => setX(o => ({ ...o, ...p })), lack = missing(x);
  const look = async () => {
    if (!x.name?.trim()) return setState('先写公司名称或代码');
    setState('run');
    try {
      const r = await platform.ai.json(PROMPT(x.name.trim()), { webSearch: true, system: '你负责查找公开财务数据，只使用能查证的来源。' }), clean = {};
      for (const [k] of FIELDS) if (Number.isFinite(r?.[k])) clean[k] = r[k];
      if (!Object.keys(clean).length) throw new Error('没有查到可用的数字');
      set({ ...clean, name: r.name || x.name, currency: ['CNY', 'HKD', 'USD', 'JPY', 'EUR'].includes(r.currency) ? r.currency : x.currency, financial: !!r.financial });
      setInfo({ period: r.period, priceDate: r.priceDate, sources: (r.sources ?? []).filter(s => /^https?:\/\//.test(s?.url)).slice(0, 6) }); setState('');
    } catch (e) { setState(e.message); }
  };
  return html`<form class="stack" onSubmit=${e => { e.preventDefault(); setTried(true); if (!lack.length) close(x); }}>
    <div class="grid g2"><${Field} label="公司名称或代码"><${Input} value=${x.name} onInput=${name => set({ name })} autoFocus /><//><${Field} label="币种"><${Select} value=${x.currency} onChange=${currency => set({ currency })} options=${['CNY', 'HKD', 'USD', 'JPY', 'EUR']} /><//></div>
    ${ai && search && html`<div class="row"><${Button} icon="search" disabled=${state === 'run'} onClick=${look}>${state === 'run' ? '正在查…' : 'AI 联网查数据'}<//><span class="small muted">查到的数字会填在下面，核对后再用。</span></div>`}
    ${state && state !== 'run' && html`<${Note} tone="warn">${state}<//>`}
    ${info && html`<${Note}>${[info.period && `财报期间 ${info.period}`, info.priceDate && `股价日期 ${info.priceDate}`].filter(Boolean).join('，') || '已填入查到的数字'}。AI 查询可能出错，请对照来源核对。${info.sources.length > 0 && html`<span class="va-src">${info.sources.map(s => html`<a key=${s.url} href=${s.url} target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>`)}</span>`}<//>`}
    <div class="va-fields">${FIELDS.map(([k, label, unit, hint, pct]) => html`<${Field} key=${k} label=${label} hint=${hint}><${NumInput} value=${x[k]} pct=${pct} suffix=${unit || undefined} onChange=${v => set({ [k]: v })} /><//>`)}</div>
    <${Switch} checked=${!!x.financial} onChange=${financial => set({ financial })} label="银行、保险或券商（不用现金流折现）" />
    ${tried && lack.length > 0 && html`<${Note} tone="warn">还缺：${lack.join('、')}<//>`}
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">用这些数据估值<//></div></form>`;
}
export const askFacts = (value, done) => openModal(({ close }) => html`<${Form} value=${value ?? {}} close=${close} />`, { title: '自己填公司数据', width: 640, onClose: x => x && done(x) });
