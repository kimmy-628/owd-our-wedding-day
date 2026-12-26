// 돈계산 검사관: 금액·날짜 계산이 1원·1일이라도 틀리면 실패
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatWon, formatMan, parseWon, pressKey, sumWon, percentFloor, ceilDiv, MAX_AMOUNT } from '../../web/src/lib/money.js';
import { today, dday, daysTogether, daysBetween, longDate, shortDate, monthRange, addMonths, monthsBetween, weekStart, isDate } from '../../web/src/lib/dates.js';

test('금액 표시', () => {
  assert.equal(formatWon(0), '0원');
  assert.equal(formatWon(48000), '48,000원');
  assert.equal(formatWon(1284000), '1,284,000원');
  assert.equal(formatWon(9_999_999_999), '9,999,999,999원');
  assert.equal(formatWon(-88500), '-88,500원');
  assert.equal(formatMan(24_000_000), '2,400만 원');
  assert.equal(formatMan(24_003_400), '2,400만 3,400원');   // 반올림해서 2,400만으로 뭉개지 않음
  assert.equal(formatMan(5_000), '5,000원');
  assert.equal(formatMan(70_000_000), '7,000만 원');
  assert.throws(() => formatWon(1.5));
  assert.throws(() => formatWon(NaN));
});

test('금액 입력 읽기', () => {
  assert.equal(parseWon('48,000원'), 48000);
  assert.equal(parseWon(' 48 000 '), 48000);
  assert.equal(parseWon('0'), 0);
  assert.equal(parseWon('12.5'), null);
  assert.equal(parseWon('-500'), null);
  assert.equal(parseWon('1e5'), null);
  assert.equal(parseWon(''), null);
  assert.equal(parseWon('10000000000'), null);          // 100억은 한 건 최대 초과
  assert.equal(parseWon('99999999999999999999'), null); // 안전한 정수 범위 밖
});

test('금액 키패드', () => {
  let v = 0;
  for (const k of ['3', '2', '00', '0']) v = pressKey(v, k);
  assert.equal(v, 32000);
  assert.equal(pressKey(0, '0'), 0);
  assert.equal(pressKey(0, '00'), 0);                    // 앞자리 0 이 쌓이지 않음
  assert.equal(pressKey(32000, 'back'), 3200);
  assert.equal(pressKey(5, 'back'), 0);
  assert.equal(pressKey(MAX_AMOUNT, '1'), MAX_AMOUNT);   // 최대를 넘기지 않음
  assert.equal(pressKey(999_999_999, '00'), 999_999_999);
  assert.equal(pressKey(999_999_999, '9'), 9_999_999_999);
});

test('합계·비율·올림 나눗셈', () => {
  assert.equal(sumWon([48000, 12500, 28000]), 88500);
  assert.throws(() => sumWon([1000, 0.1]));
  assert.equal(percentFloor(24_000_000, 70_000_000), 34);   // 34.28 → 34
  assert.equal(percentFloor(69_999_999, 70_000_000), 99);   // 99.99 → 99 (100% 라고 미리 말하지 않음)
  assert.equal(percentFloor(70_000_000, 70_000_000), 100);
  assert.equal(percentFloor(1, 0), null);
  assert.equal(ceilDiv(46_000_000, 23), 2_000_000);
  assert.equal(ceilDiv(46_000_001, 23), 2_000_001);         // 1원이라도 남으면 올림
  assert.throws(() => ceilDiv(1, 0));
});

test('오늘 = 한국 날짜 (폰 시간대와 무관)', () => {
  assert.equal(today(new Date('2026-12-06T14:59:59Z')), '2026-12-06');  // 한국 23:59:59
  assert.equal(today(new Date('2026-12-06T15:00:00Z')), '2026-12-07');  // 한국 자정
  assert.equal(today(new Date('2028-02-28T15:30:00Z')), '2028-02-29');  // 윤년
});

test('D-DAY', () => {
  assert.deepEqual(dday('2028-11-11', '2026-12-07'), { n: 705, label: 'D-705' });
  assert.equal(dday('2028-11-11', '2028-11-10').label, 'D-1');
  assert.equal(dday('2028-11-11', '2028-11-11').label, 'D-DAY');
  assert.equal(dday('2028-11-11', '2028-11-12').label, 'D+1');
  assert.equal(dday('2030-01-01', '2026-12-07').label, 'D-1,121');
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);   // 2028 윤년
  assert.equal(daysBetween('2027-02-28', '2027-03-01'), 1);
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2);   // 서머타임 있는 나라 기준 날짜도 흔들리지 않음
});

test('만난 지 며칠 (만난 날 = 1일)', () => {
  assert.equal(daysTogether('2026-12-07', '2026-12-07'), 1);
  assert.equal(daysTogether('2024-02-18', '2026-12-07'), 1024);
  assert.equal(daysTogether('2027-01-01', '2026-12-07'), null);
});

test('날짜 표시·달 계산', () => {
  assert.equal(longDate('2028-11-11'), '2028년 11월 11일 (토)');
  assert.equal(shortDate('2026-12-06'), '12월 6일 (일)');   // 시안의 (토)는 틀렸었음
  assert.deepEqual(monthRange('2028-02'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(monthRange('2027-02'), ['2027-02-01', '2027-02-28']);
  assert.deepEqual(monthRange('2026-12'), ['2026-12-01', '2026-12-31']);
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.equal(addMonths('2026-12', 22), '2028-10');
  assert.equal(monthsBetween('2026-12', '2028-11'), 23);
  assert.equal(weekStart('2026-12-07'), '2026-12-07');        // 월요일
  assert.equal(weekStart('2026-12-13'), '2026-12-07');        // 일요일 → 그 주 월요일
  assert.equal(isDate('2027-02-29'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(isDate('2026-13-01'), false);
});

test('함께 모은 비율은 합이 항상 100%', async () => {
  const { splitPercent } = await import('../../web/src/lib/money.js');
  assert.deepEqual(splitPercent([5_850_000, 4_300_000]), [58, 42]);     // 57.6 / 42.4 → 내림하면 57+42=99
  assert.deepEqual(splitPercent([1, 1]), [50, 50]);
  assert.deepEqual(splitPercent([1, 2]), [33, 67]);
  assert.deepEqual(splitPercent([100, 0]), [100, 0]);
  assert.deepEqual(splitPercent([0, 0]), [0, 0]);
  for (const v of [[3, 7], [1, 999_999], [123_457, 876_543], [1, 1, 1]]) assert.equal(splitPercent(v).reduce((a, b) => a + b), 100);
});
import { formatBaek } from '../../web/src/lib/money.js';
test('결혼 자금 백만 원 단위', () => {
  assert.equal(formatBaek(24_000_000), '24백만 원');
  assert.equal(formatBaek(24_100_000), '24.1백만 원');
  assert.equal(formatBaek(24_150_000), '약 24.1백만 원');   // 5만 원은 줄이면서 버려짐 → "약"
  assert.equal(formatBaek(2_000_000), '2백만 원');
  assert.equal(formatBaek(70_000_000), '70백만 원');
  assert.equal(formatBaek(100_000_000), '1억 원');
  assert.equal(formatBaek(124_000_000), '1억 2,400만 원');
  assert.equal(formatBaek(124_005_000), '약 1억 2,400만 원');
  assert.equal(formatBaek(500_000), '50만 원');
  assert.equal(formatBaek(0), '0원');
});

import { recentlyEditedBy, dailyTotals, shortWon } from '../../web/src/lib/ledger.js';
test('"○○이 고침"은 고친 뒤 하루 동안만', () => {
  const t = { created_by: 'a', updated_by: 'b', updated_at: '2026-12-26T10:00:00Z' };
  assert.equal(recentlyEditedBy(t, Date.parse('2026-12-27T09:59:00Z')), 'b');
  assert.equal(recentlyEditedBy(t, Date.parse('2026-12-27T10:00:01Z')), null);
  assert.equal(recentlyEditedBy({ ...t, updated_by: 'a' }, Date.parse('2026-12-26T11:00:00Z')), null);
  assert.equal(recentlyEditedBy({ ...t, updated_by: null }), null);
});
test('가계부 달력: 날짜별 합계와 짧은 금액', () => {
  const days = [{ date: '2026-12-24', items: [{ kind: 'expense', amount: 11000 }, { kind: 'expense', amount: 59001 }, { kind: 'income', amount: 24000 }] }];
  assert.deepEqual(dailyTotals(days), { '2026-12-24': { expense: 70001, income: 24000 } });
  assert.equal(shortWon(8000), '8,000');
  assert.equal(shortWon(70001), '7만');
  assert.equal(shortWon(107400), '10.7만');
  assert.equal(shortWon(1234567), '123만');
});
