// 偏好设置：每次改动立即生效并保存。
import { html, useState } from '../vendor/preact.js';
import { Button, Change, Disclosure, Field, Input, KV, Note, NumInput, Page, Panel, Seg, Select, Table, confirmBox, openModal, toast } from '../ui/kit.js';
import { store, useCollection, useDoc } from '../core/store.js';
import { market } from '../core/market.js';
import { fx } from '../core/fx.js';
import { FEE_PRESETS, feePreset } from '../core/fees.js';
import { SHORTCUTS } from '../core/shortcuts.js';
import { platform, usePlatform } from '../core/platform.js';
import { fmt, today } from '../core/format.js';
import { go } from '../core/router.js';

export default function Prefs() {
  const [prefs, set] = useDoc('prefs', { theme: 'auto', updown: 'cn', density: 'normal', currency: 'CNY', benchmark: 'IDX300' });
  return html`<${Page} title="偏好设置" desc="改动立即生效，并随你的数据一起保存。">
    <div class="grid g2">
      <${Panel} title="外观">
        <div class="stack">
          <${Field} label="主题"><${Seg} items=${[{ id: 'auto', label: '跟随系统' }, { id: 'light', label: '浅色' }, { id: 'dark', label: '深色' }]} value=${prefs.theme} onChange=${theme => set({ theme })} /><//>
          <${Field} label="涨跌颜色"><${Seg} items=${[{ id: 'cn', label: '红涨绿跌' }, { id: 'us', label: '绿涨红跌' }]} value=${prefs.updown} onChange=${updown => set({ updown })} /><//>
          <p class="row"><${Change} pct=${0.0128} /><${Change} pct=${-0.0094} /></p>
          <${Field} label="表格与控件密度"><${Seg} items=${[{ id: 'normal', label: '标准' }, { id: 'compact', label: '紧凑' }]} value=${prefs.density} onChange=${density => set({ density })} /><//>
        </div>
      <//>
      <${Panel} title="计价">
        <div class="stack">
          <${Field} label="本位币" hint="总资产、收支和组合合计都折算成它。"><${Select} value=${prefs.currency} onChange=${currency => set({ currency })} options=${fx.list.map(c => ({ value: c.code, label: `${c.code} ${c.name}` }))} /><//>
          <${Field} label="默认业绩基准" hint="新建组合时使用。"><${Select} value=${prefs.benchmark} onChange=${benchmark => set({ benchmark })} options=${market.list({ type: 'index' }).map(i => ({ value: i.symbol, label: i.name }))} /><//>
        </div>
      <//>
    </div>
    <${Rates} />
    <${Fees} prefs=${prefs} set=${set} />
    <${LocalKey} />
    <div class="grid g2">
      <${Panel} title="快捷键" class="keys-only"><${KV} cols=${1} items=${SHORTCUTS} /><//>
      <${Panel} title="示例数据"><${Demo} /><//>
    </div>
    <${About} />
  <//>`;
}

/* ---------- 汇率 ---------- */
function Rates() {
  const [prefs] = useDoc('prefs', { currency: 'CNY' });
  const { search } = usePlatform();
  const info = fx.info();
  const [busy, setBusy] = useState(false);
  const base = prefs.currency;
  const lookup = async () => {
    setBusy(true);
    try {
      const codes = fx.list.map(c => c.code).filter(c => c !== 'USD');
      const r = await platform.ai.json(
        `请联网查询最新的外汇参考汇率：1 美元分别折合多少 ${codes.join('、')}。优先使用央行或主要财经网站的数据。只返回 JSON：{"date":"YYYY-MM-DD","source":"来源名称","url":"https://…","rates":{"CNY":数字,…}}`,
        { webSearch: true },
      );
      const rows = fx.list.filter(c => c.code !== 'USD').map(c => ({ ...c, old: fx.rate('USD', c.code), next: Number(r?.rates?.[c.code]) })).filter(x => Number.isFinite(x.next) && x.next > 0);
      if (!rows.length) throw new Error('没有查到可用的汇率');
      openModal(({ close }) => html`<div class="stack">
        <p class="small muted">来源：${r.source || '未注明'}，日期 ${r.date || '未注明'}。请核对后再采用。</p>
        <${Table} rows=${rows} rowKey=${x => x.code} columns=${[
          { key: 'code', label: '货币', render: x => `${x.code} ${x.name}` },
          { key: 'old', label: '当前', align: 'r', render: x => fmt.trim(x.old, 4) },
          { key: 'next', label: '查到', align: 'r', render: x => fmt.trim(x.next, 4) },
          { key: 'd', label: '相差', align: 'r', render: x => html`<span class=${Math.abs(x.next / x.old - 1) > 0.2 ? 'badge badge-warn' : ''}>${fmt.spct(x.next / x.old - 1, 1)}</span>` },
        ]} />
        <div class="dlg-f"><${Button} onClick=${() => close()}>不采用<//><${Button} kind="primary" onClick=${() => {
          fx.setRates(Object.fromEntries(rows.map(x => [x.code, x.next])), { source: r.source || 'AI 联网检索', date: r.date || today(), url: /^https:\/\//.test(r.url) ? r.url : '' });
          close();
          toast('汇率已更新');
        }}>采用这些汇率<//></div>
      </div>`, { title: '核对查到的汇率', width: 560 });
    } catch (e) {
      toast(e.message, { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  return html`<${Panel} title="参考汇率" sub=${`${info.source}${info.date ? `，${info.date}` : '，不会自动更新，请按需修改'}`}
    actions=${html`${search && html`<${Button} size="sm" icon="search" onClick=${lookup} disabled=${busy}>${busy ? '正在查询…' : '联网查询'}<//>`}<${Button} size="sm" onClick=${() => { fx.reset(); toast('已恢复内置参考汇率'); }}>恢复内置<//>`}>
    <div class="form">${fx.list.filter(c => c.code !== 'USD').map(c => html`<${Field} key=${c.code} label=${`1 美元 = ${c.name}`} hint=${c.code === base ? '' : `1 ${c.code} = ${fmt.trim(fx.rate(c.code, base), 4)} ${base}`}>
      <${NumInput} value=${fx.rate('USD', c.code)} min=${1e-6} suffix=${c.code} onChange=${v => v > 0 && fx.setRates({ [c.code]: v }, { date: today() })} />
    <//>`)}</div>
  <//>`;
}

/* ---------- 费用 ---------- */
const FEE_FIELDS = [['rate', '佣金率', true], ['min', '最低佣金', false], ['stampBuy', '买入印花税', true], ['stampSell', '卖出印花税', true], ['other', '规费（双边）', true]];
function Fees({ prefs, set }) {
  const [key, setKey] = useState('cn');
  const cur = feePreset(key);
  const change = (field, v) => Number.isFinite(v) && set({ fees: { ...prefs.fees, [key]: { ...prefs.fees?.[key], [field]: v } } });
  return html`<${Panel} title="交易费用" sub="录入交易和模拟下单时用来估算，内置数值是示例，请按自己的券商修改。"
    actions=${prefs.fees?.[key] && html`<${Button} size="sm" onClick=${() => { const { [key]: _drop, ...rest } = prefs.fees; set({ fees: rest }); }}>恢复内置<//>`}>
    <${Seg} label="市场" items=${Object.entries(FEE_PRESETS).map(([id, p]) => ({ id, label: p.name }))} value=${key} onChange=${setKey} />
    <div class="form" key=${key}>${FEE_FIELDS.map(([f, label, pct]) => html`<${Field} key=${f} label=${label}><${NumInput} value=${cur[f]} min=${0} max=${pct ? 0.1 : 1e6} pct=${pct} suffix=${pct ? undefined : cur.currency} onChange=${v => change(f, v)} /><//>`)}</div>
  <//>`;
}

/* ---------- 本机 AI ---------- */
function LocalKey() {
  const { kind } = usePlatform();
  const [key, setKey] = useState('');
  if (kind !== 'local') return null;
  return html`<${Panel} title="AI 服务" sub="本机版通过你电脑上的服务器转发到 DeepSeek。">
    ${platform.hasAiKey()
      ? html`<div class="row"><span>密钥已填写，仅在这个标签页有效。</span><${Button} size="sm" onClick=${() => { platform.setAiKey(''); toast('密钥已清除'); }}>清除<//></div>`
      : html`<form class="row" onSubmit=${e => { e.preventDefault(); if (key.trim()) { platform.setAiKey(key.trim()); setKey(''); toast('密钥已启用'); } }}>
          <${Input} type="password" autocomplete="off" label="DeepSeek API 密钥" placeholder="DeepSeek API 密钥" value=${key} onInput=${setKey} style="max-width:340px" />
          <${Button} type="submit" kind="primary" disabled=${!key.trim()}>启用<//>
        </form>`}
    <p class="small muted">密钥不会写入数据文件。也可以在启动服务器前设置环境变量 DEEPSEEK_API_KEY。</p>
  <//>`;
}

/* ---------- 示例数据与关于 ---------- */
function Demo() {
  useCollection('transactions');
  useDoc('meta');
  const on = store.hasDemo();
  return html`<div class="stack">
    <p>${on ? '示例组合、账本、笔记等正在显示，用来演示功能，不会保存。' : '示例数据已清除，现在只显示你自己的数据。'}</p>
    <div>${on
      ? html`<${Button} onClick=${async () => {
        if (await confirmBox({ title: '清除全部示例数据', desc: '你自己录入的内容不受影响，之后可以在这里恢复示例。', ok: '清除示例' })) { store.clearDemo(); toast('示例数据已清除'); }
      }}>清除示例数据<//>`
      : html`<${Button} onClick=${() => { store.restoreDemo(); toast('示例数据已恢复'); }}>恢复示例数据<//>`}</div>
  </div>`;
}
function About() {
  const { kind } = usePlatform();
  return html`<${Panel} title="关于" actions=${html`<${Button} size="sm" onClick=${() => go('data', { tab: 'backup' })}>备份数据<//>`}>
    <div class="stack">
      <${Note}>默认行情由程序模拟，公司均为虚构。计算结果供学习和个人记录，不构成投资、税务或法律建议。<//>
      <${Disclosure} title="数据保存在哪里">
        <p>${kind === 'claude' ? '保存在你的 Claude 账号里，只有你能读取；这台设备上也留有一份缓存。' : kind === 'local' ? '保存在这台电脑的数据文件和浏览器里，不会上传。' : '保存在这个浏览器里，清除浏览器数据会一起删除，请定期备份。'}</p>
        <p>使用 AI 时，页面会把你选择的那部分数据发给 AI 服务；不使用就不会发送。</p>
      <//>
      <${Disclosure} title="开源组件与数据来源">
        <p>界面使用 Preact 与 htm（MIT、Apache-2.0）。真实历史样本取自开源 Python 软件包附带的数据集，每条序列的来源和许可列在「数据中心」。</p>
      <//>
    </div>
  <//>`;
}
