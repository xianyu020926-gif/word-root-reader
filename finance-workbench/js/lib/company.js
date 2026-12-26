// 公司研究的纯逻辑：报表行、历史市盈率、规则看点、同行分位。
const ok = (...xs) => xs.every(Number.isFinite);
const div = (a, b) => (ok(a, b) && b !== 0 ? a / b : NaN);
const debt = s => (s.shortDebt ?? 0) + (s.longDebt ?? 0);
export const median = list => { const x = list.filter(Number.isFinite).sort((a, b) => a - b), n = x.length; return n ? (n % 2 ? x[(n - 1) / 2] : (x[n / 2 - 1] + x[n / 2]) / 2) : NaN; };
/** x 高于 list 中多大比例，0–1 */
export const rank = (list, x) => { const v = list.filter(Number.isFinite); return v.length && ok(x) ? (v.filter(y => y < x).length + v.filter(y => y === x).length / 2) / v.length : NaN; };

/** [字段, 名称, 级别]：1 合计，2 明细，3 每股。neg 表示列示时取负；bank 给金融企业换名或隐藏 */
export const LINES = {
  income: [['revenue', '营业收入', 1, { bank: '营业收入（利息净收入等）' }], ['cogs', '营业成本', 2, { bank: '信用减值等成本' }], ['grossProfit', '毛利', 1, { bank: '减值后收入' }], ['sga', '销售及管理费用', 2, { bank: '业务及管理费' }], ['rnd', '研发费用', 2, { bank: '科技投入' }], ['ebit', '营业利润（EBIT）', 1], ['interest', '利息支出', 2, { bank: null }], ['pretax', '利润总额', 1], ['tax', '所得税', 2], ['netIncome', '净利润', 1], ['da', '折旧与摊销', 2], ['ebitda', 'EBITDA', 2, { bank: null }], ['eps', '每股收益（元）', 3]],
  balance: [['cash', '现金及等价物', 2], ['receivables', '应收账款', 2, { bank: null }], ['inventory', '存货', 2, { bank: null }], ['otherCurrentAssets', '其他流动资产', 2], ['currentAssets', '流动资产合计', 1, { bank: null }], ['ppe', '固定资产', 2], ['goodwill', '商誉', 2], ['otherNonCurrentAssets', '其他非流动资产', 2, { bank: '贷款和投资' }], ['totalAssets', '资产总计', 1], ['payables', '应付账款', 2, { bank: null }], ['shortDebt', '短期借款', 2, { bank: null }], ['otherCurrentLiabilities', '其他流动负债', 2], ['currentLiabilities', '流动负债合计', 1, { bank: null }], ['longDebt', '长期借款', 2, { bank: null }], ['otherNonCurrentLiabilities', '其他非流动负债', 2, { bank: '存款和其他负债' }], ['totalLiabilities', '负债合计', 1], ['retainedEarnings', '其中：留存收益', 2], ['equity', '净资产', 1]],
  cash: [['netIncome', '净利润', 2], ['da', '折旧与摊销', 2], ['cfo', '经营活动现金流', 1], ['capex', '资本开支', 2], ['fcf', '自由现金流', 1], ['dividendsPaid', '现金分红', 2], ['buyback', '回购', 2]],
};
export const linesFor = (kind, bank) => LINES[kind].filter(l => !(bank && l[3]?.bank === null)).map(([key, label, level, o]) => ({ key, label: (bank && o?.bank) || label, level }));

/** 报表格子：mode 为 amount 金额、growth 同比（prior 返回上年同期）、share 占收入或总资产 */
export function cell(row, key, mode, kind, prior) {
  const v = row[key];
  if (mode === 'growth') return prior && prior[key] > 0 ? div(v, prior[key]) - 1 : NaN;
  if (mode === 'share') return key === 'eps' ? NaN : div(v, kind === 'balance' ? row.totalAssets : row.revenue);
  return v;
}

/** 每个交易日的滚动市盈率：当时已披露的最近四个季度净利润（季末后 lag 天披露） */
export function peHistory({ t, c }, quarterly, { lag = 45 } = {}) {
  const ttm = [];
  for (let i = 3; i < quarterly.length; i++) { const w = quarterly.slice(i - 3, i + 1); ttm.push({ from: w[3].end + lag * 86400000, eps: w.reduce((s, q) => s + q.netIncome, 0) / w[3].shares }); }
  const out = { t: [], pe: [] };
  for (let i = 0, k = -1; i < t.length; i++) { while (k + 1 < ttm.length && ttm[k + 1].from <= t[i]) k++; if (k < 0) continue; out.t.push(t[i]); out.pe.push(ttm[k].eps > 0 ? c[i] / ttm[k].eps : NaN); }
  const v = out.pe.filter(Number.isFinite).sort((a, b) => a - b), q = p => v[Math.min(v.length - 1, Math.floor(v.length * p))];
  return { ...out, low: q(0.2), median: median(v), high: q(0.8), now: out.pe.at(-1), rank: rank(v, out.pe.at(-1)) };
}

const WHERE = { bank: '业务及管理', other: '销售和管理' };
/** 一元收入去了哪里 */
export function moneyFlow(s, bank) {
  return [{ label: '收入', value: s.revenue, total: true }, { label: bank ? '减值等' : '成本', value: -s.cogs }, { label: bank ? '管理费' : WHERE.other, value: -s.sga }, { label: bank ? '科技' : '研发', value: -s.rnd }, ...(s.interest > 0 ? [{ label: '利息', value: -s.interest }] : []), ...(Math.abs(s.pretax - (s.ebit - s.interest)) > 1e-6 * s.revenue ? [{ label: '其他', value: s.pretax - s.ebit + s.interest }] : []), { label: '所得税', value: -s.tax }, { label: '净利润', value: s.netIncome, total: true }].filter(x => x.total || Math.abs(x.value) > 0);
}

const p1 = x => `${(x * 100).toFixed(1)}%`, x1 = x => x.toFixed(1);
/** 按规则生成看点。tone：good 加分，bad 要核实，note 中性 */
export function insights({ annual, bank, f, pe, peers = {} }) {
  const out = [], add = (tone, text) => out.push({ tone, text });
  const a = annual, n = a.length, c = a[n - 1], p = a[n - 2];
  if (!c || !p) return out;
  let up = 0, down = 0;
  for (let i = n - 1; i > 0 && a[i].revenue > a[i - 1].revenue; i--) up++;
  for (let i = n - 1; i > 0 && a[i].revenue < a[i - 1].revenue; i--) down++;
  const cagr = (c.revenue / a[0].revenue) ** (1 / (n - 1)) - 1;
  if (up >= 3) add(cagr >= 0.1 ? 'good' : 'note', `收入连续 ${up} 年增长，${n - 1} 年年均 ${p1(cagr)}`);
  else if (down >= 2) add('bad', `收入连续 ${down} 年下滑，最近一年 ${p1(c.revenue / p.revenue - 1)}`);
  const m = s => div(s.netIncome, s.revenue), old = a[Math.max(0, n - 4)], dm = m(c) - m(old);
  if (Math.abs(dm) >= 0.015) add(dm > 0 ? 'good' : 'bad', `净利率从 ${old.period} 年的 ${p1(m(old))} ${dm > 0 ? '升到' : '降到'} ${p1(m(c))}`);
  const roe = a.slice(1).map((s, i) => div(s.netIncome, (s.equity + a[i].equity) / 2)), high = roe.slice(-3).every(x => x >= 0.15);
  if (high) add('good', `最近三年净资产收益率都在 15% 以上，最新 ${p1(roe.at(-1))}`);
  else if (roe.at(-1) < 0.08) add('bad', `净资产收益率只有 ${p1(roe.at(-1))}，低于多数公司的股权成本`);
  if (!bank) {
    const cfo = a.reduce((s, x) => s + x.cfo, 0), ni = a.reduce((s, x) => s + x.netIncome, 0), conv = div(cfo, ni);
    if (ni > 0) add(conv >= 0.95 ? 'good' : conv < 0.75 ? 'bad' : 'note', `${n} 年累计经营现金流是净利润的 ${conv.toFixed(2)} 倍，${conv >= 0.95 ? '利润基本变成了现金' : conv < 0.75 ? '有不少利润还停在账上' : '大部分利润有现金支撑'}`);
    const days = (s, k, by) => div(s[k], s[by]) * 365;
    for (const [k, by, name] of [['receivables', 'revenue', '应收账款'], ['inventory', 'cogs', '存货']]) { const d1 = days(c, k, by), d0 = days(p, k, by); if (d1 > d0 * 1.08 && d1 - d0 > 4) add('bad', `${name}天数从 ${Math.round(d0)} 天增加到 ${Math.round(d1)} 天，${k === 'inventory' ? '卖得比以前慢' : '回款比以前慢'}`); }
    const net = debt(c) - c.cash;
    if (net < 0) add('good', `现金比有息负债多 ${x1(-net)} 亿，偿债没有压力`);
    else if (net / c.ebitda > 3) add('bad', `净负债相当于 ${x1(net / c.ebitda)} 年的 EBITDA，借得偏多`);
    if (c.interest > 0 && c.ebit / c.interest < 4) add('bad', `营业利润只够付 ${x1(c.ebit / c.interest)} 次利息`);
    if (c.fcf < 0) add('bad', '最近一年自由现金流为负，扩张要靠借钱或融资');
    else if (c.dividendsPaid > c.fcf) add('bad', '分红超过了自由现金流，长期难以维持');
  }
  const ds = c.shares / a[0].shares - 1;
  if (ds > 0.03) add('bad', `${n - 1} 年里股本增加了 ${p1(ds)}，老股东被摊薄`);
  else if (ds < -0.01) add('good', `${n - 1} 年里回购注销了 ${p1(-ds)} 的股本`);
  if (pe && ok(pe.rank)) { if (pe.rank >= 0.85) add('bad', `市盈率 ${x1(pe.now)} 倍，比过去两年里 ${Math.round(pe.rank * 100)}% 的时间都贵`); else if (pe.rank <= 0.15) add('good', `市盈率 ${x1(pe.now)} 倍，处在过去两年最低的 ${Math.max(1, Math.round(pe.rank * 100))}%`); }
  if (ok(f?.pe, peers.pe)) { const k = f.pe / peers.pe; if (k >= 1.4 || k <= 0.7) add('note', `市盈率是同行中位数的 ${k.toFixed(1)} 倍${ok(f.revGrowth, peers.revGrowth) ? `，收入增速 ${p1(f.revGrowth)}，同行 ${p1(peers.revGrowth)}` : ''}`); }
  const order = { bad: 0, good: 1, note: 2 };
  return out.sort((x, y) => order[x.tone] - order[y.tone]);
}
