import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsBetween, nth, nyseHolidays, rollCn, toIcs, usSummer } from '../js/lib/events.js';

const find = (list, t) => list.filter(e => e.title.includes(t)).map(e => `${e.date} ${e.time ?? ''}`.trim());
test('纽约证交所 2027 年休市日', () => {
  assert.deepEqual(nyseHolidays(2027).map(x => x[0]), ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
  assert.deepEqual(nyseHolidays(2028).map(x => x[0]).slice(0, 4), ['2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29']);
});
test('夏令时切换影响北京时间', () => {
  assert.equal(usSummer('2027-03-13'), false); assert.equal(usSummer('2027-03-14'), true); assert.equal(usSummer('2027-11-07'), false);
  const y = eventsBetween('2027-01-01', '2027-12-31');
  assert.deepEqual(find(y, '美联储利率决议'), ['2027-01-28 03:00', '2027-03-18 02:00', '2027-04-29 02:00', '2027-06-10 02:00', '2027-07-29 02:00', '2027-09-16 02:00', '2027-11-18 03:00']);
  assert.deepEqual(find(y, '日本央行').length, 8);
  assert.equal(find(y, 'CPI').length, 24); assert.equal(find(y, '非农').length, 12);
  assert.equal(find(y, '美国 3 月 CPI')[0], '2027-04-13 20:30');
});
test('LPR 遇春节、周末顺延', () => {
  assert.equal(rollCn('2027-02-06'), '2027-02-15'); // 春节 2 月 5–13 日，14 日是周日
  assert.equal(rollCn('2027-03-20'), '2027-03-22');
  assert.equal(nth(2027, 1, 5, 3), '2027-01-15');
});
test('自建、账单、贷款、财报都会出现，且按时间排序、不重复', () => {
  const list = eventsBetween('2027-01-01', '2027-03-31', {
    user: [{ id: 'u1', date: '2027-01-05', title: '体检', time: '08:00' }, { id: 'u2', date: '2028-01-05', title: '太远' }], symbols: ['XLBD', 'XLBD', 'BTC'],
    recurring: [{ id: 'r1', name: '房租', type: 'expense', amount: 5200, currency: 'CNY', freq: 'monthly', day: 1, next: '2027-01-01', active: true }],
    loans: [{ id: 'l1', name: '车贷', principal: 90000, rate: 0, months: 36, method: 'annuity', startDate: '2026-01-18', currency: 'CNY' }],
  });
  assert.deepEqual([find(list, '体检').length, find(list, '太远').length, find(list, '房租').length, find(list, '车贷').length], [1, 0, 3, 3]);
  assert.equal(list.filter(e => e.kind === 'earnings' && e.symbol).length, 1);
  assert.equal(new Set(list.map(e => e.id)).size, list.length);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].date <= list[i].date);
  assert.ok(list.filter(e => e.approx).every(e => e.note.includes('以官方公告为准')));
});
test('ICS：全天与定时、转义、折行', () => {
  const text = toIcs([{ id: 'a', date: '2027-01-28', time: '03:00', title: '决议, 重要; 注意', note: '第一行\n第二行' }, { id: 'b', date: '2027-02-05', end: '2027-02-13', title: `休市${'很长'.repeat(40)}` }], new Date('2027-01-01T00:00:00Z'));
  assert.match(text, /DTSTART:20270127T190000Z/); assert.match(text, /SUMMARY:决议\\, 重要\\; 注意/); assert.match(text, /DESCRIPTION:第一行\\n第二行/);
  assert.match(text, /DTSTART;VALUE=DATE:20270205\r\nDTEND;VALUE=DATE:20270214/);
  for (const line of text.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75);
});
