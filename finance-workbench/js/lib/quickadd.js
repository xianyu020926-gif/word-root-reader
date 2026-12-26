// 一行文字 → 一笔账：「昨天 打车 28.5」「转 500 到现金」「买菜 30+18.6 #家里」。纯函数。
import { classify } from './ledger.js';
import { addDays, addMonths, parseDate, toDateStr } from '../core/format.js';

const pad = n => String(+n).padStart(2, '0');
const norm = s => String(s ?? '').normalize('NFKC').trim().toLowerCase();

/* ───────────── 金额算式 ───────────── */

const SCALE = { 万: 1e4, 千: 1e3, 百: 100, w: 1e4, k: 1e3 };

/** 「35+12.5」「1.2万」「35块5」「(20+30)*2」→ 数字；看不懂时为 NaN。末尾多出的运算符忽略。 */
export function evalAmount(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/[\s,¥$€£₩]/g, '').replace(/[−–—]/g, '-').replace(/[×xX]/g, '*').replace(/÷/g, '/')
    .replace(/(\d+)块(\d{1,2})毛?(?!\d)/g, '($1+0.$2)').replace(/(\d)毛/g, '($1/10)')
    .replace(/(\d+(?:\.\d+)?)([万千百wk])(\d?)(?!\d)/gi, (_, a, u, b) => `(${a}*${SCALE[u.toLowerCase()]}+${+b || 0}*${SCALE[u.toLowerCase()] / 10})`)
    .replace(/元|圆|块钱?/g, '').replace(/[+\-*/(]+$/, '');
  if (!/^[\d.+\-*/()]+$/.test(s)) return NaN;
  let i = 0;
  const sum = () => { let v = product(); while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + product() : v - product(); return v; };
  const product = () => { let v = atom(); while (s[i] === '*' || s[i] === '/') v = s[i++] === '*' ? v * atom() : v / atom(); return v; };
  const atom = () => {
    if (s[i] === '-') { i++; return -atom(); }
    if (s[i] === '+') { i++; return atom(); }
    if (s[i] === '(') { i++; const v = sum(); if (s[i] === ')') i++; return v; }
    const m = /^(?:\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (!m) return NaN;
    i += m[0].length;
    return +m[0];
  };
  const v = sum();
  return i === s.length && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : NaN;
}

/* ───────────── 日期 ───────────── */

const REL = { 大前天: -3, 前天: -2, 前晚: -2, 昨天: -1, 昨日: -1, 昨晚: -1, 今天: 0, 今日: 0, 今早: 0, 今晚: 0, 明天: 1, 后天: 2 };
const PART = '(?:早上|上午|中午|下午|晚上|夜里)?';
const real = (y, m, d) => { const s = `${y}-${pad(m)}-${pad(d)}`; return toDateStr(parseDate(s)) === s ? s : ''; };
/** 没写年份：超过今天一周以上就算去年 */
const monthDay = (m, d, now) => { const s = real(now.slice(0, 4), m, d); return s && s <= addDays(now, 7) ? s : real(now.slice(0, 4) - 1, m, d); };
const DATES = [
  [/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/, m => real(m[1], m[2], m[3])],
  [/上个?月(\d{1,2})[日号]?/, (m, now) => { const p = addMonths(`${now.slice(0, 7)}-01`, -1); return real(p.slice(0, 4), p.slice(5, 7), m[1]); }],
  [/(\d{1,2})月(\d{1,2})[日号]?/, (m, now) => monthDay(m[1], m[2], now)],
  [new RegExp(`(大前天|前天|前晚|昨天|昨日|昨晚|今天|今日|今早|今晚|明天|后天)${PART}`), (m, now) => addDays(now, REL[m[1]])],
  [/(\d{1,3})天前/, (m, now) => addDays(now, -m[1])],
  [new RegExp(`(上上|上|这|本)?个?(?:周|星期|礼拜)([一二三四五六日天])${PART}`), (m, now) => {
    const at = (parseDate(now).getDay() + 6) % 7, want = '一二三四五六日'.indexOf(m[2] === '天' ? '日' : m[2]);
    return addDays(now, m[1] ? want - at - { 上上: 14, 上: 7, 这: 0, 本: 0 }[m[1]] : -((at - want + 7) % 7));
  }],
  [/(?<!\d)(\d{1,2})[日号](?![线店楼院馆门仓机码桌房])/, (m, now) => {
    const s = real(now.slice(0, 4), now.slice(5, 7), m[1]), p = addMonths(`${now.slice(0, 7)}-01`, -1);
    return s && s <= now ? s : real(p.slice(0, 4), p.slice(5, 7), m[1]);
  }],
  // 12-03 既像日期又像减法：补了零，或者别处还有数字，才当日期
  [/(?<![\d.+*/-])(\d{1,2})[-/](\d{1,2})(?![\d.+*/-])/, (m, now, s) => (/^0|[-/]0/.test(m[0]) || /\d/.test(s.replace(m[0], ' ')) ? monthDay(m[1], m[2], now) : '')],
];

/* ───────────── 账户 ───────────── */

const KIND_WORDS = { wallet: ['微信支付', '微信', '支付宝', '零钱通', '零钱', '余额宝', '电子钱包'], credit: ['信用卡', '花呗', '白条'], cash: ['现金', '现钱'], bank: ['工资卡', '银行卡', '储蓄卡', '借记卡'] };
// 只属于某一家钱包的叫法
const BRANDS = { 微信支付: '微信', 零钱通: '微信', 零钱: '微信', 余额宝: '支付宝' };
const BANKS = { 招行: '招商', 工行: '工商', 建行: '建设', 农行: '农业', 中行: '中国银行', 交行: '交通银行', 邮储: '邮' };

/** 账户的各种叫法 → [文字, 账户 id]，长的在前 */
export function accountWords(accounts) {
  const live = accounts.filter(a => !a.archived), out = [];
  const add = (w, a) => { if (a && w.length > 1 && !out.some(x => x[0] === w)) out.push([w, a.id]); };
  for (const a of live) for (const w of [a.name, ...String(a.alias ?? '').split(/[\s,，、/;；]+/)]) add(norm(w), a);
  const called = w => w && live.find(a => `${a.name} ${a.alias ?? ''}`.includes(w));
  for (const [kind, words] of Object.entries(KIND_WORDS)) for (const w of words) add(w, called(w) ?? called(BRANDS[w]) ?? live.find(a => a.kind === kind));
  for (const [w, key] of Object.entries(BANKS)) add(w, live.find(a => a.name.includes(key)));
  return out.sort((a, b) => b[0].length - a[0].length);
}

/* ───────────── 分类建议 ───────────── */

/** 自己以前怎么分类的：「类型|对方或备注」→ 最近一次用的分类 */
export function learnCategories(entries) {
  const map = new Map();
  for (const e of [...entries].filter(e => e.category && e.type !== 'transfer').sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (const k of [e.payee, e.note]) if (norm(k).length > 1) map.set(`${e.type}|${norm(k)}`, e.category);
  }
  return map;
}
/** 规则 → 以往记录 → 内置词表。返回 {category, from:'rule'|'history'|'guess'} 或 null */
export function suggestCategory(text, type, { learned, rules = [] } = {}) {
  const s = norm(text);
  if (!s) return null;
  const rule = rules.find(r => r.text && (r.type ?? 'expense') === type && s.includes(norm(r.text)));
  if (rule) return { category: rule.category, from: 'rule' };
  for (const k of [s, ...s.split(/\s+/)]) if (learned?.has(`${type}|${k}`)) return { category: learned.get(`${type}|${k}`), from: 'history' };
  const g = classify(text, type);
  return g && { category: g.sub ? `${g.category}/${g.sub}` : g.category, from: 'guess' };
}

/* ───────────── 整句 ───────────── */

const NUM = '(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|\\.\\d+)';
const ATOM = `\\(*\\s*[¥$€£₩]?\\s*${NUM}(?:[万千百wWkK](?![A-Za-z])\\d?)?(?:块(?:钱|\\d{1,2}毛?)?|元|圆|毛)?\\)*`;
const EXPR = new RegExp(`(?:(?<=[\\s\\u4e00-\\u9fff])[+-]\\s*)?${ATOM}(?:\\s*[-+*/×÷]\\s*${ATOM})*`, 'g');
const COUNTER = /^(?:杯|个|份|张|瓶|斤|公斤|次|天|月|人|件|本|盒|号|楼|路|层|期|只|条|支|双|套|站|寸|代|分钟|小时|袋|包|罐|碗|串|桶|箱|位|年|kg|km|ml|gb|[gl](?![a-z]))/i;
const CCY = [['JPY', /^\s*(?:日元|日币|円|jpy)/i], ['USD', /^\s*(?:美元|美金|美刀|刀|usd)/i], ['HKD', /^\s*(?:港币|港元|hkd)/i], ['EUR', /^\s*(?:欧元|eur|€)/i], ['GBP', /^\s*(?:英镑|gbp|£)/i], ['KRW', /^\s*(?:韩元|krw|₩)/i], ['TWD', /^\s*(?:台币|新台币|twd)/i], ['SGD', /^\s*(?:新加坡元|新币|sgd)/i], ['CNY', /^\s*(?:人民币|rmb|cny)/i], ['USD', /^\s*\$/]];
const INCOME = /工资|薪水|薪资|奖金|报销|退款|返现|利息|分红|稿费|收到|收入|收款|入账|到账|进账|卖了|中奖/;
// 「转 500 到平安银行」：是转账，只是没有这个账户，不能当支出记
const UNKNOWN = /[转存](?![发让角眼])[^到入进至往]*(?:到|入|进|至|往)\s*[^\s\d]*(?:银行|卡|账户|证券|券商|理财|储蓄|钱包)/;
const SEVEN = '七一一'; // 便利店名里的减号不能当算式或日期，先换掉再还原
const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pickAmount(s) {
  let best = null;
  [...s.matchAll(EXPR)].forEach((m, i) => {
    const raw = m[0], end = m.index + raw.length, after = s.slice(end), before = s.slice(0, m.index);
    const unit = CCY.find(([, re]) => re.test(after)), sign = CCY.find(([, re]) => re.test(raw.replace(/^[\s(+-]+/, '')));
    const score = (/[¥$€£₩元块圆毛万千]/.test(raw) || unit ? 10 : 0) + (/[-+*/×÷]/.test(raw.trim().slice(1)) ? 4 : 0) + (/\.\d/.test(raw) ? 3 : 0)
      - (COUNTER.test(after) && !unit ? 14 : 0) - (/[A-Za-z]$/.test(before) || (/^[A-Za-z]/.test(after) && !unit) ? 9 : 0) + i * 0.1;
    if (score > -5 && (!best || score > best.score)) best = { score, raw, at: m.index, end: end + (unit ? unit[1].exec(after)[0].length : 0), currency: (unit ?? sign)?.[0] };
  });
  return best;
}

/**
 * @param ctx {today, accounts, lastAccountId, suggest(text, type) → {category, from}|null}
 * @returns {{ok, type, amount, currency, date, accountId, toAccountId, category, from, note, tags, missing: string[]}}
 */
export function parseQuick(input, { today: now, accounts = [], lastAccountId, suggest = (t, type) => suggestCategory(t, type) } = {}) {
  const tags = [];
  let s = ` ${String(input ?? '').normalize('NFKC').replace(/(?<!\d)7-11(?!\d)/g, SEVEN).replace(/,(?!\d{3}(?!\d))|(?<!\d),|[、;。]/g, ' ').replace(/#([^\s#]+)/g, (_, t) => { tags.push(t); return ' '; })} `;
  let date = now;
  for (const [re, fn] of DATES) {
    const m = re.exec(s), d = m && fn(m, now, s);
    if (d) { date = d; s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; break; }
  }

  const full = s, live = accounts.filter(a => !a.archived), mentions = [];
  let bare = s;
  for (const [word, id] of accountWords(live)) {
    for (let at = bare.toLowerCase().indexOf(word); at >= 0; at = bare.toLowerCase().indexOf(word)) {
      const before = full.slice(0, at), after = full.slice(at + word.length);
      const role = /(到|入|进|至|往|存|充值?|还|给)\s*$/.test(before) || /^\s*还款/.test(after) ? 'to' : /(从|用|由|刷|拿|走)\s*$/.test(before) || /^\s*(转|里|出|付|支付)/.test(after) ? 'from' : '';
      if (!mentions.some(x => x.id === id)) mentions.push({ id, at, role });
      const m = new RegExp(`(?:从|用|由|刷|拿|走|到|入|进|至|往)?\\s*${esc(word)}\\s*(?:支付|付款|付的?|账户|里)?`, 'i').exec(bare);
      bare = bare.slice(0, m.index) + ' '.repeat(m[0].length) + bare.slice(m.index + m[0].length);
    }
  }
  mentions.sort((a, b) => a.at - b.at);

  const first = (kind, not) => live.find(a => a.kind === kind && a.id !== not)?.id;
  const other = id => mentions.find(m => m.id !== id)?.id;
  const kindOf = id => live.find(a => a.id === id)?.kind;
  const debt = mentions.find(m => ['credit', 'loan'].includes(kindOf(m.id)));
  const dest = mentions.find(m => m.role === 'to') ?? (/存/.test(full) || mentions.length > 1 ? mentions.at(-1) : null);
  const amt = pickAmount(bare), plus = /^\s*\+/.test(amt?.raw ?? '');
  let type = 'expense', from = '', to = '';
  if (/取(?:现|钱|款)/.test(full)) { type = 'transfer'; to = first('cash'); from = other(to) ?? first('bank'); }
  else if (/提现/.test(full)) { type = 'transfer'; from = mentions.find(m => kindOf(m.id) === 'wallet')?.id ?? first('wallet'); to = other(from) ?? first('bank'); }
  else if (debt && /还(?![书有是])/.test(full)) { type = 'transfer'; to = debt.id; from = other(to) ?? first('bank', to); }
  else if (plus || INCOME.test(bare)) type = 'income';
  else if (/[转存充]/.test(full) && dest) { type = 'transfer'; to = dest.id; from = other(to) ?? (lastAccountId !== to && live.some(a => a.id === lastAccountId) ? lastAccountId : first('bank', to) ?? first('wallet', to)); }
  else if (UNKNOWN.test(bare)) { type = 'transfer'; from = mentions[0]?.id ?? (live.some(a => a.id === lastAccountId) ? lastAccountId : first('bank')); }
  else if (classify(bare)?.type === 'income') type = 'income';
  if (type !== 'transfer') from = mentions[0]?.id ?? (live.some(a => a.id === lastAccountId) ? lastAccountId : live[0]?.id);

  const amount = amt ? Math.abs(evalAmount(amt.raw)) : NaN;
  const rest = amt ? `${bare.slice(0, amt.at)} ${bare.slice(amt.end)}` : bare;
  const noise = type === 'transfer' ? /转账|转|存入|存|取现|取钱|取款|提现|充值?|还款|还|到|入|给/g : /花了|付了|用了|一共|总共|共计|收到|收了|入账|到账|进账/g;
  const note = rest.replace(noise, ' ').replaceAll(SEVEN, '7-11').replace(/\s+/g, ' ').replace(/^[\s,.:/+-]+|[\s,.:/+-]+$/g, '');
  const hint = type === 'transfer' ? null : suggest(note, type);
  const missing = [!(amount > 0) && 'amount', !from && 'account', type === 'transfer' && (!to || to === from) && 'toAccount'].filter(Boolean);
  return {
    ok: !missing.length, type, amount, currency: amt?.currency ?? live.find(a => a.id === from)?.currency, date, accountId: from ?? '', toAccountId: to ?? '',
    category: type === 'transfer' ? '' : hint?.category ?? (type === 'income' ? '其他收入' : '其他'), from: hint?.from ?? '', note, tags, missing,
  };
}
