// 模拟 claude.ai Artifact 提供的能力（db / user / sample / downloads），用来在本地检查云端同步和 AI。
// 后端在 Node 里，可以同时给几个浏览器用，相当于几台设备登录同一账号。
//   const cloud = createCloud();
//   const a = await open('home', { setup: cloud.install });
const SEGMENT = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

export function createCloud({ uid = 'u-test', delay = 40, answer = () => '这是模拟回答。', json = () => ({}), hold = [] } = {}) {
  const docs = new Map(); // 路径 → {data, version}
  const files = [];
  const prompts = [];
  let version = 0;
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
  const check = path => {
    const seg = path.split('/');
    if (seg.length % 2) fail('invalid_argument', `文档路径段数应为偶数：${path}`);
    if (!seg.every(s => SEGMENT.test(s))) fail('invalid_argument', `路径含非法字符：${path}`);
    if (seg[0] === 'data' && seg[1] === 'users' && seg[2] !== uid) fail('invalid_argument', '不是自己的目录');
  };
  const calls = {
    list(col) {
      const depth = col.split('/').length + 1;
      return { version, partial: hold.some(h => col.endsWith(h)), docs: [...docs].filter(([p]) => p.startsWith(`${col}/`) && p.split('/').length === depth).map(([p, d]) => ({ id: p.split('/').pop(), data: d.data, v: d.version })).sort((a, b) => (a.id < b.id ? -1 : 1)) };
    },
    set(path, data) {
      check(path);
      if (!data || typeof data !== 'object' || Array.isArray(data)) fail('invalid_argument', '文档必须是对象');
      if (Buffer.byteLength(JSON.stringify(data)) > 256 * 1024) fail('invalid_argument', '文档超过 256 KiB');
      docs.set(path, { data, version: ++version });
    },
    remove(path) { check(path); docs.delete(path); version++; },
    save(filename, data) { files.push({ filename, data }); },
    ask(messages, opts) { prompts.push({ messages, opts }); return answer(messages, opts); },
    json(messages, opts) { prompts.push({ messages, opts }); return json(messages, opts); },
  };

  async function install(ctx) {
    await ctx.exposeFunction('__cloud', async (name, ...args) => {
      await new Promise(r => setTimeout(r, delay));
      try { return { ok: calls[name](...args) }; } catch (e) { return { code: e.code ?? 'unavailable', message: e.message }; }
    });
    await ctx.addInitScript(([id, seg]) => {
      const call = async (...a) => {
        const r = await window.__cloud(...a);
        if (r.code) throw { code: r.code, message: r.message };
        return r.ok;
      };
      const grammar = new RegExp(seg);
      const parity = (path, odd) => {
        const s = path.split('/');
        if (s.length % 2 !== (odd ? 1 : 0) || !s.every(x => grammar.test(x))) throw new TypeError(`路径不合法：${path}`);
      };
      const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
      const doc = path => {
        parity(path, false);
        return { id: path.split('/').pop(), path, set: d => call('set', path, JSON.parse(JSON.stringify(d))), delete: () => call('remove', path) };
      };
      const collection = path => {
        parity(path, true);
        return {
          path, doc: i => doc(`${path}/${i}`),
          onSnapshot(next, error) {
            let on = true, seen = -1;
            (async () => {
              while (on) {
                try {
                  const r = await call('list', path);
                  if (on && r.version !== seen) {
                    seen = r.version;
                    next(Object.freeze({ docs: r.docs.map(d => ({ id: d.id, exists: true, data: () => freeze(d.data) })), size: r.docs.length, empty: !r.docs.length, metadata: { fromCache: r.partial, hasPendingWrites: false } }));
                  }
                } catch (e) { error?.(e); return; }
                await new Promise(r => setTimeout(r, 250));
              }
            })();
            return () => { on = false; };
          },
        };
      };
      const sample = async (messages, opts = {}) => {
        const text = await call('ask', messages, { modelTier: opts.modelTier, webSearch: !!opts.webSearch });
        for (let i = 1; i <= 4; i++) { opts.onText?.({ text: text.slice(0, Math.ceil((text.length * i) / 4)) }); await new Promise(r => setTimeout(r, 30)); }
        return { text, sources: [], truncated: false };
      };
      sample.json = (messages, opts = {}) => call('json', messages, { modelTier: opts.modelTier, webSearch: !!opts.webSearch });
      sample.limits = async () => ({ webSearch: true });
      const kits = {
        db: { doc, collection }, user: { id: async () => id }, sample,
        downloads: { save: ({ filename, data }) => call('save', filename, typeof data === 'string' ? data : '[二进制]') },
      };
      // 发布新版本时的重载：页面先交出状态，新页面再取回。测试里用 __republish() 触发
      let give = () => null;
      const kept = sessionStorage.getItem('__hot');
      sessionStorage.removeItem('__hot');
      const hot = { snapshot: fn => { give = fn; }, data: kept ? JSON.parse(kept) : {}, ready: fn => setTimeout(() => fn(hot.data), 20) };
      window.__republish = () => { sessionStorage.setItem('__hot', JSON.stringify(give() ?? {})); location.reload(); };
      window.claude = Object.freeze({ hot, use: async name => { await new Promise(r => setTimeout(r, 60)); return kits[name] ?? null; } });
    }, [uid, SEGMENT.source]);
  }
  return { docs, files, prompts, install, body: id => { const d = [...docs].find(([p]) => p.endsWith(`/${id}`)); return d && JSON.parse(d[1].data.body); } };
}
