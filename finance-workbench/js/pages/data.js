// 数据中心：自定义标的、导入行情、真实历史样本、备份与清理。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { useCollection } from '../core/store.js';
import { Instruments } from './data/instruments.js';
import { ImportBars } from './data/import.js';
import { HistoryList } from './data/history.js';
import { Backup } from './data/backup.js';

const VIEWS = { instruments: Instruments, import: ImportBars, history: HistoryList, backup: Backup };

export default function Data({ params }) {
  const [tab, setTab] = useLocal('data.tab', 'instruments');
  const count = useCollection('instruments').length;
  useEffect(() => { if (VIEWS[params.tab]) setTab(params.tab); }, [params]);
  const View = VIEWS[tab] ?? Instruments;
  return html`<${Page} title="数据中心" desc="补充模拟市场里没有的标的，导入真实行情，备份自己的数据。">
    <${Tabs} value=${tab} onChange=${setTab} items=${[
      { id: 'instruments', label: '自定义标的', count: count || undefined }, { id: 'import', label: '导入行情' },
      { id: 'history', label: '真实历史样本' }, { id: 'backup', label: '备份与清理' },
    ]} />
    <${View} params=${params} goTab=${setTab} />
  <//>`;
}
