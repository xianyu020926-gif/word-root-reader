// CSV 读写与识别：通用解析、K 线、交易流水、文件编码。纯函数，认不出来时返回空结果。

const isNum = Number.isFinite;
const stripBom = s => s.replace(/^\uFEFF+/, '');
const nfkc = s => String(s ?? '').normalize('NFKC').trim();

/* ───────────── 通用解析（RFC 4180） ───────────── */

/** 逐单元格切分：支持引号、引号内换行、"" 转义、CRLF / LF / CR，引号未闭合时读到文件末尾。 */
function records(text, delimiter) {
  const out = [], n = text.length;
  let row = [], i = 0;
  while (i < n) {
    let cell = '';
    if (text[i] === '"') {
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) { cell += text.slice(i); i = n; break; }
        cell += text.slice(i, q);
        i = q + 1;
        if (text[i] !== '"') break;
        cell += '"';
        i++;
      }
    }
    let j = i;
    while (j < n && text[j] !== delimiter && text[j] !== '\n' && text[j] !== '\r') j++;
    row.push(cell + text.slice(i, j));
    i = j;
    if (i < n && text[i] === delimiter) {
      if (++i === n) row.push('');
      continue;
    }
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    i++;
    out.push(row);
    row = [];
  }
  if (row.length) out.push(row);
  return out.filter(r => r.length > 1 || r[0].trim() !== '');
}

const DELIMITERS = ['\t', ';', ',', '|'];

/** 猜分隔符：首行必须出现，且多数行里的个数相同。制表符和分号优先，因为逗号可能是千分位或小数点。 */
export function sniff(text) {
  const src = stripBom(String(text ?? '')), limit = Math.min(src.length, 65536);
  const lines = [];
  let quoted = false, count = [0, 0, 0, 0], blank = true;
  for (let i = 0; i < limit && lines.length < 40; i++) {
    const ch = src[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (!blank) lines.push(count);
      count = [0, 0, 0, 0];
      blank = true;
      continue;
    } else if (!quoted) {
      const k = DELIMITERS.indexOf(ch);
      if (k >= 0) count[k]++;
    }
    if (ch.trim()) blank = false;
  }
  if (!blank && lines.length < 40) lines.push(count);
  if (!lines.length) return ',';
  for (let k = 0; k < DELIMITERS.length; k++) {
    const first = lines[0][k];
    if (first && lines.filter(l => l[k] === first).length >= lines.length * 0.8) return DELIMITERS[k];
  }
  const most = Math.max(...lines[0]);
  return most ? DELIMITERS[lines[0].indexOf(most)] : ',';
}

/**
 * 解析 CSV 文本。分隔符默认自动识别（逗号、分号、制表符、竖线）。
 * @returns {{header: string[], rows: string[][], delimiter: string}} rows 是字符串数组的数组，短行按表头补齐空串；header:false 时首行也算数据
 */
export function parse(text, { delimiter, header = true } = {}) {
  const src = stripBom(String(text ?? ''));
  const d = delimiter || sniff(src);
  const all = records(src, d);
  const head = header ? all.shift() ?? [] : [];
  const width = head.length;
  return { header: head.map(h => h.trim()), rows: all.map(r => (r.length < width ? [...r, ...new Array(width - r.length).fill('')] : r)), delimiter: d };
}

/** 把 parse 的结果转成对象数组，键为表头。 */
export function toObjects({ header = [], rows = [] } = {}) {
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/* ───────────── 导出 ───────────── */

const NUMERIC = /^[+-]?(\d+(,\d{3})*(\.\d*)?|\.\d+)(e[+-]?\d+)?%?$/i;

function cellText(v) {
  if (v === null || v === undefined || (typeof v === 'number' && !isNum(v))) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // 表格软件会把这些开头的文本当公式执行
  return /^[=+\-@\t\r]/.test(s) && !NUMERIC.test(s) ? `'${s}` : s;
}

/**
 * 生成 CSV（行尾 CRLF）。
 * cols：字符串数组（键名即表头），或 [{key, label, value?(row)}]；省略时取对象的全部键。rows 也可以是数组的数组，此时 cols 只当表头。
 * 以 = + - @ 开头且不是数字的单元格前会加 '，防止公式注入；bom:true 让 Excel 按 UTF-8 打开中文。
 */
export function stringify(rows, cols, { delimiter = ',', bom = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const spec = (cols ?? [...new Set(list.flatMap(r => (Array.isArray(r) || !r ? [] : Object.keys(r))))]).map(c => (typeof c === 'object' && c ? c : { key: c, label: c }));
  const quote = v => {
    const s = cellText(v);
    return s.includes(delimiter) || /["\r\n]/.test(s) || s !== s.trim() ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = spec.length ? [spec.map(c => quote(c.label ?? c.key))] : [];
  for (const r of list) {
    lines.push(Array.isArray(r) ? r.map(quote) : spec.map(c => quote(typeof c.value === 'function' ? c.value(r) : r?.[c.key])));
  }
  return (bom ? '\uFEFF' : '') + lines.map(l => l.join(delimiter)).join('\r\n') + (lines.length ? '\r\n' : '');
}

/* ───────────── 单元格：数字与日期 ───────────── */

/** 去掉导出软件加的外壳：="000001"、防注入的前导撇号、首尾空白。 */
export function cleanCell(v) {
  const s = String(v ?? '').trim();
  const m = /^="(.*)"$/.exec(s);
  return m ? m[1].trim() : s.replace(/^'(?=[=+\-@])/, '');
}

const SCALE = { k: 1e3, m: 1e6, b: 1e9, t: 1e12, 千: 1e3, 万: 1e4, 萬: 1e4, 百万: 1e6, 亿: 1e8, 億: 1e8, 万亿: 1e12, 兆: 1e12 };

/** 读数字：千分位、货币符号、1.2M / 3.4万、百分号（折成小数）、括号或 △ 表示的负数。comma:true 表示逗号是小数点。认不出返回 NaN。 */
export function parseNumber(v, { comma = false } = {}) {
  if (typeof v === 'number') return isNum(v) ? v : NaN;
  let s = nfkc(cleanCell(v)).replace(/[−–]/g, '-').replace(/\s/g, '');
  if (!s) return NaN;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/^[△▲]/.test(s)) { sign = -sign; s = s.slice(1); }
  s = s.replace(/(CNY|RMB|USD|HKD|JPY|EUR|GBP|HK\$|US\$|JP¥|[¥$€£₩]|元|円|股|手|份|张|株|口)/gi, '');
  s = comma ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[kmbt]|百万|万亿|[千万萬亿億兆])?$/i.exec(s);
  if (!m) return NaN;
  const unit = m[2] === '%' ? 0.01 : m[2] ? SCALE[m[2].toLowerCase()] : 1;
  return sign * Number(m[1]) * unit;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const fullYear = y => (y.length > 2 ? +y : +y + (+y < 70 ? 2000 : 1900));

function validDate(y, m, d) {
  if (!(y >= 1800 && y <= 2300 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
}

/** 拆出日期与时间。12/24/2026 这类写法返回 ambiguous:[a,b]，由整列共同决定谁是月份。 */
function splitDate(v) {
  const s = nfkc(cleanCell(v));
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/.exec(s) || /^(\d{4})(\d{2})(\d{2})(?=$|\D|\d{4}$|\d{6}$)/.exec(s);
  let y, mo, d, rest;
  if (m) {
    [y, mo, d] = [+m[1], +m[2], +m[3]];
  } else if ((m = /^\d{10}$|^\d{13}$/.exec(s))) {
    const t = new Date(s.length === 13 ? +s : +s * 1000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), time: t.getUTCHours() * 60 + t.getUTCMinutes(), epoch: +t };
  } else if ((m = /^(?:[a-z]{3,9},?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(s)) && MONTHS[m[1].toLowerCase()]) {
    [y, mo, d] = [+m[3], MONTHS[m[1].toLowerCase()], +m[2]];
  } else if ((m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*\.?[\s,-]+(\d{4}|\d{2})\b/i.exec(s)) && MONTHS[m[2].toLowerCase()]) {
    [y, mo, d] = [fullYear(m[3]), MONTHS[m[2].toLowerCase()], +m[1]];
  } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(s))) {
    return { ambiguous: [+m[1], +m[2]], y: fullYear(m[3]), time: clock(s.slice(m[0].length)) };
  } else if (/^[3-6]\d{4}(\.\d+)?$/.test(s)) {
    // Excel 把日期存成 1899-12-30 起的天数
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 86400000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), time: Math.round((+s % 1) * 1440) };
  } else return null;
  rest = s.slice(m[0].length);
  return validDate(y, mo, d) ? { y, m: mo, d, time: clock(rest) } : null;
}

/** 时间 → 当天第几分钟；没有时间返回 0。 */
function clock(s) {
  const m = /(\d{1,2}):(\d{2})/.exec(s) || /^\s*(\d{2})(\d{2})(?:\d{2})?$/.exec(s);
  if (!m) return 0;
  const h = +m[1] % 12 + (/pm|下午|午後/i.test(s) || (+m[1] >= 12 && !/am|上午|午前/i.test(s)) ? 12 : 0);
  return h * 60 + +m[2];
}

/**
 * 判断整列是 月/日 还是 日/月：有大于 12 的数就能定；都不大于 12 时，取相邻间隔更短也更均匀的读法。
 * 没有歧义写法时返回空串。
 */
function dateOrder(parts) {
  const list = parts.filter(p => p?.ambiguous);
  if (!list.length) return '';
  const first = list.some(p => p.ambiguous[0] > 12), second = list.some(p => p.ambiguous[1] > 12);
  if (first !== second) return first ? 'dmy' : 'mdy';
  const cost = order => {
    const t = list.map(p => { const [a, b] = order === 'mdy' ? p.ambiguous : [p.ambiguous[1], p.ambiguous[0]]; return Date.UTC(p.y, a - 1, b); });
    const gaps = t.slice(1).map((x, i) => Math.abs(x - t[i]) / 86400000).sort((a, b) => a - b);
    if (!gaps.length) return 0;
    const middle = Math.max(1, gaps[gaps.length >> 1]);
    return gaps.reduce((a, b) => a + b, 0) * (1 + gaps[gaps.length - 1] / middle);
  };
  return cost('dmy') < cost('mdy') ? 'dmy' : 'mdy';
}

function settleDate(p, order) {
  if (!p) return null;
  if (!p.ambiguous) return p;
  const [m, d] = order === 'dmy' ? [p.ambiguous[1], p.ambiguous[0]] : p.ambiguous;
  return validDate(p.y, m, d) ? { y: p.y, m, d, time: p.time } : null;
}

/** 整列一起读日期。返回 [{y,m,d,time}|null]，time 是当天第几分钟。 */
export function readDates(cells) {
  const parts = cells.map(splitDate), order = dateOrder(parts);
  return Object.assign(parts.map(p => settleDate(p, order)), { order });
}

const pad = n => String(n).padStart(2, '0');
export const dateText = p => `${p.y}-${pad(p.m)}-${pad(p.d)}`;
export const timeText = p => `${pad(Math.floor(p.time / 60))}:${pad(p.time % 60)}`;

/* ───────────── 表头识别 ───────────── */

const headKey = s => nfkc(s).toLowerCase().replace(/[(（[].*?[)）\]]/g, '').replace(/[\s_.:：*]/g, '');

/** aliases：{字段: [别名…]}，靠前的别名优先。返回 {字段: 列号}，没有的字段为 -1。 */
export function matchHeader(cells, aliases) {
  const keys = cells.map(headKey), out = {};
  for (const [field, names] of Object.entries(aliases)) {
    out[field] = -1;
    for (const name of names) {
      const i = keys.indexOf(headKey(name));
      if (i >= 0) { out[field] = i; break; }
    }
  }
  return out;
}

/** 跳过文件开头的说明行，找到真正的表头，再按它的分隔符解析余下内容。 */
export function locateTable(text, aliases, accept) {
  const src = stripBom(String(text ?? ''));
  let at = 0;
  for (let tried = 0; at < src.length && tried < 60; tried++) {
    const m = /\r\n|\n|\r/.exec(src.slice(at, at + 20000));
    const end = m ? at + m.index : src.length, line = src.slice(at, end);
    const next = m ? end + m[0].length : src.length;
    if (line.trim()) {
      for (const d of [...DELIMITERS.filter(x => line.includes(x)), ' ']) {
        const cells = d === ' ' ? line.trim().split(/\s+/) : records(line, d)[0] ?? [];
        if (cells.length < 2) continue;
        const cols = matchHeader(cells, aliases);
        if (!accept(cols)) continue;
        const body = src.slice(next);
        const rows = d === ' ' ? body.split(/\r\n|\n|\r/).filter(l => l.trim()).map(l => l.trim().split(/\s+/)) : records(body, d);
        return { header: cells.map(c => c.trim()), cols, rows: rows.map(r => r.map(cleanCell)), delimiter: d };
      }
    }
    at = next;
  }
  return null;
}

/* ───────────── K 线 ───────────── */

const BAR_COLS = {
  date: ['日期', '交易日期', '交易日', '净值日期', '日期时间', '日付', '日付け', '年月日', '日時', 'date', 'datetime', 'trade date', 'timestamp', 'day', '时间', '时刻', '時間', '交易时间', 'time', 'open time'],
  time: ['时间', '时刻', '時刻', '時間', 'time'],
  open: ['开盘', '开盘价', '今开', '开', '始値', 'open', 'open price', 'o'],
  high: ['最高', '最高价', '高', '高値', 'high', 'high price', 'h'],
  low: ['最低', '最低价', '低', '安値', 'low', 'low price', 'l'],
  close: ['收盘', '收盘价', '收', '終値', 'close', 'close price', 'close/last', 'last', 'price', 'c', '最新价', '最新', '价格', '单位净值', '净值', '基準価額', 'nav', 'value'],
  adj: ['adj close', 'adjclose', 'adjusted close', '调整后收盘', '后复权收盘', '調整後終値'],
  volume: ['成交量', '总手', '交易量', '量', '出来高', '売買高', 'volume', 'vol', 'v'],
};

function barFormat(header, cols, text, delimiter) {
  const has = name => matchHeader(header, { x: [name] }).x >= 0;
  if (cols.adj >= 0) return 'Yahoo Finance';
  if (has('close/last')) return 'Nasdaq';
  if ((has('price') && (has('vol') || has('change %'))) || (has('交易量') && has('涨跌幅')) || (has('日付け') && has('変化率 %'))) return 'Investing.com';
  if (/数据来源\s*[:：]?\s*通达信/.test(text)) return '通达信';
  if (has('总手') || (has('涨幅') && has('振幅'))) return '同花顺';
  if (has('换手率') && has('涨跌额')) return '东方财富';
  if (has('单位净值') || has('净值日期')) return '基金净值';
  if (delimiter === ' ') return '空格分隔文本';
  return '通用 CSV';
}

/**
 * 识别并读取 K 线文件，结果按时间升序、去重。
 * 兼容中 / 英 / 日表头、Yahoo、Investing.com、Nasdaq、同花顺、东方财富、通达信、基金净值；没有表头时按 日期,开,高,低,收,量 或 日期,收 猜。
 * 日线 t = Date.UTC(年,月,日)。分钟数据默认合并成日线（本应用导入只用日线）；intraday:true 时保留，时间按北京时间理解，与 barLabel 一致。
 * adjusted:true 时用 Adj Close 把开高低收一起复权。
 * @returns {{bars: {t,o,h,l,c,v}[], format: string, skipped: number, duplicates: number, interval: '1d'|'intraday', merged: boolean, closeOnly: boolean, dateOrder: string}}
 */
export function parseBars(text, { adjusted = false, intraday = false } = {}) {
  const src = stripBom(String(text ?? ''));
  const none = { bars: [], format: '', skipped: 0, duplicates: 0, interval: '1d', merged: false, closeOnly: false, dateOrder: '' };
  let table = locateTable(src, BAR_COLS, c => c.date >= 0 && c.close >= 0 && c.close !== c.date);
  let format = table && barFormat(table.header, table.cols, src, table.delimiter);
  if (!table) {
    const { rows, delimiter } = parse(src, { header: false });
    const first = rows.find(r => splitDate(r[0]) && isNum(parseNumber(r[1])));
    if (!first) return none;
    const cols = first.length >= 5 ? { date: 0, time: -1, open: 1, high: 2, low: 3, close: 4, adj: -1, volume: first.length > 5 ? 5 : -1 }
      : { date: 0, time: -1, open: -1, high: -1, low: -1, close: 1, adj: -1, volume: first.length > 2 ? 2 : -1 };
    table = { cols, rows: rows.map(r => r.map(cleanCell)), delimiter };
    format = '无表头 CSV';
  }

  const { cols, rows, delimiter } = table;
  const priceCols = [cols.open, cols.high, cols.low, cols.close].filter(i => i >= 0);
  // 欧洲写法 1.234,56：小数逗号只在分号或制表符分隔的文件里可能出现
  const comma = delimiter !== ',' && rows.some(r => priceCols.some(i => /^-?\d+(\.\d{3})*,(\d{1,2}|\d{4,})$/.test(r[i] ?? '')));
  const num = (r, i) => (i >= 0 ? parseNumber(r[i], { comma }) : NaN);
  const dates = readDates(rows.map(r => r[cols.date]));
  const separateTime = cols.time >= 0 && cols.time !== cols.date;

  let skipped = 0;
  const list = [];
  rows.forEach((r, k) => {
    const when = dates[k], c = num(r, cols.close);
    if (!when || !isNum(c)) {
      if (r.filter(x => x !== '').length > 1) skipped++;
      return;
    }
    const time = when.time || (separateTime ? clock(` ${r[cols.time]}`) : 0);
    // 停牌日有的软件把开高低写成 0，按收盘价补
    const fill = (x, alt) => (isNum(x) && !(x === 0 && c !== 0) ? x : alt);
    const o = fill(num(r, cols.open), c);
    const v = num(r, cols.volume);
    const h = Math.max(fill(num(r, cols.high), Math.max(o, c)), o, c), l = Math.min(fill(num(r, cols.low), Math.min(o, c)), o, c);
    const adj = num(r, cols.adj), k2 = adjusted && isNum(adj) && c ? adj / c : 1;
    list.push({ day: Date.UTC(when.y, when.m - 1, when.d), time, epoch: when.epoch, o: o * k2, h: h * k2, l: l * k2, c: c * k2, v: isNum(v) ? v : 0 });
  });
  if (!list.length) return { ...none, format, skipped };

  if (list[0].day + list[0].time > list[list.length - 1].day + list[list.length - 1].time) list.reverse();
  const minutes = new Set(list.map(b => b.day)).size < new Set(list.map(b => b.day + b.time * 60000)).size;
  const keep = minutes && intraday;
  const stamp = b => (keep ? b.epoch ?? b.day + b.time * 60000 - 8 * 3600000 : b.day);
  const order = list.map((b, i) => ({ b, i })).sort((x, y) => x.b.day - y.b.day || x.b.time - y.b.time || x.i - y.i);

  const bars = [];
  let duplicates = 0, lastTime = NaN;
  for (const { b } of order) {
    const t = stamp(b), prev = bars[bars.length - 1], row = { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    if (prev?.t !== t) bars.push(row);
    else if (minutes && !keep && b.time !== lastTime) {
      prev.h = Math.max(prev.h, b.h); prev.l = Math.min(prev.l, b.l); prev.c = b.c; prev.v += b.v;
    } else {
      duplicates++;
      if (!minutes || keep) bars[bars.length - 1] = row;
    }
    lastTime = b.time;
  }
  const closeOnly = cols.open < 0 && cols.high < 0 && cols.low < 0;
  return { bars, format, skipped: skipped + duplicates, duplicates, interval: keep ? 'intraday' : '1d', merged: minutes && !keep, closeOnly, dateOrder: dates.order };
}

/* ───────────── 交易流水 ───────────── */

const TX_COLS = {
  date: ['日期', '成交日期', '交易日期', '发生日期', '成交时间', '交易时间', '時間', '約定日', '取引日', 'date', 'trade date', 'transaction date', 'time'],
  type: ['类型', '操作', '买卖', '买卖标志', '买卖方向', '交易类型', '业务名称', '业务类型', '方向', '売買', '売買区分', '取引区分', '取引', 'type', 'action', 'side', 'transaction type'],
  symbol: ['代码', '证券代码', '股票代码', '基金代码', '标的', '銘柄コード', 'コード', 'symbol', 'ticker', 'code', '銘柄'],
  name: ['名称', '证券名称', '股票名称', '基金名称', '銘柄名', 'name', 'security'],
  qty: ['数量', '成交数量', '股数', '份额', '成交份额', '确认份额', '发生数量', '約定数量', '株数', '口数', 'qty', 'quantity', 'shares', 'units'],
  price: ['价格', '成交价格', '成交均价', '成交价', '单价', '确认净值', '净值', '約定単価', '単価', '約定価格', 'price', 'trade price', 'unit price'],
  fee: ['费用', '手续费', '佣金', '交易费用', '手数料', 'fee', 'fees', 'commission'],
  tax: ['税费', '印花税', '税', '税金', 'tax', 'taxes', 'stamp duty', 'withholding tax'],
  other: ['过户费', '其他费', '其他费用', '其他杂费', '规费', 'other fees'],
  amount: ['金额', '发生金额', '成交金额', '清算金额', '确认金额', '金額', '約定金額', '受渡金額', 'amount', 'total', 'net amount', 'value'],
  currency: ['币种', '货币', '通貨', 'currency', 'ccy'],
  ratio: ['拆分比例', '拆股比例', '比例', '分割比率', 'ratio', 'split ratio'],
  note: ['备注', '说明', '摘要', 'メモ', 'note', 'notes', 'memo', 'comment', 'description'],
};

// 顺序有讲究："红利再投"是买入，"证券转银行"含"转"和"银行"
const TX_TYPES = [
  ['buy', /红利再投|分红再投/], ['withdraw', /证券转银行|银行转取|转出|出金|取出|提现|withdraw|cash out|transfer out/i],
  ['deposit', /银行转证券|银行转存|转入|入金|存入|充值|deposit|cash in|transfer in|contribution|funding/i], ['transfer', /银证|转账|transfer/i],
  ['split', /拆股|拆分|送股|转增|合股|缩股|红股|split|分割|併合/i], ['dividend', /分红|股息|红利|派息|dividend|\bdiv\b|配当|分配金/i],
  ['interest', /利息|结息|interest|金利|利子/i], ['fee', /费|fee|手数料|commission/i],
  ['sell', /卖|赎回|sell|sold|^s$|売|redeem|redemption/i], ['buy', /买|申购|认购|定投|buy|bought|^b$|purchase|買|購入/i],
];
const SUFFIX_CCY = [[/\.HK$/i, 'HKD'], [/\.(T|TYO|JP)$/i, 'JPY'], [/\.(US|N|O|OQ)$/i, 'USD'], [/\.(SH|SS|SZ|BJ)$/i, 'CNY'], [/\.L$/i, 'GBP'], [/\.TW$/i, 'TWD'], [/\.KS$/i, 'KRW']];
const CCY_NAME = [[/人民币|CNY|RMB|CNH/i, 'CNY'], [/美元|USD|米ドル|美金/i, 'USD'], [/港/, 'HKD'], [/日元|日円|JPY|^円$/i, 'JPY'], [/欧元|EUR/i, 'EUR'], [/英镑|GBP/i, 'GBP']];

const currencyOf = (cell, symbol, fallback) => {
  if (cell) return CCY_NAME.find(([re]) => re.test(cell))?.[1] ?? cell.toUpperCase();
  return SUFFIX_CCY.find(([re]) => re.test(symbol))?.[1] ?? fallback;
};

/** 拆分比例：2、1拆2、10送3、10合1、4-for-1。只写 1:2 或 2:1 时都当作变多（反向拆分请填小数）。 */
function splitRatio(text) {
  const plain = parseNumber(text);
  if (isNum(plain)) return plain;
  const m = /(\d+(?:\.\d+)?)\s*(拆|送|转|合|:|-?\s*for\s*-?)\s*(\d+(?:\.\d+)?)/i.exec(nfkc(text));
  if (!m) return NaN;
  const a = +m[1], b = +m[3];
  if (m[2] === ':') return Math.max(a, b) / Math.min(a, b);
  return /[送转]/.test(m[2]) ? 1 + b / a : /for/i.test(m[2]) ? a / b : b / a;
}

/**
 * 读取交易流水 CSV，字段与 transactions 集合一致（没有 id 和 portfolioId，由页面补）。
 * 没有「类型」列时按数量正负判断买卖。券商导出常按时间倒序，会先翻正，保证同一天的先后顺序不变。
 * @returns {{transactions: object[], format: string, skipped: number, errors: {line: number, reason: string, text: string}[], names: Object<string,string>}}
 *   names 是文件里出现的 代码→名称，可用来补建自定义标的；errors 逐行说明为什么没导入。
 */
export function parseTransactions(text, { currency = 'CNY' } = {}) {
  const out = { transactions: [], format: '', skipped: 0, errors: [], names: {} };
  const table = locateTable(text, TX_COLS, c => c.date >= 0 && (c.type >= 0 || c.qty >= 0) && (c.symbol >= 0 || c.amount >= 0));
  if (!table) return out;
  const { cols, rows } = table;
  const cell = (r, k) => (cols[k] >= 0 ? r[cols[k]] ?? '' : '');
  const dates = readDates(rows.map(r => cell(r, 'date')));
  out.format = '交易流水 CSV';

  rows.forEach((r, k) => {
    if (r.filter(x => x !== '').length < 2) return;
    const fail = reason => { out.skipped++; out.errors.push({ line: k + 1, reason, text: r.filter(Boolean).join(' · ').slice(0, 120) }); };
    const n = key => parseNumber(cell(r, key));
    if (!dates[k]) return fail('日期无法识别');
    const word = nfkc(cell(r, 'type')), rawQty = n('qty');
    let type = word ? TX_TYPES.find(([, re]) => re.test(word))?.[0] : rawQty < 0 ? 'sell' : rawQty > 0 ? 'buy' : undefined;
    if (type === 'transfer') type = n('amount') < 0 ? 'withdraw' : 'deposit';
    if (!type) return fail(word ? `不认识的类型「${word}」` : '缺少类型');

    const symbol = nfkc(cell(r, 'symbol')).toUpperCase();
    const tx = { date: dateText(dates[k]), type, ...(symbol && { symbol }), currency: currencyOf(cell(r, 'currency'), symbol, currency), note: cell(r, 'note') };
    const fee = [n('fee'), n('other')].filter(isNum).reduce((a, b) => a + Math.abs(b), 0), tax = Math.abs(n('tax'));
    if (fee) tx.fee = fee;
    if (tax) tx.tax = tax;
    const qty = Math.abs(rawQty), amount = n('amount');
    if (type === 'buy' || type === 'sell') {
      if (!symbol) return fail('缺少代码');
      const price = n('price');
      tx.qty = qty > 0 ? qty : Math.abs(amount) / price;
      tx.price = isNum(price) ? price : Math.abs(amount) / qty;
      if (!(tx.qty > 0) || !isNum(tx.price)) return fail('缺少数量或价格');
    } else if (type === 'split') {
      tx.ratio = splitRatio(cell(r, 'ratio') || cell(r, 'note'));
      if (!symbol || !(tx.ratio > 0)) return fail('缺少代码或拆分比例');
    } else {
      const x = isNum(amount) ? amount : type === 'fee' ? fee : type === 'dividend' ? qty * n('price') : NaN;
      if (!isNum(x)) return fail('缺少金额');
      if (type === 'fee' && !isNum(amount)) delete tx.fee;
      tx.amount = type === 'dividend' || type === 'interest' ? x : Math.abs(x);
    }
    if (symbol && cell(r, 'name')) out.names[symbol] = cell(r, 'name');
    out.transactions.push(tx);
  });

  const list = out.transactions;
  if (list.length > 1 && list[0].date > list[list.length - 1].date) list.reverse();
  return out;
}

/** 交易流水导入模板，每种类型一行示例。 */
export const TRANSACTION_TEMPLATE = [
  '日期,类型,代码,数量,价格,费用,税费,币种,金额,拆分比例,备注',
  '2026-01-05,入金,,,,,,CNY,100000,,首次转入',
  '2026-01-06,买入,ETF300,10000,4.52,5,,CNY,,,',
  '2026-03-10,卖出,ETF300,4000,4.81,5,,CNY,,,',
  '2026-05-20,分红,ETF300,,,,12,CNY,120,,金额填税前，税费另列',
  '2026-06-01,拆股,ETF300,,,,,CNY,,2,1 拆 2 填 2',
  '2026-06-30,利息,,,,,,CNY,3.2,,现金利息',
  '2026-07-01,费用,,,,,,CNY,10,,账户管理费',
  '2026-08-03,出金,,,,,,CNY,5000,,转回银行卡',
].join('\r\n') + '\r\n';

/* ───────────── 编码 ───────────── */

function tryDecode(bytes, encoding) {
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { return null; }
}

/**
 * 简体中文几乎都落在 GB2312 区（两个字节都 ≥ 0xA1）；日文 Shift_JIS 的假名和常用汉字首字节是 0x81–0x9F，
 * 按 GBK 读会掉进扩展区。扩展区占比高，且按 Shift_JIS 能读出假名或日文表头，才判为日文。
 */
function looksJapanese(bytes, sjis) {
  let pairs = 0, extended = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0x81) continue;
    pairs++;
    if (bytes[i] <= 0xa0) extended++;
    i++;
  }
  return pairs > 0 && extended / pairs > 0.15 && /[\u3041-\u30fa]|日付|終値|始値|高値|安値|出来高|金額|取引|残高|利用|円/.test(sjis);
}

/** 文件字节 → 文本。依次尝试 BOM、UTF-8、GB18030（含 GBK）、Shift_JIS；去掉 BOM。 */
export function decode(input) {
  if (typeof input === 'string') return stripBom(input);
  let bytes;
  if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else return '';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return stripBom(new TextDecoder('utf-16le').decode(bytes));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return stripBom(new TextDecoder('utf-16be').decode(bytes));
  const utf8 = tryDecode(bytes, 'utf-8');
  if (utf8 !== null) return stripBom(utf8);
  const gb = tryDecode(bytes, 'gb18030'), sjis = tryDecode(bytes, 'shift_jis');
  if (sjis !== null && (gb === null || looksJapanese(bytes, sjis))) return sjis;
  return gb ?? new TextDecoder('gb18030').decode(bytes);
}
