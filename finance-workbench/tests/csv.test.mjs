import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSACTION_TEMPLATE, decode, parse, parseBars, parseNumber, parseTransactions, stringify, toObjects } from '../js/lib/csv.js';
import { positions } from '../js/lib/portfolio.js';

const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const days = r => r.bars.map(b => new Date(b.t).toISOString().slice(0, 10));
const row = b => [b.o, b.h, b.l, b.c, b.v];
const bytes = s => { const b = Buffer.from(s, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

test('RFC 4180：引号、换行、CRLF、BOM、空单元格', () => {
  const r = parse('\uFEFFa,b,c\r\n"x, ""y""","l1\r\nl2",\r\n\r\n1,2\n"未闭合,3');
  assert.deepEqual(r.header, ['a', 'b', 'c']);
  assert.deepEqual(r.rows, [['x, "y"', 'l1\r\nl2', ''], ['1', '2', ''], ['未闭合,3', '', '']]);
  assert.deepEqual(toObjects(r)[1], { a: '1', b: '2', c: '' });
  assert.deepEqual(parse('').rows, []);
  assert.deepEqual(parse(undefined).header, []);
});

test('分隔符自动识别', () => {
  assert.equal(parse('a;b\n1,5;2,5\n3,5;4,5').delimiter, ';');
  assert.equal(parse('a\tb\n1,000\t2').delimiter, '\t');
  assert.equal(parse('a,b;x\n1,2\n3,4').delimiter, ',');
  assert.equal(parse('只有一列\n1').delimiter, ',');
});

test('导出：往返一致，公式前缀被中和', () => {
  const rows = [{ 代码: '000001', 备注: '=HYPERLINK("http://x")', 数: -5.5 }, { 代码: '+86 138', 备注: '多行\n"引号"', 数: NaN }, { 代码: '-3.5%', 备注: '@cmd', 数: 1e-7 }];
  const text = stringify(rows);
  assert.deepEqual(parse(text).rows, [['000001', '\'=HYPERLINK("http://x")', '-5.5'], ["'+86 138", '多行\n"引号"', ''], ['-3.5%', "'@cmd", '1e-7']]);
  assert.equal(stringify(rows.slice(0, 1), [{ key: '数', label: '数量' }, { label: '两倍', value: r => r.数 * 2 }]), '数量,两倍\r\n-5.5,-11\r\n');
  assert.equal(stringify([[1, 'a']], ['x', 'y'], { bom: true }), '\uFEFFx,y\r\n1,a\r\n');
  assert.equal(stringify([]), '');
});

test('数字写法', () => {
  const cases = { '1,234.5': 1234.5, '1.2M': 1.2e6, '850.3K': 850300, '3.4万': 34000, '1.2亿': 1.2e8, '¥1,000': 1000, 'HK$12': 12, '(5.5)': -5.5, '△3': -3, '12.5%': 0.125, '−7': -7, '１２３': 123, '="00012"': 12, '3,180円': 3180 };
  for (const [s, v] of Object.entries(cases)) assert.ok(Math.abs(parseNumber(s) - v) < 1e-9 * Math.max(1, Math.abs(v)), `${s} → ${parseNumber(s)}`);
  assert.equal(parseNumber('1.234,56', { comma: true }), 1234.56);
  for (const s of ['', '--', 'null', 'N/A', 'abc', null, '1.2.3']) assert.ok(Number.isNaN(parseNumber(s)), String(s));
});

test('Yahoo：缺失行跳过，可按 Adj Close 复权', () => {
  const src = 'Date,Open,High,Low,Close,Adj Close,Volume\n2026-12-22,10,11,9,10,5,1000\n2026-12-23,null,null,null,null,null,null\n2026-12-24,10.5,12,10,11.5,11.5,2000\n';
  const r = parseBars(src);
  assert.deepEqual([r.format, r.skipped, days(r)], ['Yahoo Finance', 1, ['2026-12-22', '2026-12-24']]);
  assert.deepEqual(row(r.bars[0]), [10, 11, 9, 10, 1000]);
  assert.equal(r.bars[0].t, utc(2026, 12, 22));
  assert.deepEqual(row(parseBars(src, { adjusted: true }).bars[0]), [5, 5.5, 4.5, 5, 1000]);
});

test('Investing.com：倒序、千分位、量级后缀、三种日期写法', () => {
  const make = (a, b) => `"Date","Price","Open","High","Low","Vol.","Change %"\n"${a}","1,234.50","1,230.00","1,240.10","1,220.00","1.20M","0.35%"\n"${b}","1,230.2","1,229","1,235","1,221","850.3K","-0.12%"\n`;
  for (const [a, b] of [['Dec 24, 2026', 'Dec 23, 2026'], ['24/12/2026', '23/12/2026'], ['12/24/2026', '12/23/2026']]) {
    const r = parseBars(make(a, b));
    assert.deepEqual([r.format, days(r)], ['Investing.com', ['2026-12-23', '2026-12-24']], a);
    assert.deepEqual(row(r.bars[1]), [1230, 1240.1, 1220, 1234.5, 1.2e6]);
  }
  const zh = parseBars('"日期","收盘","开盘","高","低","交易量","涨跌幅"\n"2026年12月24日","10.4","10.1","10.5","9.9","1.2亿","1%"\n');
  assert.deepEqual([zh.format, row(zh.bars[0])], ['Investing.com', [10.1, 10.5, 9.9, 10.4, 1.2e8]]);
});

test('日月顺序有歧义时看整列是否连贯', () => {
  const file = list => `Date,Close\n${list.map((d, i) => `${d},${i + 1}`).join('\n')}`;
  assert.deepEqual(days(parseBars(file(['01/12/2026', '02/12/2026', '03/12/2026']))), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(days(parseBars(file(['12/01/2026', '12/02/2026', '12/03/2026']))), ['2026-12-01', '2026-12-02', '2026-12-03']);
  const monthly = Array.from({ length: 24 }, (_, i) => `01/${String(i % 12 + 1).padStart(2, '0')}/${2024 + Math.floor(i / 12)}`);
  assert.equal(days(parseBars(file(monthly)))[1], '2024-02-01');
});

test('同花顺、通达信、东方财富、日文、Nasdaq、无表头', () => {
  const ths = parseBars('时间\t开盘\t最高\t最低\t收盘\t涨幅\t振幅\t总手\t金额\n2024-01-02,二\t10.00\t10.50\t9.90\t10.40\t+1.23%\t5.9%\t1,234,567\t12亿\n2024-01-03,三\t0\t0\t0\t10.40\t--\t--\t0\t0\n');
  assert.deepEqual([ths.format, row(ths.bars[0]), row(ths.bars[1])], ['同花顺', [10, 10.5, 9.9, 10.4, 1234567], [10.4, 10.4, 10.4, 10.4, 0]]);
  const tdx = parseBars('600000 浦发银行 日线 前复权\r\n      日期\t    开盘\t    最高\t    最低\t    收盘\t    成交量\t    成交额\r\n1999/11/10\t-0.97\t-0.95\t-1.02\t-0.98\t174085100\t4859102208.00\r\n数据来源:通达信\r\n');
  assert.deepEqual([tdx.format, tdx.skipped, row(tdx.bars[0])], ['通达信', 0, [-0.97, -0.95, -1.02, -0.98, 174085100]]);
  const em = parseBars('日期,开盘,收盘,最高,最低,成交量,成交额,振幅,涨跌幅,涨跌额,换手率\n20261224,10,10.4,10.6,9.8,500,5200,8%,4%,0.4,1%\n');
  assert.deepEqual([em.format, row(em.bars[0])], ['东方财富', [10, 10.6, 9.8, 10.4, 500]]);
  const jp = parseBars('日付,始値,高値,安値,終値,出来高\n2026/12/24,"3,180","3,200","3,150","3,190","1,234,500"\n');
  assert.deepEqual(row(jp.bars[0]), [3180, 3200, 3150, 3190, 1234500]);
  const nq = parseBars('Date,Close/Last,Volume,Open,High,Low\n12/24/2026,$123.45,1234567,$122.00,$124.00,$121.50\n');
  assert.deepEqual([nq.format, row(nq.bars[0])], ['Nasdaq', [122, 124, 121.5, 123.45, 1234567]]);
  assert.deepEqual(row(parseBars('20261223,1,2,0.5,1.5,100\n20261224,1.5,2.5,1,2,200\n').bars[1]), [1.5, 2.5, 1, 2, 200]);
});

test('只有收盘价、去重、排序、分钟合并、欧洲小数', () => {
  const nav = parseBars('净值日期,单位净值,累计净值\n2026-12-24,1.23,2.0\n2026-12-23,1.21,1.9\n2026-12-23,1.20,1.9\n');
  assert.deepEqual([nav.format, nav.closeOnly, nav.duplicates, days(nav)], ['基金净值', true, 1, ['2026-12-23', '2026-12-24']]);
  assert.deepEqual(row(nav.bars[0]), [1.21, 1.21, 1.21, 1.21, 0]);
  const min = '日期,时间,开盘,最高,最低,收盘,成交量\n2026-12-24,09:31,10,11,9,10.5,100\n2026-12-24,09:32,10.5,12,10,11,200\n2026-12-25,09:31,11,11.5,10.8,11.2,300\n';
  const d = parseBars(min), m = parseBars(min, { intraday: true });
  assert.deepEqual([d.merged, d.interval, row(d.bars[0])], [true, '1d', [10, 12, 9, 11, 300]]);
  assert.deepEqual([m.interval, m.bars.length, m.bars[0].t], ['intraday', 3, Date.UTC(2026, 11, 24, 1, 31)]);
  assert.deepEqual(row(parseBars('Date;Open;High;Low;Close\n24.12.2026;1.234,50;1.240,10;1.220,00;1.230,00\n').bars[0]), [1234.5, 1240.1, 1220, 1230, 0]);
  for (const bad of ['', null, '随便一段文字', 'a,b\n1,2', '日期,收盘\n昨天,abc']) assert.deepEqual(parseBars(bad).bars, [], String(bad));
});

test('编码识别：GBK、Shift_JIS（含半角片假名）、UTF-16、UTF-8', () => {
  const gbk = decode(bytes('ucnGsbT6wussyNXG2iy/qsXMvNss1+6437zbLNfutc282yzK1cXMvNsss8m9u8G/DQq589bdxLO+xiwyMDI2LTEyLTI0LDEwLjEsMTAuNSw5LjksMTAuNCwxMjAwMDANCg=='));
  assert.deepEqual(row(parseBars(gbk).bars[0]), [10.1, 10.5, 9.9, 10.4, 120000]);
  const sjis = decode(bytes('k/qVdCyObpJsLI2CkmwsiMCSbCyPSZJsLI9vl4iNgg0KMjAyNi8xMi8yNCwiMywxODAiLCIzLDIwMCIsIjMsMTUwIiwiMywxOTAiLCIxLDIzNCw1MDAiDQo='));
  assert.deepEqual(row(parseBars(sjis).bars[0]), [3180, 3200, 3150, 3190, 1234500]);
  assert.match(decode(bytes('grKXmJdwk/osgrKXmJdwk1iWvCyCspeYl3CL4Ip6DQoyMDI2LzEyLzAxLL7M3t2y2sze3SC83bze1bjD3Sw1NDANCjIwMjYvMTIvMDMs1ca42yCyuczeuNssMzk5MA0KMjAyNi8xMi8wNCyCaYJxk4yT+pZ7LDIwMDANCg==')), /^ご利用日,.*ｾﾌﾞﾝｲﾚﾌﾞﾝ/s);
  assert.equal(parseBars(decode(bytes('//7lZR9nCQA2Zdh2DQAKADIAMAAyADYALQAxADIALQAyADQACQAxADAALgA0AA0ACgA='))).bars[0].c, 10.4);
  assert.equal(decode(new TextEncoder().encode('\uFEFF日期,收盘')), '日期,收盘');
  assert.equal(decode(null), '');
});

test('交易流水：模板可直接导入并核算', () => {
  const r = parseTransactions(TRANSACTION_TEMPLATE);
  assert.deepEqual([r.skipped, r.transactions.map(t => t.type)], [0, ['deposit', 'buy', 'sell', 'dividend', 'split', 'interest', 'fee', 'withdraw']]);
  const p = positions(r.transactions);
  assert.deepEqual([p.warnings.length, p.list[0].qty, p.list[0].dividends], [0, 12000, 108]);
});

test('交易流水：券商倒序导出、英文、按数量正负判断、逐行报错', () => {
  const zh = parseTransactions('成交日期,证券代码,证券名称,操作,成交数量,成交均价,手续费,印花税,过户费\n20260203,="000001",平安某行,证券卖出,100,12.5,5,1.25,0.1\n20260203,="000001",平安某行,证券买入,200,12.3,5,0,0.1\n20260102,="000001",平安某行,证券买入,100,11,5,0,0\n合计,,,,,,,,\n');
  assert.deepEqual(zh.transactions.map(t => [t.date, t.type, t.symbol, t.qty, t.price]), [['2026-01-02', 'buy', '000001', 100, 11], ['2026-02-03', 'buy', '000001', 200, 12.3], ['2026-02-03', 'sell', '000001', 100, 12.5]]);
  assert.ok(Math.abs(zh.transactions[2].fee - 5.1) < 1e-12 && zh.transactions[2].tax === 1.25);
  assert.equal(zh.names['000001'], '平安某行');
  const en = parseTransactions('Date,Symbol,Quantity,Price,Commission,Currency\n2026-01-02,ABC,10,5.5,1,USD\n2026-01-03,ABC,-4,6,1,USD\n');
  assert.deepEqual(en.transactions.map(t => [t.type, t.qty, t.currency]), [['buy', 10, 'USD'], ['sell', 4, 'USD']]);
  assert.equal(parseTransactions('日期,类型,代码,数量,价格\n2026-01-02,买入,0700.HK,100,400\n').transactions[0].currency, 'HKD');
  const bad = parseTransactions('日期,类型,代码,数量,价格\n2026-01-02,买入,A,100,\n2026-13-02,买入,A,1,1\n2026-01-02,神秘,A,1,1\n2026-01-02,拆股,A,,,\n');
  assert.deepEqual([bad.transactions.length, bad.skipped, bad.errors.map(e => e.line)], [0, 4, [1, 2, 3, 4]]);
  assert.equal(parseTransactions('日期,类型,代码,拆分比例\n2026-01-02,送股,A,10送3\n').transactions[0].ratio, 1.3);
});
