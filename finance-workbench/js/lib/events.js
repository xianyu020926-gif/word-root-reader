// 财经日历。官方已公布的日程写死在 OFFICIAL，其余按惯例推算并带 approx 标记。时间一律是北京时间。
import { sim } from '../core/sim.js';
import { addDays } from '../core/format.js';
import { recurringDue } from './ledger.js';
import { loan } from './tvm.js';

export const KINDS = [
  { id: 'macro', name: '经济数据' }, { id: 'bank', name: '央行' }, { id: 'market', name: '交易日历' }, { id: 'earnings', name: '财报（模拟公司）' },
  { id: 'tax', name: '税务与社保' }, { id: 'bill', name: '账单' }, { id: 'loan', name: '还款' }, { id: 'custom', name: '自己的' },
];
export const CHECKED = '2026-12-25';
const APPROX = '按惯例推算，以官方公告为准';

const OFFICIAL = {
  // 美联储 2026-11-12 修订后的日程；10 月 26–27 日只讨论政策框架，不公布利率决定，12 月没有会议
  fomc: ['2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17', '2028-01-26'],
  ecb: ['2027-02-04', '2027-03-18', '2027-04-29', '2027-06-10', '2027-07-22', '2027-09-09', '2027-10-28', '2027-12-16'],
  boj: ['2027-01-22', '2027-03-18', '2027-04-28', '2027-06-11', '2027-07-22', '2027-09-22', '2027-10-29', '2027-12-17'],
  uscpi: ['2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10'],
  nfp: ['2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03'],
  // 国办发明电〔2026〕10 号
  cnHoliday: [['2027-01-01', '2027-01-03', '元旦'], ['2027-02-05', '2027-02-13', '春节'], ['2027-04-03', '2027-04-05', '清明节'], ['2027-05-01', '2027-05-05', '劳动节'], ['2027-06-09', '2027-06-09', '端午节'], ['2027-09-15', '2027-09-15', '中秋节'], ['2027-10-01', '2027-10-07', '国庆节']],
};
const has = (list, year) => list.some(x => String(Array.isArray(x) ? x[0] : x).startsWith(year));

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const dow = d => new Date(`${d}T00:00:00Z`).getUTCDay();
const last = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** 当月第 n 个星期 w（0 为周日） */
export function nth(y, m, w, n) {
  const first = dow(iso(y, m, 1));
  return iso(y, m, 1 + ((w - first + 7) % 7) + (n - 1) * 7);
}
const lastDow = (y, m, w) => { const d = last(y, m); return iso(y, m, d - ((dow(iso(y, m, d)) - w + 7) % 7)); };
export const usSummer = d => { const y = +d.slice(0, 4); return d >= nth(y, 3, 0, 2) && d < nth(y, 11, 0, 1); };
const euSummer = d => { const y = +d.slice(0, 4); return d >= lastDow(y, 3, 0) && d < lastDow(y, 10, 0); };
const cnOff = d => dow(d) % 6 === 0 || OFFICIAL.cnHoliday.some(([a, b]) => d >= a && d <= b);
/** 遇周末或法定节假日顺延到下一个工作日 */
export const rollCn = d => { let x = d; for (let i = 0; i < 15 && cnOff(x); i++) x = addDays(x, 1); return x; };

/** 纽约证交所休市日 */
export function nyseHolidays(y) {
  const shift = d => (dow(d) === 6 ? addDays(d, -1) : dow(d) === 0 ? addDays(d, 1) : d);
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), k = h + l - 7 * m + 114;
  const easter = iso(y, Math.floor(k / 31), (k % 31) + 1), ny = iso(y, 1, 1);
  return [...(dow(ny) === 6 ? [] : [[shift(ny), '元旦']]), [nth(y, 1, 1, 3), '马丁·路德·金日'], [nth(y, 2, 1, 3), '总统日'], [addDays(easter, -2), '耶稣受难日'], [lastDow(y, 5, 1), '阵亡将士纪念日'],
    [shift(iso(y, 6, 19)), '六月节'], [shift(iso(y, 7, 4)), '独立日'], [nth(y, 9, 1, 1), '劳动节'], [nth(y, 11, 4, 4), '感恩节'], [shift(iso(y, 12, 25)), '圣诞节']];
}

function* yearRules(y) {
  const e = (date, title, kind, region, extra = {}) => ({ date, title, kind, region, ...extra });
  const usData = (d, title, extra) => e(d, title, 'macro', 'us', { time: usSummer(d) ? '20:30' : '21:30', ...extra });
  const Y = String(y);
  for (const d of OFFICIAL.fomc) if (d.startsWith(Y)) yield e(addDays(d, 1), '美联储利率决议', 'bank', 'us', { time: usSummer(d) ? '02:00' : '03:00', note: `当地时间 ${d} 14:00 公布` });
  for (const d of OFFICIAL.ecb) if (d.startsWith(Y)) yield e(d, '欧洲央行利率决议', 'bank', 'eu', { time: euSummer(d) ? '20:15' : '21:15' });
  for (const d of OFFICIAL.boj) if (d.startsWith(Y)) yield e(d, '日本央行利率决议', 'bank', 'jp', { note: '通常在北京时间 11 点前后公布' });
  if (y === 2027) yield e('2027-10-27', '美联储政策框架会议', 'bank', 'us', { note: '10 月 26–27 日，不公布利率决定' });
  for (const [a, b, name] of OFFICIAL.cnHoliday) if (a.startsWith(Y)) yield e(a, `A 股休市：${name}`, 'market', 'cn', { end: b, note: a === b ? '' : `到 ${+b.slice(5, 7)} 月 ${+b.slice(8)} 日` });
  for (const [d, name] of nyseHolidays(y)) yield e(d, `美股休市：${name}`, 'market', 'us');
  for (let m = 1; m <= 12; m++) {
    const lm = m === 1 ? 12 : m - 1, q = [1, 4, 7, 10].indexOf(m);
    if (has(OFFICIAL.uscpi, Y)) for (const d of OFFICIAL.uscpi.filter(x => x.startsWith(iso(y, m, 1).slice(0, 7)))) yield usData(d, `美国 ${lm} 月 CPI`);
    else yield usData(iso(y, m, 12), `美国 ${lm} 月 CPI`, { approx: true });
    if (has(OFFICIAL.nfp, Y)) for (const d of OFFICIAL.nfp.filter(x => x.startsWith(iso(y, m, 1).slice(0, 7)))) yield usData(d, `美国 ${lm} 月非农就业`);
    else yield usData(nth(y, m, 5, 1), `美国 ${lm} 月非农就业`, { approx: true });
    yield usData(lastDow(y, m, 5), '美国 PCE 物价指数', { approx: true });
    if (q >= 0) yield usData(iso(y, m, 28), `美国 ${q === 0 ? 4 : q} 季度 GDP 初值`, { approx: true });
    if (q >= 0) yield e(iso(y, m, 13), '美股财报季开始', 'earnings', 'us', { approx: true, note: '通常由大型银行打头' });
    yield e(iso(y, m, last(y, m)), `中国 ${m} 月官方 PMI`, 'macro', 'cn', { time: '09:30', approx: true });
    yield e(rollCn(iso(y, m, 7)), '中国外汇储备', 'macro', 'cn', { approx: true });
    yield e(iso(y, m, 9), `中国 ${lm} 月 CPI 和 PPI`, 'macro', 'cn', { time: '09:30', approx: true });
    yield e(rollCn(iso(y, m, 12)), `中国 ${lm} 月社融和信贷`, 'macro', 'cn', { approx: true, note: '10 到 15 日之间公布，时间不固定' });
    if (m !== 2) yield e(rollCn(iso(y, m, m === 1 || m === 10 ? 18 : 16)), q >= 0 ? `中国 ${q === 0 ? 4 : q} 季度 GDP 和经济数据` : m === 3 ? '中国 1–2 月经济数据' : `中国 ${lm} 月经济数据`, 'macro', 'cn', { time: '10:00', approx: true });
    yield e(rollCn(iso(y, m, 20)), 'LPR 报价', 'bank', 'cn', { time: '09:00', note: '每月 20 日，遇节假日顺延' });
    yield e(rollCn(nth(y, m, 5, 3)), '股指期货交割日', 'market', 'cn', { note: '每月第三个周五' });
    yield e(rollCn(nth(y, m, 3, 4)), 'ETF 期权到期日', 'market', 'cn', { note: '每月第四个周三' });
    yield e(nth(y, m, 5, 3), m % 3 === 0 ? '美股四巫日' : '美股期权到期日', 'market', 'us', { note: m % 3 === 0 ? '股指期货、股指期权、个股期权同日到期，成交量通常放大' : '每月第三个周五' });
    yield e(nth(y, m, 5, 2), '日经期权 SQ', 'market', 'jp', { note: '每月第二个周五' });
  }
  yield e(iso(y, 4, 30), 'A 股年报和一季报披露截止', 'market', 'cn'); yield e(iso(y, 8, 31), 'A 股半年报披露截止', 'market', 'cn'); yield e(iso(y, 10, 31), 'A 股三季报披露截止', 'market', 'cn');
  yield e(iso(y, 3, 1), '个税年度汇算开始', 'tax', 'cn', { note: '在个人所得税 App 办理，6 月 30 日截止' }); yield e(iso(y, 6, 30), '个税年度汇算截止', 'tax', 'cn');
  yield e(iso(y, 12, 1), '确认下一年专项附加扣除', 'tax', 'cn', { note: '12 月 31 日前在个人所得税 App 确认' }); yield e(iso(y, 12, 31), '个人养老金当年缴存截止', 'tax', 'cn', { note: '每年上限 12,000 元' });
  yield e(iso(y, 7, 1), '公积金缴存基数调整', 'tax', 'cn', { approx: true, note: '多数城市在 7 月调整' });
  yield e(iso(y, 2, 16), '日本确定申告开始', 'tax', 'jp', { note: '到 3 月 15 日' }); yield e(dow(iso(y, 3, 15)) % 6 ? iso(y, 3, 15) : addDays(iso(y, 3, 15), dow(iso(y, 3, 15)) === 6 ? 2 : 1), '日本确定申告截止', 'tax', 'jp');
}

const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
/** 模拟公司的季报日：季末后 18 到 45 天，每家公司固定 */
function* earnings(symbols, from, to) {
  for (const symbol of new Set(symbols)) {
    const inst = sim.instruments.find(i => i.symbol === symbol);
    if (inst?.type !== 'stock') continue;
    const lag = 18 + (hash(symbol) % 28);
    for (let y = +from.slice(0, 4) - 1; y <= +to.slice(0, 4); y++) for (let q = 1; q <= 4; q++) {
      const date = addDays(iso(y, q * 3, last(y, q * 3)), lag);
      if (date >= from && date <= to) yield { date, title: `${inst.name} ${q === 4 ? `${y} 年报` : `${q === 2 ? '半年报' : q === 1 ? '一季报' : '三季报'}`}`, kind: 'earnings', region: '', symbol, note: '模拟公司，日期由程序生成' };
    }
  }
}

/** [from, to] 内的全部日程，按日期、时间排序 */
export function eventsBetween(from, to, { user = [], symbols = [], recurring = [], loans = [] } = {}) {
  if (!from || !to || from > to) return [];
  const out = [];
  const add = (e, source) => { if (e.date >= from && e.date <= to) out.push({ id: `${source}-${e.date}-${e.title}`, ...e, ...(e.approx ? { note: [e.note, APPROX].filter(Boolean).join('。') } : {}), source }); };
  for (let y = +from.slice(0, 4) - 1; y <= +to.slice(0, 4); y++) for (const e of yearRules(y)) add(e, 'rule');
  for (const e of earnings(symbols, from, to)) add(e, 'rule');
  for (const e of user) if (e?.date) add({ kind: 'custom', region: '', ...e }, 'user');
  for (const r of recurringDue(recurring, from, to)) add({ id: `bill-${r.key}`, date: r.date, title: `${r.name}`, kind: 'bill', region: '', amount: r.amount, currency: r.currency, note: r.type === 'income' ? '收入' : r.type === 'transfer' ? '转账' : '支出' }, 'bill');
  for (const l of loans) {
    if (!l?.principal || !l.months) continue;
    // 同一天、同金额的周期账单就是这笔还款，不重复列
    const billed = row => out.some(e => e.kind === 'bill' && e.date === row.date && Math.abs(e.amount - row.payment) < 1);
    for (const row of loan(l).rows) if (row.date >= from && row.date <= to && !billed(row)) add({ id: `loan-${l.id}-${row.n}`, date: row.date, title: `${l.name}还款`, kind: 'loan', region: '', amount: row.payment, currency: l.currency, note: `第 ${row.n} 期，剩余本金 ${Math.round(row.balance).toLocaleString('en-US')}` }, 'bill');
  }
  return out.sort((a, b) => (a.date === b.date ? (a.time || '99').localeCompare(b.time || '99') : a.date < b.date ? -1 : 1));
}

const SHORT = [[/利率决议|物价指数|初值|开始$|报价|就业$/g, ''], [/^A 股休市：(.+)/, '$1休市'], [/^美股休市.*/, '美股休市'], [/^(中国|美国) (\d+ 月|\d 季度|\d–\d 月)?(官方)? ?/, '$1'], [/^中国CPI.*/, '中国 CPI'], [/^中国社融.*/, '社融'], [/^中国外汇储备/, '外储'], [/GDP 和经济数据/, ' GDP'], [/^(中国|美国)(?=[A-Z])/, '$1 '], [/^(美联储政策)框架会议/, '$1会'], [/交割日|到期日/, '到期'], [/年报和一季报披露截止|半年报披露截止|三季报披露截止/, '财报截止'], [/^个税年度汇算/, '个税汇算'], [/^确认下一年/, ''], [/^个人养老金当年缴存截止/, '养老金截止'], [/^日本确定申告(开始|截止)?/, '确定申告'], [/公积金缴存基数调整/, '公积金调基']];
/** 月历格子里用的短标题 */
export const shortTitle = e => SHORT.reduce((t, [re, to]) => t.replace(re, to), e.title).trim() || e.title;

const fold = s => { const out = []; let line = ''; let n = 0; for (const ch of s) { const w = new TextEncoder().encode(ch).length; if (n + w > 73) { out.push(line); line = ' '; n = 1; } line += ch; n += w; } out.push(line); return out.join('\r\n'); };
/** 导出 iCalendar，可导入手机或电脑日历 */
export function toIcs(events, stamp = new Date()) {
  const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const flat = d => d.replaceAll('-', '');
  const now = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const body = events.flatMap(e => {
    const utc = e.time && new Date(`${e.date}T${e.time}:00+08:00`).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    return ['BEGIN:VEVENT', `UID:${hash(e.id).toString(36)}-${flat(e.date)}@finance-workbench`, `DTSTAMP:${now}`, ...(utc ? [`DTSTART:${utc}`, 'DURATION:PT30M'] : [`DTSTART;VALUE=DATE:${flat(e.date)}`, `DTEND;VALUE=DATE:${flat(addDays(e.end ?? e.date, 1))}`]), `SUMMARY:${esc(e.title)}${e.approx ? '（预计）' : ''}`, ...(e.note ? [`DESCRIPTION:${esc(e.note)}`] : []), 'END:VEVENT'];
  });
  return `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//finance-workbench//zh', 'CALSCALE:GREGORIAN', ...body, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}
