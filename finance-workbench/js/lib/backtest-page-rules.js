// 回测页的策略库：补充策略、分组、公式示例，以及公式的分词着色、校验和按数字寻优。
import { DSL_DOC, compile, ruleTarget } from './backtest.js';

const P = (key, label, def, min, max, step = 1) => ({ key, label, def, min, max, step });
const mirror = (up, down) => ({ entry: up, exit: down, shortEntry: down, shortExit: up });
const longOnly = (entry, exit) => ({ entry, exit, shortEntry: '', shortExit: '' });

/** 策略 → 等价公式。没有列出的策略要记录建仓后的状态，写不成条件式。 */
const RULES = {
  smaCross: p => mirror(`ma(${p.fast}) > ma(${p.slow})`, `ma(${p.fast}) < ma(${p.slow})`),
  emaTriple: p => {
    const up = `ema(${p.n1}) > ema(${p.n2}) and ema(${p.n2}) > ema(${p.n3})`, down = `ema(${p.n1}) < ema(${p.n2}) and ema(${p.n2}) < ema(${p.n3})`;
    return { entry: up, exit: `not (${up})`, shortEntry: down, shortExit: `not (${down})` };
  },
  macd: p => mirror(`macd_hist(${p.fast}, ${p.slow}, ${p.signal}) > 0`, `macd_hist(${p.fast}, ${p.slow}, ${p.signal}) < 0`),
  rsi: p => mirror(`rsi(${p.n}) < ${p.low}`, `rsi(${p.n}) > ${p.high}`),
  bollRevert: ({ n, k }) => ({ entry: `close < boll_low(${n}, ${k})`, exit: `close >= boll_mid(${n}, ${k})`, shortEntry: `close > boll_up(${n}, ${k})`, shortExit: `close <= boll_mid(${n}, ${k})` }),
  bollBreak: ({ n, k }) => ({ entry: `close > boll_up(${n}, ${k})`, exit: `close < boll_mid(${n}, ${k})`, shortEntry: `close < boll_low(${n}, ${k})`, shortExit: `close > boll_mid(${n}, ${k})` }),
  turtle: p => ({ entry: `close > highest(${p.entry})[1]`, exit: `close < lowest(${p.exit})[1]`, shortEntry: `close < lowest(${p.entry})[1]`, shortExit: `close > highest(${p.exit})[1]` }),
  momentum: ({ n, th }) => ({ entry: `roc(${n}) > ${th}%`, exit: `roc(${n}) <= ${th}%`, shortEntry: `roc(${n}) < -${th}%`, shortExit: `roc(${n}) >= -${th}%` }),
  supertrend: ({ n, k }) => mirror(`close > supertrend(${n}, ${k})`, `close < supertrend(${n}, ${k})`),
  kdj: ({ n, low, high }) => mirror(`cross(k(${n}), d(${n})) and k(${n}) < ${low}`, `crossdown(k(${n}), d(${n})) and k(${n}) > ${high}`),
  zscore: p => ({
    entry: `close < ma(${p.n}) - ${p.enter} * std(${p.n})`, exit: `close >= ma(${p.n}) - ${p.exit} * std(${p.n})`,
    shortEntry: `close > ma(${p.n}) + ${p.enter} * std(${p.n})`, shortExit: `close <= ma(${p.n}) + ${p.exit} * std(${p.n})`,
  }),
  volBreak: p => longOnly(`close > highest(${p.n})[1] and vol > ${p.k} * ma(vol, ${p.n})`, `close < ma(${p.m})`),
  obvTrend: p => mirror(`obv > ma(obv, ${p.n})`, `obv < ma(obv, ${p.n})`),
  vwapTrend: p => mirror(`close > vwap(${p.n})`, `close < vwap(${p.n})`),
  trendDip: p => longOnly(`close > ma(${p.trend}) and rsi(${p.n}) < ${p.low}`, `close > ma(${p.exit})`),
  maAdx: p => ({
    entry: `ma(${p.fast}) > ma(${p.slow}) and adx(14) > ${p.th}`, exit: `ma(${p.fast}) < ma(${p.slow})`,
    shortEntry: `ma(${p.fast}) < ma(${p.slow}) and adx(14) > ${p.th}`, shortExit: `ma(${p.fast}) > ma(${p.slow})`,
  }),
};
export const toRules = (key, params) => RULES[key]?.(params) ?? null;

/** 引擎内置之外的策略，全部由公式定义。volume 表示要用成交量。 */
export const EXTRA = [
  { key: 'volBreak', name: '放量突破', volume: true, desc: '收盘创近 n 根新高，且成交量明显超过均量时买入，跌破离场均线卖出。没有放量的突破不跟。', params: [P('n', '突破周期', 20, 5, 120), P('k', '放量倍数', 1.5, 1, 5, 0.1), P('m', '离场均线', 20, 3, 120)] },
  { key: 'obvTrend', name: 'OBV 趋势', volume: true, desc: '能量潮在自己的均线上方时做多，跌到下方时离场或做空。看的是资金方向，不是价格。', params: [P('n', '均线周期', 30, 5, 250)] },
  { key: 'vwapTrend', name: 'VWAP 趋势', volume: true, desc: '收盘高于近 n 根成交量加权均价时做多，低于时离场或做空。', params: [P('n', '周期', 20, 5, 250)] },
  { key: 'trendDip', name: '上升趋势中买回调', desc: '收盘在长期均线上方，且短周期 RSI 跌到很低时买入，回到短均线上方就卖出。只做多，持有时间短。', params: [P('trend', '趋势均线', 200, 20, 400), P('n', 'RSI 周期', 2, 2, 14), P('low', 'RSI 下限', 10, 2, 40), P('exit', '离场均线', 5, 2, 30)] },
  { key: 'maAdx', name: '均线 + 趋势强度', desc: '短均线在长均线上方，且 ADX 说明趋势够强时才进场，均线反转离场。用来躲开横盘。', valid: p => p.fast < p.slow, params: [P('fast', '短均线', 10, 2, 120), P('slow', '长均线', 30, 5, 250), P('th', 'ADX 门槛', 20, 5, 50)] },
].map(s => ({ ...s, signal: (bars, params) => ruleTarget(RULES[s.key]({ ...Object.fromEntries(s.params.map(p => [p.key, p.def])), ...params }), bars) }));

export const GROUPS = [
  { name: '趋势', keys: ['smaCross', 'emaTriple', 'macd', 'supertrend', 'maAtr'] },
  { name: '均值回归', keys: ['rsi', 'bollRevert', 'kdj', 'zscore'] },
  { name: '突破', keys: ['turtle', 'bollBreak'] },
  { name: '动量', keys: ['momentum'] },
  { name: '量价', keys: ['volBreak', 'obvTrend', 'vwapTrend'] },
  { name: '组合条件', keys: ['trendDip', 'maAdx'] },
  { name: '仓位管理', keys: ['volTarget', 'dca', 'grid', 'buyHold'] },
];

const ma = (...n) => ({ key: 'ma', params: Object.fromEntries([0, 1, 2, 3].map(i => [`n${i + 1}`, n[i] ?? 0])) });
const STUDIES = {
  smaCross: p => ({ overlays: [ma(p.fast, p.slow)] }),
  emaTriple: p => ({ overlays: [{ key: 'ema', params: { n1: p.n1, n2: p.n2, n3: p.n3, n4: 0 } }] }),
  macd: p => ({ panes: [{ key: 'macd', params: p }] }),
  rsi: p => ({ panes: [{ key: 'rsi', params: { n1: p.n, n2: 0, n3: 0 } }] }),
  bollRevert: p => ({ overlays: [{ key: 'boll', params: p }] }),
  bollBreak: p => ({ overlays: [{ key: 'boll', params: p }] }),
  turtle: p => ({ overlays: [{ key: 'donchian', params: { n: p.entry } }] }),
  momentum: p => ({ panes: [{ key: 'roc', params: { n: p.n, m: 0 } }] }),
  supertrend: p => ({ overlays: [{ key: 'supertrend', params: p }] }),
  kdj: p => ({ panes: [{ key: 'kdj', params: { n: p.n } }] }),
  zscore: p => ({ overlays: [{ key: 'boll', params: { n: p.n, k: p.enter } }] }),
  volTarget: p => ({ panes: [{ key: 'hv', params: { n1: p.n, n2: 0 } }] }),
  maAtr: p => ({ overlays: [ma(p.n)] }),
  volBreak: p => ({ overlays: [{ key: 'donchian', params: { n: p.n } }] }),
  obvTrend: p => ({ panes: [{ key: 'obv', params: { m: p.n } }] }),
  vwapTrend: p => ({ overlays: [{ key: 'vwap', params: p }] }),
  trendDip: p => ({ overlays: [ma(p.trend, p.exit)], panes: [{ key: 'rsi', params: { n1: p.n, n2: 0, n3: 0 } }] }),
  maAdx: p => ({ overlays: [ma(p.fast, p.slow)], panes: [{ key: 'adx', params: {} }] }),
};
/** K 线图上应当画出的指标，与策略参数一致。公式策略按用到的函数推断。 */
export function studiesOf(key, params, code) {
  if (STUDIES[key]) return STUDIES[key](params);
  const text = Object.values(code ?? {}).join(' '), uses = re => [...new Set([...text.matchAll(re)].map(m => +m[1]))];
  const mas = uses(/\b(?:sma|ma)\((?:close\s*,\s*)?(\d+)\)/g).slice(0, 4), emas = uses(/\bema\((?:close\s*,\s*)?(\d+)\)/g).slice(0, 4), rsis = uses(/\brsi\((?:close\s*,\s*)?(\d+)\)/g).slice(0, 3);
  return {
    overlays: [mas.length && ma(...mas), emas.length && { ...ma(...emas), key: 'ema' }, /\bboll_/.test(text) && { key: 'boll', params: {} }].filter(Boolean),
    panes: [rsis.length && { key: 'rsi', params: { n1: rsis[0], n2: rsis[1] ?? 0, n3: rsis[2] ?? 0 } }, /\bmacd_/.test(text) && { key: 'macd', params: {} }].filter(Boolean),
  };
}

export const EXAMPLES = [
  { name: '双均线金叉死叉', code: { entry: 'cross(ma(10), ma(30))', exit: 'crossdown(ma(10), ma(30))' } },
  { name: '站上 200 日线就持有', kind: 'target', code: { target: 'close > ma(200)' } },
  { name: '海龟突破', code: { entry: 'close > highest(20)[1]', exit: 'close < lowest(10)[1]' } },
  { name: '连跌三天买，反弹到 5 日线卖', code: { entry: 'close < close[1] and close[1] < close[2] and close[2] < close[3]', exit: 'close > ma(5)' } },
  { name: '长期向上时买 RSI 超跌', code: { entry: 'close > ma(200) and rsi(2) < 10', exit: 'close > ma(5)' } },
  { name: '放量突破', code: { entry: 'close > highest(20)[1] and vol > 1.5 * ma(vol, 20)', exit: 'close < ma(20)' } },
  { name: '缩量回踩 60 日线', code: { entry: 'close > ma(60) and low < 1.01 * ma(60) and vol < 0.8 * ma(vol, 20)', exit: 'close < 0.97 * ma(60) or close > highest(20)[1]' } },
  { name: 'MACD 零轴上方金叉', code: { entry: 'cross(macd_dif, macd_dea) and macd_dif > 0', exit: 'crossdown(macd_dif, macd_dea)' } },
  { name: '布林带收窄后突破', code: { entry: 'close > boll_up(20, 2) and (boll_up[1] - boll_low[1]) / boll_mid[1] < 6%', exit: 'close < boll_mid(20, 2)' } },
  { name: '趋势强时才跟均线', code: { entry: 'ma(10) > ma(50) and adx(14) > 25', exit: 'ma(10) < ma(50)' } },
  { name: '多空动量', short: true, code: { entry: 'roc(60) > 5%', exit: 'roc(60) < 0', shortEntry: 'roc(60) < -5%', shortExit: 'roc(60) > 0' } },
  { name: '三条均线分档加仓', kind: 'target', code: { target: '(count(close > ma(20), 1) + count(close > ma(60), 1) + count(close > ma(120), 1)) / 3' } },
  { name: '波动越大仓位越低', kind: 'target', code: { target: 'min(1, 1% / (atr(14) / close))' } },
  { name: '创一年新高后持有，跌 10% 离场', code: { entry: 'close >= highest(close, 250)', exit: 'close < 0.9 * highest(close, 250)' } },
];

// ───────────────────────── 分词、校验、改数字 ─────────────────────────

const FUNCS = new Set(DSL_DOC.filter(d => d.sig.startsWith(`${d.name}(`)).map(d => d.name));
const FIELDS = new Set(['close', 'open', 'high', 'low', 'vol', 'volume', 'c', 'o', 'h', 'l', 'v']);
const TOKEN = /(\s+)|(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([a-z_][a-z0-9_]*|[\u4e00-\u9fff]+)|(>=|<=|==|!=|<>|&&|\|\||[><=+\-*/()[\],!%])|([\s\S])/giy;

/** 分成带类型的小段，只用来着色和找数字，对错由 compile 判断：num fn field word op space bad。 */
export function lex(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map(m => {
    const w = m[0].toLowerCase();
    const kind = m[1] ? 'space' : m[2] ? 'num' : m[3] ? (/^(and|or|not)$/.test(w) ? 'word' : FIELDS.has(w) ? 'field' : FUNCS.has(w) ? 'fn' : 'bad') : m[4] ? 'op' : 'bad';
    return { text: m[0], pos: m.index, kind };
  });
}

/** 校验一条公式 → {type} 或 {error, pos}；bool 表示这里只能写条件。 */
export function checkRule(text, bool) {
  if (!text?.trim()) return {};
  try {
    const { type } = compile(text);
    return bool && type === 'num' ? { error: '这里要写条件，例如 close > ma(20)', pos: 0 } : { type };
  } catch (e) { return { error: e.message, pos: e.pos ?? 0 }; }
}

const ARG = { n: '20', x: 'close', a: 'ma(5)', b: 'ma(20)', 条件: 'close > open' };
/** 函数说明 → 可以直接插入的写法，如 rsi(14)。运算符类没有。 */
export function sampleOf({ name, sig }) {
  if (name === '[n]') return '[1]';
  if (!FUNCS.has(name)) return FIELDS.has(name) ? name : '';
  const args = sig.slice(name.length + 1, -1).split(', ').filter(a => a && a !== '…' && !a.endsWith('?') && !a.startsWith('x='));
  return `${name}(${args.map(a => a.split('=')[1] ?? ARG[a] ?? '1').join(', ')})`;
}

export const partsOf = kind => (kind === 'target' ? ['target'] : ['entry', 'exit', 'shortEntry', 'shortExit']);

/** 找出公式里可以拿来寻优的数字。同一处写法（如买卖条件里都有的 ma(10)）合成一个参数，一起改；[n] 里的不算。 */
export function numbersIn(kind, code) {
  const found = new Map();
  for (const part of partsOf(kind)) {
    const text = code?.[part] ?? '', toks = lex(text).filter(t => t.kind !== 'space'), stack = [];
    toks.forEach((t, i) => {
      if (t.text === '(') stack.push({ call: toks[i - 1]?.kind === 'fn' ? toks[i - 1] : null, arg: 0 });
      else if (t.text === '[') stack.push({ lag: true });
      else if (t.text === ')' || t.text === ']') stack.pop();
      else if (t.text === ',' && stack.length) stack.at(-1).arg++;
      if (t.kind !== 'num' || stack.some(s => s.lag)) return;
      const top = stack.at(-1), pct = toks[i + 1]?.text === '%' ? '%' : '', prev = toks[i - 1]?.text ?? '';
      const where = top?.call ? `${top.call.text.toLowerCase()}(` : ['(', ',', ''].includes(prev) ? '' : prev;
      const same = `${where}${top?.call ? top.arg : ''}:${t.text}${pct}`;
      if (!found.has(same)) {
        const def = +t.text, whole = Number.isInteger(def) && !t.text.includes('.'), digits = t.text.split('.')[1]?.length ?? 0, alone = top?.call && !top.arg && toks[i + 1]?.text === ')';
        found.set(same, {
          key: `n${found.size}`, def, min: top?.call && whole ? 1 : 0, max: top?.call && whole ? 1000 : Math.max(1, def * 20), step: whole ? 1 : 10 ** -digits, spots: [],
          label: alone ? `${where}${t.text})` : top?.call ? `${top.call.text} 的 ${t.text}` : `${where} ${t.text}${pct}`.trim(),
        });
      }
      found.get(same).spots.push({ part, pos: t.pos, len: t.text.length });
    });
  }
  return [...found.values()];
}

/** 把数字换成新值，返回新的公式。 */
export function withNumbers(kind, code, values) {
  const out = { ...code }, spots = numbersIn(kind, code).flatMap(p => p.spots.map(s => ({ ...s, value: values[p.key] ?? p.def })));
  for (const s of spots.sort((a, b) => b.pos - a.pos)) out[s.part] = out[s.part].slice(0, s.pos) + String(s.value) + out[s.part].slice(s.pos + s.len);
  return out;
}

/** 公式 → 策略对象，参数是公式里的数字。写错时抛 RuleError。 */
export function ruleStrategy(kind, code) {
  const target = kind === 'target';
  const signal = (bars, params) => {
    const c = params ? withNumbers(kind, code, params) : code;
    return target ? compile(c.target)(bars).map(Number) : ruleTarget(Object.fromEntries(partsOf(kind).map(k => [k, c[k]])), bars);
  };
  signal([]);
  if (!target && !code.entry?.trim() && !code.shortEntry?.trim()) throw new Error('先写买入条件');
  const text = partsOf(kind).map(k => code[k] ?? '').join('|');
  return { key: 'formula', name: '公式策略', sig: `${kind}|${text.replace(/\d+\.?\d*/g, '#')}`, params: numbersIn(kind, code), signal, volume: /\b(vol|volume|v|obv|vwap)\b/i.test(text) };
}
