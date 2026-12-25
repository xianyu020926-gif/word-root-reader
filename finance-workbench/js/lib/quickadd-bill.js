// 账单导入导出：列映射、查重、分类规则、本应用自己的 CSV 格式。纯函数。
import { dateText, parse, parseNumber, readDates, stringify } from './csv.js';
import { categoryInfo, guessCategory } from './ledger.js';

const TYPE = { expense: '支出', income: '收入', transfer: '转账' };
const text = v => String(v ?? '').trim();
const who = e => text(e.payee || e.note).toLowerCase();
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** 查重：编号相同，或日期、方向、金额相同且对方不冲突。已有的一笔只抵一次，同一天两杯一样的咖啡不会误伤。 */
export function markDuplicates(list, existing) {
  const ids = new Set(existing.map(e => e.id)), pool = new Map();
  const key = e => `${e.date}|${e.type}|${Math.abs(e.amount).toFixed(2)}`;
  for (const e of existing) pool.set(key(e), [...(pool.get(key(e)) ?? []), who(e)]);
  return list.map(e => {
    if (ids.has(e.id)) return { ...e, dup: '已经导入过' };
    const mine = who(e), hits = pool.get(key(e)) ?? [], i = hits.findIndex(x => !x || !mine || x.includes(mine) || mine.includes(x));
    if (i >= 0) hits.splice(i, 1);
    return { ...e, dup: i >= 0 ? '和已有流水重复' : '' };
  });
}

/** 规则「包含 X → 分类 Y」，靠前的优先 */
export function applyRules(list, rules = []) {
  return list.map(e => {
    const s = `${e.payee} ${e.note}`.toLowerCase();
    const r = rules.find(x => text(x.text) && s.includes(text(x.text).toLowerCase()) && categoryInfo(x.category, e.type).type === e.type);
    return r ? { ...e, category: r.category } : e;
  });
}

const FIELDS = {
  date: /日期|时间|date|日付|利用日|取引日/i, amount: /金额|发生额|amount|金額/i, out: /支出|借方|付款|debit|出金|withdraw/i, in: /收入|贷方|存入|credit|入金|deposit/i,
  payee: /对方|商户|户名|payee|merchant|店名|摘要|内容|description/i, note: /备注|用途|附言|说明|memo|note|メモ/i, category: /分类|类别|category/i,
};
/** 按表头猜每个字段在第几列，-1 表示没有 */
export function guessColumns(header) {
  const used = new Set(), out = {};
  for (const k of ['date', 'out', 'in', 'amount', 'payee', 'note', 'category']) {
    out[k] = header.findIndex((h, i) => !used.has(i) && FIELDS[k].test(h));
    if (out[k] >= 0) used.add(out[k]);
  }
  return out;
}
/** 用户指定的列 → 流水。金额一列时负数算支出、正数算收入；全是正数时都算支出。 */
export function fromColumns(rows, map, { currency = 'CNY' } = {}) {
  const at = (r, k) => (map[k] >= 0 ? text(r[map[k]]) : '');
  const dates = readDates(rows.map(r => at(r, 'date'))), mixed = rows.some(r => parseNumber(at(r, 'amount')) < 0), seen = new Map();
  let skipped = 0;
  const entries = rows.flatMap((r, i) => {
    const out = Math.abs(parseNumber(at(r, 'out'))), inn = Math.abs(parseNumber(at(r, 'in'))), x = parseNumber(at(r, 'amount'));
    const type = out > 0 ? 'expense' : inn > 0 || (mixed && x > 0) ? 'income' : 'expense', amount = out > 0 ? out : inn > 0 ? inn : Math.abs(x);
    if (!dates[i] || !(amount > 0)) { skipped++; return []; }
    const date = dateText(dates[i]), payee = at(r, 'payee'), note = at(r, 'note') === payee ? '' : at(r, 'note');
    const sign = `${date}|${type}|${amount}|${payee}|${note}`, n = seen.get(sign) ?? 0;
    seen.set(sign, n + 1);
    return [{ id: `csv-${hash(`${sign}|${n}`)}`, date, type, amount, currency, category: at(r, 'category') || guessCategory(`${payee} ${note}`, type) || (type === 'income' ? '其他收入' : '其他'), payee, note, tags: [], method: '' }];
  });
  return { entries, skipped };
}

export function exportCsv(entries, accounts) {
  const name = id => accounts.find(a => a.id === id)?.name ?? '';
  return stringify(entries, [
    { label: '日期', value: e => e.date }, { label: '收支', value: e => TYPE[e.type] }, { label: '金额', value: e => e.amount }, { label: '币种', value: e => e.currency }, { label: '分类', value: e => e.category },
    { label: '账户', value: e => name(e.accountId) }, { label: '转入账户', value: e => name(e.toAccountId) }, { label: '转入金额', value: e => e.toAmount ?? '' }, { label: '交易对方', value: e => e.payee },
    { label: '备注', value: e => e.note }, { label: '标签', value: e => (e.tags ?? []).join(' ') }, { label: '编号', value: e => e.id },
  ]);
}
/** 读回 exportCsv 的文件；不是这种格式时返回 null */
export function parseOwn(csv, accounts) {
  const { header, rows } = parse(csv), at = name => header.indexOf(name);
  if (['日期', '收支', '金额', '转入账户', '编号'].some(h => at(h) < 0)) return null;
  const id = name => accounts.find(a => a.name === name)?.id ?? '', kind = Object.fromEntries(Object.entries(TYPE).map(([k, v]) => [v, k]));
  let skipped = 0;
  const entries = rows.flatMap(r => {
    const get = name => text(r[at(name)]), type = kind[get('收支')], amount = parseNumber(get('金额')), got = parseNumber(get('转入金额'));
    if (!type || !Number.isFinite(amount) || !/^\d{4}-\d{2}-\d{2}$/.test(get('日期'))) { skipped++; return []; }
    return [{
      id: get('编号'), date: get('日期'), type, amount, currency: get('币种') || 'CNY', category: get('分类'), accountId: id(get('账户')), toAccountId: id(get('转入账户')),
      ...(Number.isFinite(got) ? { toAmount: got } : {}), payee: get('交易对方'), note: get('备注'), tags: get('标签').split(/\s+/).filter(Boolean), method: get('账户'),
    }];
  });
  return { entries, skipped, format: '金融工作台导出的流水' };
}
