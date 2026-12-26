import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 用最小的 localStorage 替身驱动真实仓库代码
class FakeStorage {
  m = new Map();
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
let n = 0;
async function fresh(storage = new FakeStorage()) {
  globalThis.localStorage = storage;
  const { store } = await import(`../js/core/store.js?case=${++n}`);
  return { store, storage };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
beforeEach(() => { delete globalThis.localStorage; });

test('增改删与撤销，重新加载后仍在', async () => {
  const { store, storage } = await fresh();
  const a = store.put('entries', { date: '2026-12-01', type: 'expense', amount: 30 });
  assert.ok(a.id && a.createdAt && a.updatedAt);
  store.patch('entries', a.id, { amount: 45 });
  assert.equal(store.get('entries', a.id).amount, 45);
  const undo = store.remove('entries', a.id);
  assert.equal(store.all('entries').length, 0);
  assert.equal(store.get('entries', a.id), undefined);
  undo();
  assert.equal(store.get('entries', a.id).amount, 45);
  const again = await fresh(storage);
  assert.equal(again.store.get('entries', a.id).amount, 45);
});

test('换月份会从旧分片移走，不产生重复', async () => {
  const { store, storage } = await fresh();
  const a = store.put('entries', { date: '2026-11-30', amount: 1 });
  store.patch('entries', a.id, { date: '2026-12-01' });
  const old = JSON.parse(storage.getItem('fw.s.entries.2026-11'));
  const cur = JSON.parse(storage.getItem('fw.s.entries.2026-12'));
  assert.deepEqual(Object.keys(old.items), []);
  assert.deepEqual(Object.keys(cur.items), [a.id]);
  const again = await fresh(storage);
  assert.equal(again.store.all('entries').length, 1);
  assert.equal(again.store.all('entries')[0].date, '2026-12-01');
});

test('示例数据：可编辑、可删除、可撤销、可整体清除', async () => {
  const { store, storage } = await fresh();
  const seed = () => ({ portfolios: [{ id: 'demo-p', name: '示例组合' }], transactions: [{ id: 'demo-t1', portfolioId: 'demo-p', date: '2026-01-02' }, { id: 'demo-t2', portfolioId: 'demo-p', date: '2026-01-03' }], $docs: { paper: { cash: 5 } } });
  store.setDemo(seed);
  assert.equal(store.all('transactions').length, 2);
  assert.ok(store.all('transactions').every(x => x.demo));
  assert.equal(store.getDoc('paper').cash, 5);
  assert.equal(storage.length, 0, '示例不落库');
  assert.equal(store.hasMine(), false);

  store.patch('transactions', 'demo-t1', { note: '改过' });
  assert.equal(store.get('transactions', 'demo-t1').demo, undefined, '改动后属于用户');
  const undo = store.remove('transactions', 'demo-t2');
  assert.equal(store.all('transactions').length, 1);
  undo();
  assert.equal(store.all('transactions').length, 2);
  assert.equal(store.get('transactions', 'demo-t2').demo, true, '撤销后仍是示例');

  store.put('transactions', { id: 'mine', portfolioId: 'demo-p', date: '2026-02-01' });
  assert.equal(store.hasDemo(['transactions']) && store.hasMine(['transactions']), true, '录入后与示例并存');
  assert.equal(store.hasMine(['portfolios']), false);
  store.clearDemo();
  assert.equal(store.hasDemo(), false);
  assert.deepEqual(store.all('transactions').map(x => x.id).sort(), ['demo-t1', 'mine']);
  assert.equal(store.all('portfolios').length, 1, '用户数据引用到的示例组合会保留');
  assert.equal(store.getDoc('paper').cash, undefined);

  const again = await fresh(storage);
  again.store.setDemo(seed);
  assert.equal(again.store.hasDemo(), false, '重新打开后示例不会回来');
  again.store.restoreDemo();
  assert.equal(again.store.hasDemo(), true);
});

test('清除示例：用过的示例账户留下，但编出来的金额不留', async () => {
  const { store } = await fresh();
  const card = { statementDay: 5, dueDay: 25, limit: 30000 };
  store.setDemo(() => ({
    portfolios: [{ id: 'demo-p', name: '长期组合' }, { id: 'demo-q', name: '海外组合' }],
    accounts: [
      { id: 'demo-bank', name: '工资卡', kind: 'bank', currency: 'CNY', opening: 150000, openingDate: '2024-01-01', order: 0 },
      { id: 'demo-card', name: '信用卡', kind: 'credit', currency: 'CNY', opening: 1840, openingDate: '2024-01-01', order: 1, ...card },
      { id: 'demo-broker', name: '券商账户', kind: 'invest', currency: 'CNY', opening: 0, order: 2, portfolioId: 'demo-p' },
      { id: 'demo-idle', name: '没用过的', kind: 'cash', currency: 'CNY', opening: 9, order: 3 },
    ],
    entries: [{ id: 'demo-e', date: '2026-01-01', type: 'expense', amount: 1, accountId: 'demo-bank' }],
  }));
  store.put('entries', { id: 'b', date: '2026-03-09', type: 'expense', amount: 5, accountId: 'demo-bank' });
  store.put('entries', { id: 'a', date: '2026-03-02', type: 'transfer', amount: 5, accountId: 'demo-bank', toAccountId: 'demo-broker' });
  store.put('recurring', { id: 'r', name: '会员', accountId: 'demo-card' });
  store.put('accounts', { id: 'my', name: '我的券商', kind: 'invest', currency: 'USD', opening: 0, order: 9, portfolioId: 'demo-q' });
  store.clearDemo();
  const by = Object.fromEntries(store.all('accounts').map(a => [a.id, a]));
  assert.deepEqual(Object.keys(by).sort(), ['demo-bank', 'demo-broker', 'demo-card', 'my']);
  assert.equal(by['demo-bank'].opening, 0);
  assert.equal(by['demo-bank'].openingDate, '2026-03-02', '从用户第一笔开始算');
  assert.equal(by['demo-bank'].demo, undefined);
  assert.equal(by['demo-card'].opening, 0);
  for (const k of Object.keys(card)) assert.equal(by['demo-card'][k], undefined, `${k} 是编的，不留`);
  assert.equal(by['demo-broker'].portfolioId, '', '关联的示例组合没留下，就不再关联');
  assert.deepEqual(store.all('portfolios').map(p => p.id), ['demo-q'], '用户自己的账户关联到的组合要留下');
});

test('合并远端：按条目取较新的，删除不会复活，本地独有的需要回写', async () => {
  const { store } = await fresh();
  const now = Date.now();
  store.put('goals', { id: 'a', name: '本地新' });
  store.put('goals', { id: 'only-local', name: '只在本地' });
  store.put('goals', { id: 'gone', name: '待删' });
  store.remove('goals', 'gone');
  const stale = store.mergeShards([
    { n: 'goals', k: '', items: { a: { id: 'a', name: '远端旧', _u: now - 9999 }, b: { id: 'b', name: '远端独有', _u: now - 5 }, gone: { id: 'gone', name: '旧副本', _u: now - 9999 } } },
    { n: '$doc', k: 'prefs', v: { currency: 'JPY' }, u: now + 5 },
  ]);
  assert.equal(store.get('goals', 'a').name, '本地新');
  assert.equal(store.get('goals', 'b').name, '远端独有');
  assert.equal(store.get('goals', 'gone'), undefined);
  assert.equal(store.getDoc('prefs').currency, 'JPY');
  assert.deepEqual([...stale].map(s => JSON.parse(s)), [['goals', '']]);

  // 远端更新的删除要传到本地
  store.mergeShards([{ n: 'goals', k: '', items: { a: { id: 'a', _d: 1, _u: Date.now() + 50 } } }]);
  assert.equal(store.get('goals', 'a'), undefined);
});

test('接上远端后只写受影响的分片，失败会重试', async () => {
  const { store } = await fresh();
  const writes = [];
  let fail = 1;
  store.attachRemote({ initial: new Set(), write: async (id, body) => {
    if (fail-- > 0) throw new Error('临时失败');
    writes.push([id, Object.keys(body.items ?? {}).length]);
  } }, 'cloud');
  store.put('entries', { id: 'x1', date: '2026-12-02' });
  store.put('entries', { id: 'x2', date: '2026-12-03' });
  store.put('entries', { id: 'x3', date: '2026-10-03' });
  assert.equal(store.sync.pending, true);
  for (let i = 0; i < 80 && store.sync.pending; i++) await wait(100);
  assert.equal(store.sync.pending, false);
  assert.deepEqual(writes.map(w => w[0]).sort(), ['entries.2026-10', 'entries.2026-12']);
  assert.equal(writes.find(w => w[0] === 'entries.2026-12')[1], 2);
});

test('备份导出再导入得到同样的数据', async () => {
  const { store } = await fresh();
  store.put('goals', { id: 'g1', name: '买房' });
  store.put('entries', { id: 'e1', date: '2026-12-02', amount: 5 });
  store.setDoc('prefs', { currency: 'CNY' });
  const dump = JSON.parse(JSON.stringify(store.exportAll()));
  const other = await fresh();
  other.store.put('goals', { id: 'old', name: '旧目标' });
  assert.equal(other.store.importAll(dump, 'replace'), 2);
  assert.deepEqual(other.store.all('goals').map(g => g.name), ['买房']);
  assert.equal(other.store.getDoc('prefs').currency, 'CNY');
  assert.throws(() => other.store.importAll({ hello: 1 }), /不是金融工作台/);
});

test('分片编号只含安全字符', async () => {
  const { store } = await fresh();
  store.put('bars', { id: 'BRK.B/中 文', t: [], c: [] });
  const ids = [];
  store.attachRemote({ initial: new Set(['["bars","BRK.B/中 文"]']), write: async id => { ids.push(id); } }, 'cloud');
  await wait(200);
  assert.match(ids[0], /^bars\.[A-Za-z0-9_\-.:@+~]+$/);
});
