// 选股引擎：条件判断、漏斗、条件校验、多因子打分。行数据由 screener-fields.js 的 metricsOf 算好。
// 方案 = {join, groups:[{join, rules:[{field, op, value}]}]}，join 为 'and' | 'or'；百分数字段的 value 是小数。
import { FIELDS, fieldOf } from './screener-fields.js';
import { fmt } from '../core/format.js';

const ok = Number.isFinite;
export const OP = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', between: '介于', '=': '等于', in: '属于', notin: '不属于' };
export const opsOf = f => (f.type === 'set' ? ['in', 'notin'] : f.type === 'bool' ? ['='] : ['>=', '<=', '>', '<', 'between', '=']);
export const newRule = key => { const [op, value] = fieldOf(key).def; return { field: key, op, value: Array.isArray(value) ? [...value] : value }; };
export const emptyScreen = () => ({ join: 'and', groups: [{ join: 'and', rules: [] }] });

/** 值还没填完的条件先不参与筛选 */
export function complete({ field, op, value } = {}) {
  const f = fieldOf(field);
  if (!f || !opsOf(f).includes(op)) return false;
  if (f.type === 'set') return Array.isArray(value) && value.length > 0;
  if (f.type === 'bool') return typeof value === 'boolean';
  return op === 'between' ? Array.isArray(value) && value.length === 2 && value.every(ok) : ok(value);
}
export function test({ field, op, value }, row) {
  const f = fieldOf(field), x = row[field];
  if (f.type === 'set') return value.includes(x) === (op === 'in');
  if (f.type === 'bool') return x === value;
  if (!ok(x)) return false;
  if (op === 'between') return x >= Math.min(...value) && x <= Math.max(...value);
  if (op === '=') return Math.abs(x - value) < 0.5 * 10 ** -(f.dp + (f.type === 'pct' ? 2 : 0)); // 按显示的小数位比较
  return op === '>=' ? x >= value : op === '<=' ? x <= value : op === '>' ? x > value : x < value;
}
const joined = (join, list) => (join === 'or' ? list.some(Boolean) : list.every(Boolean));
export function passes(screen, row) {
  const groups = screen.groups.map(g => ({ join: g.join, rules: g.rules.filter(complete) })).filter(g => g.rules.length);
  return !groups.length || joined(screen.join, groups.map(g => joined(g.join, g.rules.map(r => test(r, row)))));
}
/** 筛选并给出漏斗：steps 与条件的书写顺序一致，alone 是单独满足的数量，left 是只用到这一条为止剩下的数量 */
export function runScreen(rows, screen) {
  const steps = [];
  screen.groups.forEach((g, gi) => g.rules.forEach((rule, ri) => {
    if (!complete(rule)) { steps.push({ gi, ri, rule, alone: NaN, left: NaN }); return; }
    const part = { join: screen.join, groups: screen.groups.slice(0, gi + 1).map((x, i) => (i === gi ? { ...x, rules: x.rules.slice(0, ri + 1) } : x)) };
    steps.push({ gi, ri, rule, alone: rows.filter(r => test(rule, r)).length, left: rows.filter(r => passes(part, r)).length });
  }));
  return { rows: rows.filter(r => passes(screen, r)), steps };
}

/* ---------- 文字 ---------- */
export function show(f, v) {
  if (f.type === 'set') return v ?? '—';
  if (f.type === 'bool') return v == null ? '—' : v ? '是' : '否';
  if (!ok(v)) return '—';
  if (f.type === 'pct') return f.move ? fmt.spct(v, f.dp) : fmt.pct(v, f.dp);
  return fmt.num(v, f.dp) + (f.unit ? ` ${f.unit}` : '');
}
const loose = (f, v) => (f.type === 'pct' ? `${fmt.trim(v * 100)}%` : fmt.trim(v) + (f.unit ? ` ${f.unit}` : ''));
export function describe({ field, op, value }) {
  const f = fieldOf(field);
  if (f.type === 'bool') return `${value ? '' : '不是'}${f.name}`;
  if (f.type === 'set') return `${f.name}${OP[op]}${value.join('、')}`;
  return op === 'between' ? `${f.name}在 ${loose(f, Math.min(...value))} 到 ${loose(f, Math.max(...value))} 之间` : `${f.name} ${OP[op]} ${loose(f, value)}`;
}
export function describeScreen(s) {
  const word = j => (j === 'or' ? ' 或 ' : ' 且 ');
  const groups = s.groups.map(g => ({ join: g.join, list: g.rules.filter(complete).map(describe) })).filter(g => g.list.length);
  const text = g => (groups.length > 1 && g.list.length > 1 ? `（${g.list.join(word(g.join))}）` : g.list.join(word(g.join)));
  return groups.map(text).join(word(s.join)) || '没有条件';
}

/* ---------- 校验外来的方案（AI 输出、导入的数据） ---------- */
/** percent=true 表示百分数字段给的是 5 而不是 0.05。不认识的一律不用，并在 errors 里说明 */
export function readScreen(raw, { percent = false, options = {} } = {}) {
  const errors = [], join = x => (x === 'or' ? 'or' : 'and');
  const source = Array.isArray(raw?.groups) ? raw.groups : Array.isArray(raw?.rules) ? [{ join: raw.join, rules: raw.rules }] : [];
  const read = r => {
    const f = typeof r?.field === 'string' ? fieldOf(r.field) : null;
    if (!f) return void errors.push(`没有「${String(r?.field ?? '').slice(0, 20)}」这个字段`);
    if (!opsOf(f).includes(r.op)) return void errors.push(`${f.name}不能用「${String(r.op ?? '').slice(0, 10)}」比较`);
    let value = r.value;
    if (f.type === 'set') {
      const allowed = f.options ?? options[f.key];
      const list = [].concat(value ?? []).filter(v => typeof v === 'string');
      value = [...new Set(allowed ? list.filter(v => allowed.includes(v)) : list)];
      const bad = list.filter(v => !value.includes(v));
      if (bad.length) errors.push(`${f.name}里没有：${bad.map(v => v.slice(0, 12)).join('、')}`);
    } else if (f.type !== 'bool') {
      const num = v => (typeof v === 'number' && ok(v) ? +(percent && f.type === 'pct' ? v / 100 : v).toPrecision(12) : NaN);
      value = Array.isArray(value) ? value.slice(0, 2).map(num) : num(value);
    }
    const rule = { field: f.key, op: r.op, value };
    if (complete(rule)) return rule;
    if (f.type !== 'set' || !errors.length) errors.push(`${f.name}的数值不对`);
  };
  const groups = source.slice(0, 6).map(g => ({ join: join(g?.join), rules: (Array.isArray(g?.rules) ? g.rules : []).slice(0, 20).map(read).filter(Boolean) })).filter(g => g.rules.length);
  return { screen: groups.length ? { join: join(raw?.join), groups } : emptyScreen(), errors };
}
/** 给 AI 的字段说明 */
export const fieldGuide = sectors => FIELDS.map(f => `${f.key} | ${f.name} | ${f.type === 'pct' ? '百分数，5% 写 5' : f.type === 'bool' ? 'true 或 false' : f.type === 'set' ? `只能取：${(f.options ?? sectors).join('、')}` : f.unit ?? '数值'} | ${opsOf(f).join(' ')}${f.hint ? ` | ${f.hint}` : ''}`).join('\n');

/* ---------- 多因子打分 ---------- */
export const SCORABLE = FIELDS.filter(f => f.type === 'num' || f.type === 'pct');
export const FACTOR_SETS = [
  { id: 'balanced', name: '均衡', factors: [['pe', 'low', 2], ['roe', 'high', 2], ['revGrowth', 'high', 2], ['r60', 'high', 2], ['vol60', 'low', 2]] },
  { id: 'value', name: '价值', factors: [['pe', 'low', 3], ['pb', 'low', 2], ['fcfYield', 'high', 3], ['dividendYield', 'high', 2]] },
  { id: 'quality', name: '质量', factors: [['roe', 'high', 3], ['netMargin', 'high', 2], ['fcfYield', 'high', 2], ['debtRatio', 'low', 2]] },
  { id: 'momentum', name: '动量', factors: [['r60', 'high', 3], ['r250', 'high', 2], ['fromHigh', 'low', 2]] },
  { id: 'lowvol', name: '低波动', factors: [['vol60', 'low', 3], ['maxDD', 'low', 2], ['beta', 'low', 2]] },
].map(s => ({ ...s, factors: s.factors.map(([key, dir, weight]) => ({ key, dir, weight })) }));

/** 百分位 0–100，并列取平均名次；缺失为 NaN */
export function percentiles(values) {
  const order = values.map((v, i) => [v, i]).filter(p => ok(p[0])).sort((a, b) => a[0] - b[0]), n = order.length;
  const out = values.map(() => NaN);
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = n > 1 ? ((i + j) / 2 / (n - 1)) * 100 : 50;
    i = j + 1;
  }
  return out;
}
/**
 * 每个因子先换成百分位，再按权重加权平均。neutral 时先减去所在行业的平均值。
 * 缺数据的因子不参与，权重在其余因子里重新分配；有数据的权重不到一半就不给分。
 */
export function scoreRows(rows, factors, { neutral = false } = {}) {
  const used = factors.filter(f => fieldOf(f.key) && f.weight > 0);
  const table = used.map(({ key, dir }) => {
    let v = rows.map(r => r[key]);
    if (neutral) {
      const sum = new Map();
      rows.forEach((r, i) => { if (ok(v[i])) { const s = sum.get(r.sector) ?? [0, 0]; sum.set(r.sector, [s[0] + v[i], s[1] + 1]); } });
      v = v.map((x, i) => { const s = sum.get(rows[i].sector); return ok(x) ? x - s[0] / s[1] : NaN; });
    }
    return percentiles(v).map(p => (dir === 'low' ? 100 - p : p));
  });
  const all = used.reduce((a, f) => a + f.weight, 0);
  return rows.map((row, i) => {
    const have = used.reduce((a, f, k) => a + (ok(table[k][i]) ? f.weight : 0), 0);
    const parts = used.map((f, k) => ({ key: f.key, score: table[k][i], add: ok(table[k][i]) && have ? (table[k][i] * f.weight) / have : 0 }));
    return { ...row, parts, score: all > 0 && have >= all / 2 ? parts.reduce((a, p) => a + p.add, 0) : NaN };
  }).sort((a, b) => ok(b.score) - ok(a.score) || b.score - a.score || 0);
}

/** 没有结果时的出路：分别去掉每一条，看能剩下多少，按剩余数量排序 */
export function relax(rows, screen) {
  return screen.groups.flatMap((g, gi) => g.rules.map((rule, ri) => ({ gi, ri, rule }))).filter(x => complete(x.rule)).map(x => {
    const next = { ...screen, groups: screen.groups.map((g, i) => (i === x.gi ? { ...g, rules: g.rules.filter((_, k) => k !== x.ri) } : g)) };
    return { ...x, next, left: rows.filter(r => passes(next, r)).length };
  }).filter(x => x.left > 0).sort((a, b) => b.left - a.left);
}
