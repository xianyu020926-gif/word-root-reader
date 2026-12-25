// 真实历史样本：读取 data/history*.json 并解码成 K 线。来源、许可和文件格式见 data/README.md。
const DAY = 86400000;
const FILES = ['history.json', 'history-long.json'];

/** 一条序列（已并入交易日历的 t0、dt）→ [{t,o,h,l,c,v}]。只有收盘价的序列开高低都等于收盘、成交量为 0 */
export function decodeSeries(s) {
  const k = 10 ** s.scale;
  const out = new Array(s.c.length);
  let t = Date.parse(`${s.t0}T00:00:00Z`);
  let c = 0;
  for (let i = 0; i < s.c.length; i++) {
    const prev = c;
    t += parseInt(s.dt[i], 36) * DAY;
    c += s.c[i];
    if (s.ohlc) {
      const o = prev + s.o[i];
      out[i] = { t, o: o / k, h: (Math.max(o, c) + s.h[i]) / k, l: (Math.min(o, c) - s.l[i]) / k, c: c / k, v: s.v[i] * s.vUnit };
    } else {
      const x = c / k;
      out[i] = { t, o: x, h: x, l: x, c: x, v: 0 };
    }
  }
  return out;
}

const toInst = s => ({
  symbol: s.symbol, name: s.name, en: s.en, type: 'history', kind: s.kind, currency: s.currency, sector: s.sector, dp: s.dp, lot: 1, source: 'history',
  from: s.from, to: s.to, ohlc: s.ohlc, origin: s.origin, license: s.license,
  desc: `真实历史日线，${s.from} 至 ${s.to}。${s.note}。来源：${s.origin}。`,
});

/** 解析文件内容；K 线在第一次用到时才解码，之后复用 */
export function openHistory(file) {
  if (file?.version !== 1 || !Array.isArray(file.series)) throw new Error('历史数据文件格式不对');
  const series = new Map(file.series.map(s => [s.symbol, { ...s, ...file.calendars[s.cal] }]));
  const cache = new Map();
  return {
    instruments: [...series.values()].map(toInst),
    barsOf(symbol) {
      if (!series.has(symbol)) return [];
      if (!cache.has(symbol)) cache.set(symbol, decodeSeries(series.get(symbol)));
      return cache.get(symbol);
    },
  };
}

async function readJson(url) {
  if (new URL(url).protocol === 'file:') { // 在 Node 里直接用（测试）
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(new URL(url), 'utf8'));
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`历史数据读取失败（${res.status}）`);
  return res.json();
}

/** → {instruments, barsOf(symbol)} */
export const loadHistoryFile = async url => openHistory(await readJson(url));

/** → Map(symbol → {inst, bars})。主文件必须读到；补充文件读不到就只用主文件 */
export async function loadHistory() {
  const [main, extra] = await Promise.all(FILES.map((name, i) => {
    const file = loadHistoryFile(new URL(`../../data/${name}`, import.meta.url).href);
    return i ? file.catch(() => null) : file;
  }));
  const out = new Map();
  for (const f of [main, extra]) {
    for (const inst of f?.instruments ?? []) out.set(inst.symbol, { inst, get bars() { return f.barsOf(inst.symbol); } });
  }
  return out;
}
