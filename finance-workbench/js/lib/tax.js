// 中国个人所得税：居民个人综合所得（纯函数）。金额单位为元，税额四舍五入到分。
// 全年一次性奖金单独计税的政策执行到 2027-12-31（财政部 税务总局公告 2023 年第 30 号），到期后是否延续以新公告为准。
// 结果是按公开规则的估算，不构成税务意见，实际以税务机关核定为准。

const ok = (...xs) => xs.every(Number.isFinite);
const cents = x => Math.round(x * 100 + 1e-6) / 100;

/** 规则核对日期与依据 */
export const POLICY = {
  asOf: '2026-12-25',
  taxYear: 2026,
  bonusUntil: '2027-12-31',
  sources: [
    { id: 'law', title: '中华人民共和国个人所得税法（2018 年修正）', note: '综合所得税率表、每年 60,000 元基本减除费用' },
    { id: 'withhold', title: '国家税务总局公告 2018 年第 56、61 号', note: '累计预扣法，劳务报酬、稿酬、特许权使用费预扣率' },
    { id: 'special', title: '国发〔2018〕41 号、国发〔2022〕8 号、国发〔2023〕13 号', note: '专项附加扣除项目与现行标准' },
    { id: 'bonus', title: '财政部 税务总局公告 2023 年第 30 号', note: '全年一次性奖金单独计税，执行至 2027-12-31' },
    { id: 'exempt', title: '财政部 税务总局公告 2023 年第 32 号', note: '年收入不超过 12 万元或补税不超过 400 元免于汇算补税（扣缴义务人未依法预扣的除外），执行至 2027-12-31' },
  ],
};

const table = (caps, quicks) => [0.03, 0.1, 0.2, 0.25, 0.3, 0.35, 0.45].map((rate, i) => ({ level: i + 1, from: caps[i - 1] ?? 0, upTo: caps[i] ?? Infinity, rate, quick: quicks[i] }));

/** 综合所得年度税率表 [{level, from, upTo, rate, quick}] */
export const BRACKETS = table([36000, 144000, 300000, 420000, 660000, 960000], [0, 2520, 16920, 31920, 52920, 85920, 181920]);
/** 按月换算的税率表，全年一次性奖金用奖金 ÷ 12 查这张表 */
export const MONTHLY_BRACKETS = table([3000, 12000, 25000, 35000, 55000, 80000], [0, 210, 1410, 2660, 4410, 7160, 15160]);
/** 劳务报酬预扣率表（按每次预扣预缴应纳税所得额） */
export const LABOR_BRACKETS = [
  { level: 1, from: 0, upTo: 20000, rate: 0.2, quick: 0 },
  { level: 2, from: 20000, upTo: 50000, rate: 0.3, quick: 2000 },
  { level: 3, from: 50000, upTo: Infinity, rate: 0.4, quick: 7000 },
];
export const BASIC_DEDUCTION = 60000;

const bracketOf = (x, list) => list.find(b => x <= b.upTo);
const taxOn = (x, list = BRACKETS) => {
  if (!(x > 0)) return { tax: 0, rate: 0, quick: 0, level: 0 };
  const b = bracketOf(x, list);
  return { tax: cents(x * b.rate - b.quick), rate: b.rate, quick: b.quick, level: b.level };
};

// ---------- 专项附加扣除 ----------

/** 现行标准（依据见 POLICY.sources 的 special 项）。per 为 'month' 或 'year'，amount 单位元 */
export const SPECIAL_DEDUCTIONS = [
  { key: 'children', name: '子女教育', per: 'month', amount: 2000, unit: '每个子女', rule: '年满 3 岁的学前教育到博士阶段；父母一方全额，或双方各扣一半', source: '国发〔2023〕13 号' },
  { key: 'infants', name: '3 岁以下婴幼儿照护', per: 'month', amount: 2000, unit: '每个婴幼儿', rule: '出生当月到满 3 岁前一个月；父母一方全额，或双方各扣一半', source: '国发〔2022〕8 号、国发〔2023〕13 号' },
  { key: 'elderly', name: '赡养老人', per: 'month', amount: 3000, unit: '独生子女', rule: '父母年满 60 周岁；非独生子女与兄弟姐妹分摊，每人每月不超过 1,500 元', source: '国发〔2023〕13 号', options: [{ label: '独生子女', amount: 3000 }, { label: '非独生子女（上限）', amount: 1500 }] },
  { key: 'loan', name: '住房贷款利息', per: 'month', amount: 1000, unit: '首套住房贷款', rule: '实际还贷期间，最长 240 个月；与住房租金不能同时享受', source: '国发〔2018〕41 号' },
  { key: 'rent', name: '住房租金', per: 'month', amount: 1500, unit: '按工作城市', rule: '在工作城市没有自有住房；与住房贷款利息不能同时享受', source: '国发〔2018〕41 号', options: [{ label: '直辖市、省会、计划单列市等', amount: 1500 }, { label: '市辖区户籍人口超过 100 万', amount: 1100 }, { label: '市辖区户籍人口不超过 100 万', amount: 800 }] },
  { key: 'degree', name: '继续教育（学历）', per: 'month', amount: 400, unit: '本人', rule: '学历（学位）教育期间，同一学历最长 48 个月', source: '国发〔2018〕41 号' },
  { key: 'certificate', name: '继续教育（职业资格）', per: 'year', amount: 3600, unit: '取得证书当年', rule: '技能人员或专业技术人员职业资格证书', source: '国发〔2018〕41 号' },
  { key: 'medical', name: '大病医疗', per: 'year', amount: 80000, floor: 15000, unit: '医保目录内自付部分', rule: '全年自付累计超过 15,000 元的部分据实扣除，最多 80,000 元；只在年度汇算时扣', source: '国发〔2018〕41 号' },
];

/**
 * 专项附加扣除全年合计 → {total, items:[{key,name,amount}]}。
 * children、infants 是人数，share 是本人扣除比例（1 或 0.5）；elderly、rent 是每月金额；
 * loan、degree、certificate 为 true/false；medical 是全年医保目录内自付金额；months 是享受月数。
 * 同时填了房贷和房租时只计较大的一项。
 */
export function specialTotal(input) {
  const { children = 0, infants = 0, share = 1, elderly = 0, loan = false, rent = 0, degree = false, certificate = false, medical = 0, months = 12 } = input ?? {};
  if (!ok(children, infants, share, elderly, rent, medical, months)) return { total: NaN, items: [] };
  const rule = Object.fromEntries(SPECIAL_DEDUCTIONS.map(d => [d.key, d]));
  const house = loan && rule.loan.amount >= rent ? 'loan' : rent > 0 ? 'rent' : '';
  const amount = {
    children: children * rule.children.amount * share * months,
    infants: infants * rule.infants.amount * share * months,
    elderly: Math.min(elderly, rule.elderly.amount) * months,
    loan: house === 'loan' ? rule.loan.amount * months : 0,
    rent: house === 'rent' ? Math.min(rent, rule.rent.amount) * months : 0,
    degree: degree ? rule.degree.amount * months : 0,
    certificate: certificate ? rule.certificate.amount : 0,
    medical: Math.min(rule.medical.amount, Math.max(0, medical - rule.medical.floor)),
  };
  const items = SPECIAL_DEDUCTIONS.filter(d => amount[d.key] > 0).map(d => ({ key: d.key, name: d.name, amount: amount[d.key] }));
  return { total: items.reduce((s, x) => s + x.amount, 0), items };
}

// ---------- 综合所得年度税额 ----------

/**
 * 全年综合所得应纳税额。
 * income 工资薪金；labor 劳务报酬、author 稿酬、royalty 特许权使用费（都是全年税前收入，按规定折算成收入额）；
 * social 个人缴纳的三险一金；special 专项附加扣除；other 其他依法扣除（年金、个人养老金每年最多 12,000 元等）。
 * 给出 withheld（已预扣税额）时返回 settle：diff 正数为应退、负数为应补，exempt 表示可免于补税。
 * net = 全部收入 − 三险一金 − 个税；effective 是税额占收入的比例；toNext 是距下一档还差的应纳税所得额。
 */
export function iit(input) {
  const { income = 0, labor = 0, author = 0, royalty = 0, social = 0, special = 0, other = 0, basic = BASIC_DEDUCTION, withheld } = input ?? {};
  const all = [income, labor, author, royalty, social, special, other, basic];
  if (!ok(...all) || all.some(x => x < 0)) {
    return { gross: NaN, base: NaN, deductions: NaN, taxable: NaN, rate: NaN, quick: NaN, level: NaN, tax: NaN, net: NaN, effective: NaN, toNext: NaN, settle: null };
  }
  const gross = income + labor + author + royalty;
  // 劳务、稿酬、特许权使用费先减 20% 费用，稿酬再打七折
  const base = income + (labor + royalty) * 0.8 + author * 0.56;
  const deductions = basic + social + special + other;
  const taxable = cents(Math.max(0, base - deductions));
  const { tax, rate, quick, level } = taxOn(taxable);
  let settle = null;
  if (ok(withheld)) {
    const diff = cents(withheld - tax);
    settle = { diff, exempt: diff < 0 && (gross <= 120000 || diff >= -400) };
  }
  return {
    gross, base: cents(base), deductions, taxable, rate, quick, level, tax,
    net: cents(gross - social - tax),
    effective: gross > 0 ? tax / gross : 0,
    toNext: level === 7 ? Infinity : cents((bracketOf(taxable, BRACKETS)).upTo - taxable),
    settle,
  };
}

// ---------- 全年一次性奖金 ----------

/** 全年一次性奖金单独计税：奖金 ÷ 12 查月度税率表，税额 = 奖金 × 税率 − 速算扣除数（只减一次） */
export function bonusTax(x) {
  if (!ok(x) || x < 0) return { tax: NaN, rate: NaN, quick: NaN, net: NaN };
  const { rate, quick } = taxOn(x / 12, MONTHLY_BRACKETS);
  const tax = cents(x * rate - quick);
  return { tax, rate, quick, net: cents(x - tax) };
}

/**
 * 奖金“盲区”：刚跨档时税额跳升，奖金落在 (from, to) 内，税后反而不如只发 from。
 * jump 是跨档多出的税额。只适用于单独计税。
 */
export const BONUS_CLIFFS = MONTHLY_BRACKETS.slice(0, -1).map((b, i) => {
  const next = MONTHLY_BRACKETS[i + 1], from = b.upTo * 12;
  const net = from * (1 - b.rate) + b.quick;
  return { from, to: cents((net - next.quick) / (1 - next.rate)), jump: cents(from * (next.rate - b.rate) - next.quick + b.quick) };
});

/**
 * 年终奖两种计税方式比较。income 是不含奖金的全年工资，其余参数同 iit。
 * separate / merged：{wageTax, bonusTax, total, net}；best 是税少的方式，save 是省下的税额。
 * cliff：奖金落在盲区时为 {from, to, loss}，loss 是比只发 from 少到手的钱，否则为 null。
 * split：全年总额不变时工资与奖金的最省税拆法 {wage, bonus, tax, save}，save 相对 best；同样省税时取改动最小的。
 */
export function compareBonus(input) {
  const { income = 0, bonus = 0, ...rest } = input ?? {};
  const wage = iit({ income, ...rest }), all = iit({ income: income + bonus, ...rest }), single = bonusTax(bonus);
  if (!ok(wage.tax, all.tax, single.tax)) return { separate: null, merged: null, best: '', save: NaN, cliff: null, split: null };
  const separate = { wageTax: wage.tax, bonusTax: single.tax, total: cents(wage.tax + single.tax), net: cents(wage.net + single.net) };
  const merged = { wageTax: all.tax, bonusTax: 0, total: all.tax, net: all.net };
  const best = separate.total < merged.total ? 'separate' : 'merged';
  const least = Math.min(separate.total, merged.total);

  const hit = BONUS_CLIFFS.find(c => bonus > c.from && bonus < c.to);
  const cliff = hit ? { from: hit.from, to: hit.to, loss: cents(bonusTax(hit.from).net - single.net) } : null;

  // 总税额对奖金额分段线性，最小值只会出现在两张税率表的档位边界上
  const total = income + bonus, free = wage.deductions - (wage.base - income);
  const edges = [0, total, bonus, ...BONUS_CLIFFS.map(c => c.from), total - free, ...BRACKETS.slice(0, -1).map(b => total - free - b.upTo)];
  const plans = edges.filter(b => b >= 0 && b <= total).map(b => {
    const x = cents(b);
    return { wage: cents(total - x), bonus: x, tax: cents(iit({ ...rest, income: total - x }).tax + bonusTax(x).tax) };
  });
  const min = Math.min(...plans.map(p => p.tax));
  const pick = plans.filter(p => p.tax <= min + 0.005).reduce((a, b) => (Math.abs(b.bonus - bonus) < Math.abs(a.bonus - bonus) ? b : a));
  return { separate, merged, best, save: cents(Math.abs(separate.total - merged.total)), cliff, split: { ...pick, save: cents(least - pick.tax) } };
}

// ---------- 预扣预缴 ----------

const EACH = ['income', 'social', 'special', 'other'];

/**
 * 工资薪金 12 个月累计预扣。income、social、special、other 是每月金额，或长度 12 的数组。
 * startMonth 是在本单位入职的月份；firstJob 为当年首次就业，减除费用从 1 月起算（公告 2020 年第 13 号）；
 * lowIncome 为上年在同一单位且全年工资不超过 6 万元，全年 6 万元减除费用 1 月起一次扣足（公告 2020 年第 19 号）。
 * bonus 在 bonusMonth 发放并单独计税，bonusMode:'merged' 时并入当月工资。
 * 返回 {rows:[{month,income,social,cumIncome,cumDeduct,taxable,rate,quick,cumTax,tax,bonus,bonusTax,net}], income, tax, net}。
 */
export function withholding(options) {
  const { startMonth = 1, firstJob = false, lowIncome = false, bonus = 0, bonusMonth = 12, bonusMode = 'separate', ...input } = options ?? {};
  const series = Object.fromEntries(EACH.map(k => {
    const v = input[k] ?? 0;
    return [k, Array.from({ length: 12 }, (_, i) => (Array.isArray(v) ? v[i] ?? 0 : v))];
  }));
  if (!ok(startMonth, bonus, bonusMonth, ...Object.values(series).flat()) || startMonth < 1 || startMonth > 12) return { rows: [], income: NaN, tax: NaN, net: NaN };
  const rows = [];
  let cumIncome = 0, cumOther = 0, cumTax = 0;
  for (let month = Math.round(startMonth); month <= 12; month++) {
    const [wage, social, special, other] = EACH.map(k => series[k][month - 1]);
    const paid = month === bonusMonth ? bonus : 0, merged = bonusMode === 'merged' ? paid : 0;
    const months = firstJob ? month : month - Math.round(startMonth) + 1;
    const basic = lowIncome ? BASIC_DEDUCTION : months * BASIC_DEDUCTION / 12;
    cumIncome = cents(cumIncome + wage + merged);
    cumOther = cents(cumOther + social + special + other);
    const taxable = cents(Math.max(0, cumIncome - basic - cumOther));
    const due = taxOn(taxable);
    // 累计应扣小于已扣时当月不扣也不退，留到年度汇算
    const tax = cents(Math.max(0, due.tax - cumTax));
    cumTax = cents(cumTax + tax);
    const separate = merged || !paid ? 0 : bonusTax(paid).tax;
    rows.push({
      month, income: wage, social, cumIncome, cumDeduct: basic + cumOther, taxable, rate: due.rate, quick: due.quick, cumTax, tax,
      bonus: paid, bonusTax: separate, net: cents(wage + paid - social - tax - separate),
    });
  }
  const sum = f => cents(rows.reduce((s, r) => s + f(r), 0));
  return { rows, income: sum(r => r.income + r.bonus), tax: sum(r => r.tax + r.bonusTax), net: sum(r => r.net) };
}

/**
 * 劳务报酬 'labor'、稿酬 'author'、特许权使用费 'royalty' 的单次预扣。
 * 每次收入不超过 4,000 元减 800 元，超过的减 20%；稿酬再按 70% 计。credited 是计入年度综合所得的收入额。
 */
export function laborTax(x, kind = 'labor') {
  if (!ok(x) || x < 0 || !['labor', 'author', 'royalty'].includes(kind)) return { taxable: NaN, rate: NaN, quick: NaN, tax: NaN, net: NaN, credited: NaN };
  const share = kind === 'author' ? 0.7 : 1;
  const taxable = cents(Math.max(0, x <= 4000 ? x - 800 : x * 0.8) * share);
  const due = kind === 'labor' ? taxOn(taxable, LABOR_BRACKETS) : { tax: cents(taxable * 0.2), rate: 0.2, quick: 0 };
  return { taxable, rate: due.rate, quick: due.quick, tax: due.tax, net: cents(x - due.tax), credited: cents(x * 0.8 * share) };
}
