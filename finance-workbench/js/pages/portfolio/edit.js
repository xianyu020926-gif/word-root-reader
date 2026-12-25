// 组合的新建、修改与删除。
import { html, useState } from '../../vendor/preact.js';
import { uid } from '../../core/format.js';
import { store } from '../../core/store.js';
import { Button, Field, Input, Select, Textarea, confirmBox, openModal, toast } from '../../ui/kit.js';
import { CCY_OPTIONS, INDEXES } from './parts.js';

export const METHOD_NAME = { avg: '移动加权', fifo: '先进先出' };
export function newPortfolio(patch) {
  const prefs = store.getDoc('prefs');
  return { id: uid('pf'), name: '我的组合', currency: prefs.currency || 'CNY', benchmark: prefs.benchmark || 'IDX300', method: 'avg', note: '', ...patch };
}

function PortfolioForm({ item, close, onSaved }) {
  const [f, setF] = useState(() => item ?? newPortfolio({ name: '' })), [tried, setTried] = useState(false);
  const set = patch => setF(x => ({ ...x, ...patch }));
  const save = () => {
    setTried(true);
    if (!f.name.trim()) return;
    store.put('portfolios', { ...f, name: f.name.trim() });
    close();
    toast(item ? '组合已更新' : '组合已建立');
    onSaved?.(f.id);
  };
  return html`<div class="form">
    <${Field} label="名称" error=${tried && !f.name.trim() && '请填写名称'}><${Input} value=${f.name} onInput=${name => set({ name })} onEnter=${save} placeholder="例如：长期账户" /><//>
    <${Field} label="计价币种"><${Select} value=${f.currency} onChange=${currency => set({ currency })} options=${CCY_OPTIONS} label="计价币种" /><//>
    <${Field} label="业绩基准"><${Select} value=${f.benchmark} onChange=${benchmark => set({ benchmark })} options=${INDEXES.map(x => ({ value: x.symbol, label: x.name }))} label="业绩基准" /><//>
    <${Field} label="成本计算" hint=${f.method === 'fifo' ? '卖出时先扣掉最早买入的那批。' : '每次买入后重算平均成本。'}><${Select} value=${f.method} onChange=${method => set({ method })} options=${Object.entries(METHOD_NAME).map(([value, label]) => ({ value, label }))} label="成本计算" /><//>
    <${Field} label="备注" class="wide"><${Textarea} value=${f.note ?? ''} onInput=${note => set({ note })} rows=${2} /><//>
  </div><div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${save}>${item ? '保存' : '建立组合'}<//></div>`;
}
export const openPortfolio = (item, onSaved) => openModal(({ close }) => html`<${PortfolioForm} item=${item} close=${close} onSaved=${onSaved} />`, { title: item ? '编辑组合' : '新建组合', width: 560 });

export async function removePortfolio(pf, onGone) {
  const ids = store.all('transactions').filter(t => t.portfolioId === pf.id).map(t => t.id);
  if (ids.length && !(await confirmBox({ title: `删除「${pf.name}」？`, desc: `其中的 ${ids.length} 笔交易会一起删除。`, ok: '删除组合', danger: true }))) return;
  const undoTx = ids.length ? store.remove('transactions', ids) : null, undoPf = store.remove('portfolios', [pf.id]);
  onGone?.();
  toast(`已删除「${pf.name}」`, { action: '撤销', onAction: () => { undoPf(); undoTx?.(); } });
}
