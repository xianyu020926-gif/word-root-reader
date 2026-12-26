// 运行环境差异都收在这里：claude.ai Artifact（云端数据库、AI、下载）、本机服务器、普通静态托管。
import { useEffect, useReducer } from '../vendor/preact.js';
import { store } from './store.js';
import { live } from './live.js';

const subs = new Set();
const state = { kind: 'web', ai: false, search: false, download: true };
const caps = { sample: null, downloads: null };
let version = 0;
const emit = () => { version++; subs.forEach(fn => fn()); };
const set = patch => {
  Object.assign(state, patch);
  emit();
};

const claude = () => (typeof window !== 'undefined' && typeof window.claude?.use === 'function' ? window.claude : null);

/* ---------- 云端同步（Artifact 的 db，私有目录） ---------- */
const FATAL = new Set(['revoked', 'not_granted', 'capability_disabled', 'capability_removed', 'invalid_argument']);
const SYNC_TEXT = {
  quota_exceeded: '云端空间已满，新数据只存在本机',
  revoked: '云端连接已断开，数据暂存本机',
  resource_exhausted: '保存太频繁，稍后自动重试',
};
async function connectCloud(c) {
  const [db, user] = await Promise.all([c.use('db'), c.use('user')]);
  const uid = await user?.id?.();
  if (!db || !uid) return;
  try {
    const owner = localStorage.getItem('fw.owner');
    if (owner && owner !== uid) store.wipeLocal();
    localStorage.setItem('fw.owner', uid);
  } catch { /* 忽略 */ }

  // K 线体积大，单独放一个集合：集合太大时平台给不出"已确认"的完整快照，不能让它拖住其他数据
  const cols = { core: db.collection(`data/users/${uid}/fw/shards`), bars: db.collection(`data/users/${uid}/fw/bars`) };
  const colOf = id => (id.startsWith('bars.') ? cols.bars : cols.core);
  const parts = new Map(); // 文档 id → 目前占用的分块数
  const put = async (id, data) => {
    try {
      await colOf(id).doc(id).set(data);
    } catch (e) {
      const err = new Error(SYNC_TEXT[e?.code] ?? '云端保存失败，稍后自动重试');
      err.fatal = FATAL.has(e?.code);
      throw err;
    }
  };
  // 单个文档有大小上限，长内容切块保存；先写后面的块，最后写第 0 块，读的一方按版本号拼接
  const write = async (id, body) => {
    const chunks = split(JSON.stringify(body));
    const rev = Date.now().toString(36);
    for (let i = chunks.length - 1; i >= 0; i--) {
      await put(i ? `${id}~${i}` : id, { body: chunks[i], ...(chunks.length > 1 ? { rev, n: chunks.length } : {}) });
    }
    const before = parts.get(id) ?? 1;
    parts.set(id, chunks.length);
    for (let i = chunks.length; i < before; i++) await colOf(id).doc(`${id}~${i}`).delete().catch(() => {});
  };
  const read = snap => {
    const all = new Map(snap.docs.map(d => [d.id, d.data()]));
    const out = [];
    for (const [id, d] of all) {
      if (/~\d+$/.test(id)) continue;
      const n = d.n ?? 1;
      parts.set(id, n);
      const texts = [d.body];
      for (let i = 1; i < n; i++) {
        const p = all.get(`${id}~${i}`);
        if (p?.rev === d.rev) texts.push(p.body);
      }
      if (texts.length !== n) continue; // 另一台设备正写到一半，等下一次快照
      try { out.push(JSON.parse(texts.join(''))); } catch { /* 跳过坏文档 */ }
    }
    return out;
  };

  // 只有拿到服务端确认过的完整结果，才允许把本机独有的数据写上去
  const confirmed = {};
  let waiting = true;
  const attach = () => {
    if (!waiting || !confirmed.core) return;
    waiting = false;
    store.attachRemote({ write, initial: store.mergeShards([...confirmed.core, ...(confirmed.bars ?? [])]) }, 'cloud');
  };
  const failed = e => {
    waiting = false;
    store.detachRemote(SYNC_TEXT[e?.code] ?? '云端同步不可用，数据暂存本机');
  };
  const listen = (kind, onError) => cols[kind].onSnapshot(snap => {
    const shards = read(snap);
    store.mergeShards(shards);
    if (!waiting || snap.metadata.fromCache) return;
    confirmed[kind] = shards;
    if (confirmed.bars) attach();
  }, onError);
  listen('core', failed);
  listen('bars', () => { confirmed.bars ??= []; attach(); });
  setTimeout(attach, 12000); // K 线迟迟读不全也不再等
}
/** 按 UTF-8 字节数切块，不切断代理对 */
export function split(text, limit = 180000) {
  if (text.length * 3 <= limit) return [text];
  const out = [];
  let from = 0, bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const pair = c >= 0xd800 && c < 0xdc00;
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : pair ? 4 : 3;
    if (pair) i++;
    if (bytes >= limit) {
      out.push(text.slice(from, i + 1));
      from = i + 1;
      bytes = 0;
    }
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/* ---------- 本机服务器文件 ---------- */
async function connectLocal() {
  const saved = await live.loadStore().catch(() => null);
  const stale = store.mergeShards(saved?.shards ?? []);
  store.attachRemote({ write: () => live.saveStore({ shards: store.shards() }), initial: stale }, 'server');
}

/* ---------- 启动 ---------- */
let booted = null;
export function bootPlatform() {
  booted ??= (async () => {
    const c = claude();
    if (c) {
      set({ kind: 'claude', download: false });
      c.use('downloads').then(d => {
        caps.downloads = d;
        set({ download: !!d });
      }, () => {});
      c.use('sample').then(async s => {
        caps.sample = s;
        if (!s) return;
        set({ ai: true });
        const limits = await s.limits?.().catch(() => null);
        set({ search: !!limits?.webSearch });
      }, () => {});
      connectCloud(c).catch(() => store.detachRemote('云端同步不可用，数据暂存本机'));
      return;
    }
    if (await live.available().catch(() => false)) {
      const h = await live.health?.().catch(() => null);
      set({ kind: 'local', ai: !!h?.ai || !!aiKey() });
      await connectLocal().catch(() => {});
    }
  })();
  return booted;
}

/* ---------- AI ---------- */
const KEY = 'fw.ai.key'; // 只放会话存储，关闭标签页即清除
const aiKey = () => {
  try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; }
};
const AI_TEXT = {
  not_granted: '你没有授权这个页面使用 Claude', rate_limited: '请求太频繁，请稍等一会儿再试', declined: '已取消',
  aborted: '已停止', unavailable: 'AI 暂时不可用，请稍后再试',
};
const aiError = e => {
  if (e?.name === 'AbortError') return Object.assign(new Error('已停止'), { code: 'aborted' });
  const err = new Error(AI_TEXT[e?.code] ?? (e?.code ? 'AI 请求没有成功，请稍后再试' : e?.message ?? 'AI 请求没有成功'));
  err.code = e?.code;
  err.partial = e?.text;
  return err;
};
const toMessages = (input, system) => {
  const list = typeof input === 'string' ? [{ role: 'user', content: input }] : input.map(m => ({ role: m.role, content: String(m.content) }));
  if (!system) return list;
  const i = list.findIndex(m => m.role === 'user');
  return list.map((m, k) => (k === i ? { ...m, content: `${system}\n\n---\n\n${m.content}` } : m));
};

const ai = {
  async ask(input, { system, onText, signal, webSearch = false, tier = 'default' } = {}) {
    try {
      if (caps.sample) {
        const opts = { modelTier: tier, signal, ...(onText ? { onText: ({ text }) => onText(text) } : {}) };
        if (webSearch && state.search) opts.webSearch = true;
        const r = await caps.sample(toMessages(input, system), opts);
        return { text: r.text, sources: (r.sources ?? []).filter(s => /^https?:\/\//.test(s.url)), truncated: !!r.truncated };
      }
      if (state.kind === 'local') {
        const msgs = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
        const text = await live.ai(system ? [{ role: 'system', content: system }, ...msgs] : msgs, { key: aiKey(), onText, signal });
        return { text, sources: [], truncated: false };
      }
    } catch (e) {
      throw aiError(e);
    }
    throw new Error('这个环境没有可用的 AI');
  },
  async json(input, opts = {}) {
    if (caps.sample?.json) {
      try {
        const o = { modelTier: opts.tier ?? 'default', signal: opts.signal };
        if (opts.webSearch && state.search) o.webSearch = true;
        return await caps.sample.json(toMessages(input, opts.system), o);
      } catch (e) {
        throw aiError(e);
      }
    }
    const { text } = await ai.ask(input, opts);
    const m = /\{[\s\S]*\}|\[[\s\S]*\]/.exec(text);
    if (!m) throw new Error('AI 没有返回可用的数据');
    return JSON.parse(m[0]);
  },
};

/* ---------- 文件与剪贴板 ---------- */
const MIME = { csv: 'text/csv;charset=utf-8', json: 'application/json', md: 'text/markdown;charset=utf-8', txt: 'text/plain;charset=utf-8', png: 'image/png', svg: 'image/svg+xml' };
async function saveFile(filename, data, mime) {
  const kit = await import('../ui/kit.js');
  // Excel 靠开头的 BOM 认出 UTF-8，没有它中文会乱码
  if (typeof data === 'string' && filename.endsWith('.csv')) data = '\ufeff' + data.replace(/^\ufeff/, '');
  if (caps.downloads) {
    try {
      await caps.downloads.save({ filename, data });
      return true;
    } catch (e) {
      if (e?.code === 'declined') return false;
      if (e?.code === 'rate_limited') {
        kit.toast('保存请求太频繁，稍等再试', { tone: 'warn' });
        return false;
      }
    }
  } else if (state.kind !== 'claude') {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime ?? MIME[filename.split('.').pop()] ?? 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return true;
  }
  if (typeof data === 'string') {
    kit.textBox({ title: filename, desc: '这里不能直接下载文件，可以复制内容后自行保存。', text: data });
    return true;
  }
  kit.toast('这个环境不能保存文件', { tone: 'warn' });
  return false;
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const kit = await import('../ui/kit.js');
    kit.textBox({ title: '复制内容', desc: '浏览器没有允许自动复制，请手动选中复制。', text });
    return false;
  }
}

export const platform = {
  get kind() { return state.kind; },
  ai: {
    ...ai,
    available: () => state.ai,
    search: () => state.search,
  },
  hasAiKey: () => !!aiKey(),
  setAiKey(k) {
    try {
      if (k) sessionStorage.setItem(KEY, k);
      else sessionStorage.removeItem(KEY);
    } catch { /* 忽略 */ }
    if (state.kind === 'local') set({ ai: !!k });
  },
  saveFile,
  copy,
};

export function usePlatform() {
  const [, force] = useReducer(x => x + 1, 0);
  const seen = version;
  useEffect(() => {
    if (version !== seen) force();
    subs.add(force);
    return () => subs.delete(force);
  }, []);
  return { ...state };
}
