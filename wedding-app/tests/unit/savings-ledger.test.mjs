// 돈계산 검사관: 저축 달성률·매달 필요 금액·예상 도착, 가계부 합계
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSavings } from '../../web/src/lib/savings.js';
import { summarizeMonth, weeklyCounts } from '../../web/src/lib/ledger.js';

const e = (amount, saved_on, saved_by = 'A', deleted_at = null) => ({ amount, saved_on, saved_by, deleted_at });

test('기획서 예시 그대로: 목표 7,000만, 현재 2,400만, 2026-12 → 2028-11', () => {
  const r = computeSavings({
    goal: { target_amount: 70_000_000, target_date: '2028-11-11', start_amount: 24_000_000 },
    entries: [], today: '2026-12-07',
  });
  assert.equal(r.saved, 24_000_000);
  assert.equal(r.percent, 34);
  assert.equal(r.monthsLeft, 23);
  assert.equal(r.perMonth, 2_000_000);
  assert.equal(r.projectedMonth, null);      // 저축 기록이 없으면 예상하지 않음
});

test('최근 3개월 평균 215만 → 2028년 10월 도착, 1달 빠름', () => {
  const r = computeSavings({
    goal: { target_amount: 70_000_000, target_date: '2028-11-11', start_amount: 24_000_000 - 6_450_000 },
    entries: [e(2_300_000, '2026-09-25'), e(2_100_000, '2026-10-25', 'B'), e(2_050_000, '2026-11-25')],
    today: '2026-12-07',
  });
  assert.equal(r.saved, 24_000_000);
  assert.equal(r.recentAvg, 2_150_000);
  assert.equal(r.projectedMonth, '2028-10');
  assert.equal(r.monthsEarly, 1);
  assert.deepEqual(r.contributions, { A: 4_350_000, B: 2_100_000 });
});

test('이번 달 저축은 평균에서 빼고, 첫 기록 이전 달은 0으로 치지 않음', () => {
  const r = computeSavings({
    goal: { target_amount: 10_000_000, start_amount: 0, target_date: null },
    entries: [e(1_000_000, '2026-11-02'), e(9_000_000 - 1, '2026-12-01')],
    today: '2026-12-07',
  });
  assert.equal(r.recentMonths, 1);
  assert.equal(r.recentAvg, 1_000_000);       // (0 + 0 + 100만)/3 이 아니라 100만
  assert.equal(r.remaining, 1);
  assert.equal(r.projectedMonth, '2027-01');  // 1원 남아도 한 달 더
  assert.equal(r.monthsLeft, null);           // 목표 날짜·결혼일 없으면 매달 금액 계산 안 함
  assert.equal(r.perMonth, null);
});

test('목표를 넘으면 남은 금액 0, 달성', () => {
  const r = computeSavings({ goal: { target_amount: 1000, start_amount: 1500, target_date: '2027-01-01' }, entries: [], today: '2026-12-07' });
  assert.equal(r.remaining, 0);
  assert.equal(r.done, true);
  assert.equal(r.perMonth, 0);
  assert.equal(r.percent, 150);
});

test('목표 달이 이번 달이거나 지났으면 남은 금액을 한 번에', () => {
  const r = computeSavings({ goal: { target_amount: 1_000_000, start_amount: 0, target_date: '2026-12-31' }, entries: [], today: '2026-12-07' });
  assert.equal(r.monthsLeft, 0);
  assert.equal(r.perMonth, 1_000_000);
  const past = computeSavings({ goal: { target_amount: 1_000_000, start_amount: 0, target_date: '2026-01-01' }, entries: [], today: '2026-12-07' });
  assert.equal(past.monthsLeft, 0);
});

test('목표 날짜가 비면 결혼 날짜로 계산', () => {
  const r = computeSavings({ goal: { target_amount: 46_000_000, start_amount: 0, target_date: null }, entries: [], today: '2026-12-07', fallbackDate: '2028-11-11' });
  assert.equal(r.monthsLeft, 23);
  assert.equal(r.perMonth, 2_000_000);
});

test('지운 저축 기록은 합계·평균·기여에서 빠짐', () => {
  const r = computeSavings({
    goal: { target_amount: 10_000_000, start_amount: 0 },
    entries: [e(500_000, '2026-11-01'), e(700_000, '2026-11-02', 'B', '2026-11-03T00:00:00Z')],
    today: '2026-12-07',
  });
  assert.equal(r.saved, 500_000);
  assert.deepEqual(r.contributions, { A: 500_000 });
});

test('달마다 모은 돈 6칸, 마지막이 이번 달', () => {
  const r = computeSavings({ goal: null, entries: [e(1, '2026-07-01'), e(2, '2026-12-01')], today: '2026-12-07' });
  assert.deepEqual(r.monthly.map((m) => m.month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual(r.monthly.map((m) => m.amount), [1, 0, 0, 0, 0, 2]);
  assert.equal(r.monthly[5].current, true);
});

const t = (id, kind, amount, spent_on, paid_by, category_id = 'food', extra = {}) =>
  ({ id, kind, amount, spent_on, paid_by, category_id, created_at: `${spent_on}T03:00:00Z`, created_by: 'A', deleted_at: null, ...extra });

test('가계부 합계: 지출·수입·누가 냈나·날짜별', () => {
  const rows = [
    t(1, 'expense', 48000, '2026-12-06', 'together'),
    t(2, 'expense', 12500, '2026-12-06', 'B', 'cafe'),
    t(3, 'expense', 28000, '2026-12-06', 'A', 'date'),
    t(4, 'income', 3_000_000, '2026-12-05', 'A', 'salary'),
    t(5, 'expense', 99_999, '2026-12-05', 'A', 'food', { deleted_at: '2026-12-06T00:00:00Z' }),
  ];
  const s = summarizeMonth(rows);
  assert.equal(s.expense, 88_500);
  assert.equal(s.income, 3_000_000);
  assert.deepEqual(s.byPayer, { together: 48000, B: 12500, A: 28000 });
  assert.equal(Object.values(s.byPayer).reduce((a, b) => a + b, 0), s.expense);   // 막대 합 = 총 지출
  assert.deepEqual(s.days.map((d) => [d.date, d.net]), [['2026-12-06', -88_500], ['2026-12-05', 3_000_000]]);
  assert.equal(s.byCategory[0].category_id, 'food');
  assert.equal(s.count, 4);
  const onlyCafe = summarizeMonth(rows, 'cafe');
  assert.equal(onlyCafe.days.length, 1);
  assert.equal(onlyCafe.expense, 88_500);      // 위 요약 숫자는 거르기와 상관없이 그대로
});

test('이번 주 기록 횟수 (월~일, 기록한 날 기준)', () => {
  const rows = [
    t(1, 'expense', 1, '2026-12-01', 'A', 'food', { created_at: '2026-12-07T01:00:00Z', created_by: 'A' }),  // 지난주 지출을 이번 주에 기록
    t(2, 'expense', 1, '2026-12-07', 'B', 'food', { created_at: '2026-12-07T02:00:00Z', created_by: 'B' }),
    t(3, 'expense', 1, '2026-12-06', 'B', 'food', { created_at: '2026-12-06T14:59:00Z', created_by: 'B' }),  // 한국 12/6 23:59 = 지난주
    t(4, 'expense', 1, '2026-12-07', 'B', 'food', { created_at: '2026-12-06T15:00:00Z', created_by: 'B' }),  // 한국 12/7 00:00 = 이번 주
  ];
  assert.deepEqual(weeklyCounts(rows, '2026-12-09'), { A: 1, B: 2 });
});
