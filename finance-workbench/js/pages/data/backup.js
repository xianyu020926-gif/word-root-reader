import { html, useMemo } from '../../vendor/preact.js';
import { Button, KV, Note, Panel, Table, confirmBox, promptBox, toast } from '../../ui/kit.js';
import { store, useDoc, useSync } from '../../core/store.js';
import { stringify } from '../../lib/csv.js';
import { platform, usePlatform } from '../../core/platform.js';
import { fmt, today } from '../../core/format.js';

const NAMES = {
  portfolios: '投资组合', transactions: '交易记录', instruments: '自定义标的', bars: '导入的行情', watchlists: '自选清单', alerts: '预警', alertlog: '预警记录', notes: '笔记', journal: '交易日志',
  events: '日历事件', accounts: '账户', entries: '收支流水', budgets: '预算', recurring: '周期账单', goals: '目标', loans: '贷款方案', strategies: '策略', screens: '选股方案', trainings: 'K 线训练成绩', valuations: '估值',
  optstrats: '期权组合', layouts: '图表模板', drawings: '图表画线', chats: 'AI 对话', snapshots: '净资产快照', paperorders: '模拟委托', paperfills: '模拟成交', trainings: '训练记录',
};
const WHERE = {
  cloud: '保存在你的 Claude 账号里，只有你能读取，换设备登录同一账号也能看到。',
  server: '保存在这台电脑的数据文件里。',
  local: '只保存在这个浏览器里，清除浏览器数据会一起删除。',
};

export function Backup() {
  const sync = useSync();
  const { kind } = usePlatform();
  const [meta, setMeta] = useDoc('meta');
  const dump = store.exportAll();
  const rows = useMemo(() => Object.entries(dump.collections).map(([id, list]) => ({ id, name: NAMES[id] ?? id, n: list.length, size: JSON.stringify(list).length })).sort((a, b) => b.size - a.size), [JSON.stringify(Object.entries(dump.collections).map(([k, v]) => [k, v.length, v.reduce((m, x) => Math.max(m, x.updatedAt ?? 0), 0)]))]);
  const total = rows.reduce((a, r) => a + r.size, 0);

  const exportJson = async () => {
    if (await platform.saveFile(`金融工作台备份-${today()}.json`, JSON.stringify(dump, null, 1))) {
      setMeta({ backupAt: Date.now() });
      toast('备份已导出');
    }
  };
  const restore = async file => {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      const n = Object.values(obj?.collections ?? {}).reduce((a, x) => a + (x?.length ?? 0), 0);
      if (obj?.app !== 'finance-workbench') throw new Error('不是金融工作台的备份文件');
      const parts = Object.entries(obj.collections).map(([k, v]) => `${NAMES[k] ?? k} ${v.length}`).join('、');
      const merge = await confirmBox({ title: '恢复备份', desc: `备份于 ${fmt.dt(Date.parse(obj.exportedAt))}，共 ${n} 条：${parts}。会与现有数据合并，编号相同的以备份为准。`, ok: '合并恢复' });
      if (!merge) return;
      store.importAll(obj, 'merge');
      toast(`已恢复 ${n} 条`);
    } catch (e) {
      toast(e instanceof SyntaxError ? '文件不是有效的 JSON' : e.message, { tone: 'warn' });
    }
  };
  const exportCsv = async r => {
    const list = dump.collections[r.id];
    const cols = [...new Set(list.flatMap(x => Object.keys(x)))].filter(k => !['createdAt', 'updatedAt'].includes(k));
    await platform.saveFile(`${r.name}-${today()}.csv`, stringify(list.map(x => Object.fromEntries(cols.map(k => [k, typeof x[k] === 'object' ? JSON.stringify(x[k]) : x[k]]))), cols));
  };
  const wipe = async () => {
    const typed = await promptBox({ title: '删除我的全部数据', label: '这会删除组合、账本、笔记等所有内容，无法撤销。请输入「删除」确认。', ok: '永久删除' });
    if (typed == null) return;
    if (typed !== '删除') { toast('输入不一致，没有删除', { tone: 'warn' }); return; }
    for (const [name, list] of Object.entries(store.exportAll().collections)) store.remove(name, list.map(x => x.id));
    toast('已删除全部数据');
  };

  return html`
    <div class="grid g2">
      <${Panel} title="保存状态">
        ${sync.error && html`<${Note} tone="warn">${sync.error}<//>`}
        <p>${WHERE[sync.mode]}</p>
        <${KV} cols=${1} items=${[
          ['同步', sync.mode === 'local' ? (kind === 'claude' ? '正在连接或不可用' : '未启用') : sync.pending ? '正在保存' : '已是最新'],
          ['我的数据', `${fmt.int(rows.reduce((a, r) => a + r.n, 0))} 条，约 ${fmt.trim(total / 1024, 1)} KB`],
          ['上次备份', meta.backupAt ? fmt.dt(meta.backupAt) : '从未'],
        ]} />
      <//>
      <${Panel} title="备份与恢复" sub="一个 JSON 文件包含全部数据，不含示例。">
        <div class="row">
          <${Button} kind="primary" icon="download" onClick=${exportJson} disabled=${!rows.length}>导出备份<//>
          <label class="btn btn-default dt-file"><input type="file" accept=".json,application/json" onChange=${e => { restore(e.currentTarget.files[0]); e.currentTarget.value = ''; }} /><span>从备份恢复</span></label>
        </div>
        <${KV} cols=${1} items=${[
          ['示例数据', store.hasDemo()
            ? html`<${Button} size="sm" onClick=${() => { store.clearDemo(); toast('示例数据已清除'); }}>清除示例<//>`
            : html`<${Button} size="sm" onClick=${() => { store.restoreDemo(); toast('示例数据已恢复'); }}>恢复示例<//>`],
          ['我的数据', html`<${Button} size="sm" kind="danger" onClick=${wipe} disabled=${!rows.length}>全部删除<//>`],
        ]} />
      <//>
    </div>
    <${Panel} title="数据明细">
      <${Table} rows=${rows} empty="还没有你自己的数据。示例数据不计入。" columns=${[
        { key: 'name', label: '内容', sort: true }, { key: 'n', label: '条数', align: 'r', sort: true, render: r => fmt.int(r.n) },
        { key: 'size', label: '大小', align: 'r', sort: true, render: r => `${fmt.trim(r.size / 1024, 1)} KB` },
        { key: 'x', label: '', align: 'r', render: r => r.id !== 'bars' && html`<${Button} size="sm" kind="ghost" onClick=${() => exportCsv(r)}>导出 CSV<//>` },
      ]} />
    <//>`;
}
