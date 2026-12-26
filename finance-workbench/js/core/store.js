// 业务数据仓库：本地优先，按"条目 + 更新时间"合并，可接云端数据库或本机服务器文件。
// 条目分片存放（记账按月、交易按年、K 线和笔记各自一片），一次改动只写受影响的那一片。
import { useEffect, useReducer } from '../vendor/preact.js';
import { uid } from './format.js';

const PREFIX = 'fw.s.';
const TOMBSTONE_DAYS = 120;

const SHARD = {
  entries: x => String(x.date ?? '').slice(0, 7),
  transactions: x => String(x.date ?? '').slice(0, 4),
  journal: x => String(x.openDate ?? '').slice(0, 4),
  notes: x => x.id,
  chats: x => x.id,
  bars: x => x.id,
  drawings: x => x.id,
  valuations: x => x.id,
};
const shardKey = (name, item) => SHARD[name]?.(item) ?? '';
// 数据库路径只允许字母数字和少数符号
const safe = s => String(s).replace(/[^A-Za-z0-9_\-:@+]/g, c => `~${c.codePointAt(0).toString(16)}.`);
const shardId = (name, key) => (key ? `${name}.${safe(key)}` : name);

const collections = new Map(); // name → Map(id → item)，含墓碑 {id,_d:1,_u}
const docs = new Map(); // name → {v,_u}
const listeners = new Map(); // name → Set(fn)
const versions = new Map();
const views = new Map(); // name → 缓存的数组
let demoSource = null;
let demoCache = null;
let remote = null; // {write(id, body)}
const dirty = new Set();
let syncState = { mode: 'local', pending: false, error: '' };

const col = name => {
  if (!collections.has(name)) collections.set(name, new Map());
  return collections.get(name);
};

/* ---------- 通知 ---------- */
let queued = null;
function touch(name) {
  versions.set(name, (versions.get(name) ?? 0) + 1);
  views.delete(name);
  if (!queued) {
    queued = new Set();
    queueMicrotask(() => {
      const names = queued;
      queued = null;
      const fns = new Set();
      for (const n of names) for (const fn of listeners.get(n) ?? []) fns.add(fn);
      for (const fn of fns) fn();
    });
  }
  queued.add(name);
}

/* ---------- 持久化 ---------- */
let storageOk = true;
let onStorageError = null;
function writeLocal(id, body) {
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify(body));
    storageOk = true;
  } catch {
    if (storageOk) onStorageError?.();
    storageOk = false;
  }
}

function body(name, key) {
  if (name === '$doc') return { n: '$doc', k: key, v: docs.get(key)?.v ?? {}, u: docs.get(key)?._u ?? 0 };
  const items = {};
  for (const x of col(name).values()) if ((x._d ? x._k ?? '' : shardKey(name, x)) === key) items[x.id] = x;
  return { n: name, k: key, items };
}

function save(name, key) {
  const id = name === '$doc' ? `$doc.${safe(key)}` : shardId(name, key);
  writeLocal(id, body(name, key));
  dirty.add(JSON.stringify([name, key]));
  scheduleFlush();
}

let flushTimer = null;
let flushing = false;
let backoff = 0;
function scheduleFlush(ms = 700) {
  if (!remote) return;
  if (!syncState.pending) setSync({ pending: true });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, ms);
}
async function flush() {
  if (!remote || flushing) return;
  flushing = true;
  try {
    while (dirty.size) {
      const token = dirty.values().next().value;
      dirty.delete(token);
      const [name, key] = JSON.parse(token);
      const id = name === '$doc' ? `doc.${safe(key)}` : shardId(name, key);
      try {
        await remote.write(id, body(name, key));
        backoff = 0;
      } catch (e) {
        dirty.add(token);
        if (e?.fatal) {
          remote = null;
          setSync({ mode: 'local', pending: false, error: e.message });
          return;
        }
        backoff = Math.min(60000, (backoff || 1500) * 2);
        setSync({ error: e?.message ?? '同步暂时失败，稍后自动重试' });
        setTimeout(() => scheduleFlush(0), backoff);
        return;
      }
    }
    setSync({ pending: false, error: '' });
  } finally {
    flushing = false;
  }
}
function setSync(patch) {
  syncState = { ...syncState, ...patch };
  touch('$sync');
}

/** 合并外来分片：同一条目取更新时间更晚的版本。返回本地更新、需要回写的分片 */
function mergeShards(shards) {
  const seen = new Map();
  for (const s of shards) {
    if (!s || typeof s !== 'object') continue;
    if (s.n === '$doc') {
      const cur = docs.get(s.k);
      seen.set(`$doc|${s.k}`, s.u ?? 0);
      if (!cur || (s.u ?? 0) > cur._u) {
        docs.set(s.k, { v: structuredClone(s.v ?? {}), _u: s.u ?? 0 });
        writeLocal(`$doc.${safe(s.k)}`, body('$doc', s.k));
        touch(`$doc.${s.k}`);
      }
      continue;
    }
    if (typeof s.n !== 'string' || !s.items) continue;
    const c = col(s.n);
    let changed = false;
    for (const [id, raw] of Object.entries(s.items)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = { ...raw, id };
      const mark = `${s.n}|${id}`;
      seen.set(mark, Math.max(seen.get(mark) ?? 0, item._u ?? 0));
      const cur = c.get(id);
      if (!cur || (item._u ?? 0) > (cur._u ?? 0)) {
        c.set(id, structuredClone(item));
        changed = true;
      }
    }
    if (changed) {
      writeLocal(shardId(s.n, s.k), body(s.n, s.k));
      touch(s.n);
    }
  }
  const stale = new Set();
  for (const [name, d] of docs) if ((seen.get(`$doc|${name}`) ?? -1) < d._u) stale.add(JSON.stringify(['$doc', name]));
  for (const [name, c] of collections) {
    for (const x of c.values()) {
      if ((seen.get(`${name}|${x.id}`) ?? -1) < (x._u ?? 0)) stale.add(JSON.stringify([name, x._d ? x._k ?? '' : shardKey(name, x)]));
    }
  }
  return stale;
}

function loadLocal() {
  try {
    const old = Date.now() - TOMBSTONE_DAYS * 86400000;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      let s;
      try { s = JSON.parse(localStorage.getItem(k)); } catch { continue; }
      if (s?.n === '$doc') docs.set(s.k, { v: s.v ?? {}, _u: s.u ?? 0 });
      else if (s?.items) {
        const c = col(s.n);
        for (const [id, x] of Object.entries(s.items)) {
          if (x._d && x._u < old && !id.startsWith('demo')) continue;
          const cur = c.get(id);
          if (!cur || (x._u ?? 0) > (cur._u ?? 0)) c.set(id, { ...x, id });
        }
      }
    }
  } catch { /* 存储不可用时按空仓库运行 */ }
}

/* ---------- 示例数据 ---------- */
function demo() {
  if (!demoSource || docs.get('meta')?.v.demoCleared) return {};
  demoCache ??= demoSource();
  return demoCache;
}
// 用户数据引用到的示例父项，在清除示例时要保留下来
const PARENTS = [
  ['transactions', 'portfolioId', 'portfolios'],
  ['entries', 'accountId', 'accounts'], ['entries', 'toAccountId', 'accounts'],
  ['recurring', 'accountId', 'accounts'], ['recurring', 'toAccountId', 'accounts'],
  ['accounts', 'portfolioId', 'portfolios'],
];

/* ---------- 对外接口 ---------- */
const EMPTY = Object.freeze({});
const strip = ({ demo: _demo, ...x }) => x;

export const store = {
  all(name) {
    if (!views.has(name)) {
      const mine = col(name);
      const seeds = (demo()[name] ?? []).filter(x => !mine.has(x.id)).map(x => ({ ...x, demo: true }));
      views.set(name, [...seeds, ...[...mine.values()].filter(x => !x._d)]);
    }
    return views.get(name);
  },
  get(name, id) {
    const x = col(name).get(id);
    if (x) return x._d ? undefined : x;
    return this.all(name).find(i => i.id === id);
  },
  put(name, item) {
    const id = item.id ?? uid();
    const prev = this.get(name, id);
    const now = Date.now();
    const next = { ...strip(item), id, createdAt: prev?.createdAt ?? item.createdAt ?? now, updatedAt: now, _u: now };
    delete next._d;
    const c = col(name);
    const old = c.get(id);
    c.set(id, next);
    const key = shardKey(name, next);
    if (old && !old._d && shardKey(name, old) !== key) save(name, shardKey(name, old));
    save(name, key);
    touch(name);
    return next;
  },
  patch(name, id, partial) {
    const cur = this.get(name, id);
    return cur ? this.put(name, { ...cur, ...partial, id }) : undefined;
  },
  putMany(name, items) {
    const now = Date.now();
    const c = col(name);
    const keys = new Set();
    const out = items.map(item => {
      const id = item.id ?? uid();
      const old = c.get(id);
      const next = { ...strip(item), id, createdAt: item.createdAt ?? old?.createdAt ?? now, updatedAt: now, _u: now };
      delete next._d;
      if (old && !old._d) keys.add(shardKey(name, old));
      c.set(id, next);
      keys.add(shardKey(name, next));
      return next;
    });
    for (const k of keys) save(name, k);
    touch(name);
    return out;
  },
  remove(name, ids) {
    const list = Array.isArray(ids) ? ids : [ids];
    const c = col(name);
    const now = Date.now();
    const before = [];
    const keys = new Set();
    for (const id of list) {
      const cur = this.get(name, id);
      if (!cur) continue;
      before.push(cur);
      const key = shardKey(name, cur);
      c.set(id, { id, _d: 1, _u: now, ...(key ? { _k: key } : {}) });
      keys.add(key);
    }
    for (const k of keys) save(name, k);
    touch(name);
    return () => {
      const mine = before.filter(x => !x.demo);
      const seeds = before.filter(x => x.demo);
      if (mine.length) this.putMany(name, mine);
      for (const x of seeds) c.delete(x.id);
      if (seeds.length) {
        for (const k of new Set(seeds.map(x => shardKey(name, x)))) save(name, k);
        touch(name);
      }
    };
  },

  getDoc(name, defaults) {
    const v = docs.get(name)?.v ?? demo().$docs?.[name] ?? EMPTY;
    return defaults ? { ...defaults, ...v } : v;
  },
  setDoc(name, patch) {
    const cur = this.getDoc(name);
    const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
    docs.set(name, { v: next, _u: Date.now() });
    save('$doc', name);
    touch(`$doc.${name}`);
    return next;
  },
  removeDoc(name) {
    docs.set(name, { v: {}, _u: Date.now() });
    save('$doc', name);
    touch(`$doc.${name}`);
  },

  subscribe(name, fn) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => listeners.get(name)?.delete(fn);
  },
  version: name => versions.get(name) ?? 0,

  setDemo(fn) {
    demoSource = fn;
    demoCache = null;
    for (const name of [...listeners.keys()]) touch(name);
  },
  hasDemo(names) {
    const d = demo();
    return (names ?? Object.keys(d).filter(n => n !== '$docs')).some(n => (d[n] ?? []).some(x => !col(n).has(x.id)));
  },
  /** 这些集合里有没有用户自己的内容（改过的示例也算） */
  hasMine(names) {
    return (names ?? Object.keys(demo()).filter(n => n !== '$docs')).some(n => [...col(n).values()].some(x => !x._d));
  },
  clearDemo() {
    const d = demo();
    // 用户的记录引用到的示例账户和组合要留下
    const keep = new Map();
    for (const [child, field, parent] of PARENTS) {
      for (const x of col(child).values()) {
        if (x._d || !x[field] || col(parent).has(x[field])) continue;
        const seed = (d[parent] ?? []).find(p => p.id === x[field]);
        if (!seed) continue;
        const since = keep.get(seed)?.since;
        keep.set(seed, { parent, since: x.date && !(since <= x.date) ? x.date : since });
      }
    }
    const held = id => col('portfolios').has(id) || [...keep.keys()].some(s => s.id === id);
    for (const [seed, { parent, since }] of keep) {
      // 账户只留名字和类型，编出来的期初余额、额度、账单日不能算到用户头上
      this.put(parent, parent !== 'accounts' ? seed : {
        id: seed.id, name: seed.name, kind: seed.kind, currency: seed.currency, alias: seed.alias ?? '', order: seed.order,
        archived: false, note: '', opening: 0, openingDate: since ?? '', portfolioId: held(seed.portfolioId) ? seed.portfolioId : '',
      });
    }
    this.setDoc('meta', { demoCleared: Date.now() });
    for (const name of Object.keys(d)) touch(name);
    for (const name of Object.keys(d.$docs ?? {})) touch(`$doc.${name}`);
  },
  restoreDemo() {
    this.setDoc('meta', { demoCleared: null });
    demoCache = null;
    for (const name of Object.keys(demo())) touch(name);
    for (const name of Object.keys(demo().$docs ?? {})) touch(`$doc.${name}`);
  },

  exportAll() {
    const out = { app: 'finance-workbench', version: 1, exportedAt: new Date().toISOString(), collections: {}, docs: {} };
    for (const [name, c] of collections) {
      const items = [...c.values()].filter(x => !x._d).map(({ _u, ...x }) => x);
      if (items.length) out.collections[name] = items;
    }
    for (const [name, d] of docs) if (Object.keys(d.v).length) out.docs[name] = d.v;
    return out;
  },
  importAll(obj, mode = 'merge') {
    if (obj?.app !== 'finance-workbench' || typeof obj.collections !== 'object') throw new Error('不是金融工作台的备份文件');
    if (mode === 'replace') {
      for (const [name, c] of collections) {
        const ids = [...c.values()].filter(x => !x._d).map(x => x.id);
        if (ids.length) this.remove(name, ids);
      }
    }
    let count = 0;
    for (const [name, items] of Object.entries(obj.collections)) {
      if (!/^[a-z]{2,20}$/.test(name) || !Array.isArray(items)) continue;
      const clean = items.filter(x => x && typeof x === 'object' && typeof x.id === 'string' && x.id.length <= 200);
      this.putMany(name, clean);
      count += clean.length;
    }
    for (const [name, v] of Object.entries(obj.docs ?? {})) {
      if (/^[a-z]{2,20}$/.test(name) && v && typeof v === 'object' && !Array.isArray(v)) this.setDoc(name, () => v);
    }
    return count;
  },

  /** 原始分片，供云端/本机文件整体保存 */
  shards() {
    const out = [];
    for (const [name, c] of collections) {
      const keys = new Set([...c.values()].map(x => (x._d ? x._k ?? '' : shardKey(name, x))));
      for (const k of keys) out.push(body(name, k));
    }
    for (const name of docs.keys()) out.push(body('$doc', name));
    return out;
  },
  mergeShards,
  /** 首次拿到权威的远端数据后调用；之后本地改动自动回写 */
  attachRemote(adapter, mode) {
    remote = adapter;
    for (const token of adapter.initial) dirty.add(token);
    setSync({ mode, error: '' });
    if (dirty.size) scheduleFlush(50);
    else setSync({ pending: false });
  },
  detachRemote(error = '') {
    remote = null;
    setSync({ mode: 'local', pending: false, error });
  },
  get sync() {
    return syncState;
  },
  /** 换了登录用户：丢弃上一位用户留在本机的缓存 */
  wipeLocal() {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
    } catch { /* 忽略 */ }
    const names = [...collections.keys(), ...[...docs.keys()].map(n => `$doc.${n}`)];
    collections.clear();
    docs.clear();
    dirty.clear();
    names.forEach(touch);
  },
  set onStorageError(fn) {
    onStorageError = fn;
  },
};

if (typeof localStorage !== 'undefined') loadLocal();

/* ---------- Hooks ---------- */
function useVersion(name) {
  const [, force] = useReducer(x => x + 1, 0);
  const seen = store.version(name);
  useEffect(() => {
    if (store.version(name) !== seen) force();
    return store.subscribe(name, force);
  }, [name]);
}
export function useCollection(name) {
  useVersion(name);
  return store.all(name);
}
export function useDoc(name, defaults) {
  useVersion(`$doc.${name}`);
  return [store.getDoc(name, defaults), patch => store.setDoc(name, patch)];
}
export function useSync() {
  useVersion('$sync');
  return store.sync;
}
