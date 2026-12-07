// 돈계산 검사관: 적금·예금 이자 (원 단위까지 손계산 값과 비교)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRate, formatRate, termMonths, addMonthsToDate, computeProduct, summarizeProducts } from '../../web/src/lib/deposits.js';

test('이율 읽기·표시 (정수 bp)', () => {
  assert.equal(parseRate('3.5'), 350);
  assert.equal(parseRate('3.50%'), 350);
  assert.equal(parseRate('4'), 400);
  assert.equal(parseRate('0.05'), 5);
  assert.equal(parseRate(' 12.34 % '), 1234);
  assert.throws(() => parseRate('0'), /0.01%/);
  assert.throws(() => parseRate('20.01'), /20%/);
  assert.throws(() => parseRate('3.555'), /숫자로/);
  assert.throws(() => parseRate('abc'), /숫자로/);
  assert.equal(formatRate(350), '3.5%');
  assert.equal(formatRate(400), '4%');
  assert.equal(formatRate(1234), '12.34%');
  assert.equal(formatRate(5), '0.05%');
});

test('개월 수 · n개월 뒤 날짜 (말일 보정)', () => {
  assert.equal(termMonths('2026-12-07', '2027-12-07'), 12);
  assert.equal(termMonths('2026-12-07', '2027-12-06'), 11);
  assert.equal(addMonthsToDate('2026-12-07', 12), '2027-12-07');
  assert.equal(addMonthsToDate('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonthsToDate('2028-01-31', 1), '2028-02-29');   // 윤년
});

test('예금: 1,000만 원 · 연 3.5% · 1년(365일) → 세전 350,000 · 세금 53,900 · 세후 296,100', () => {
  const c = computeProduct({ kind: 'deposit', amount: 10_000_000, rate_bp: 350, start_date: '2027-01-01', maturity_date: '2028-01-01', tax: 'normal' }, '2027-06-01');
  assert.equal(c.days, 365);
  assert.equal(c.gross, 350_000);
  assert.equal(c.tax, 53_900);
  assert.equal(c.net, 296_100);
  assert.equal(c.total, 10_296_100);
  assert.equal(c.paid, 10_000_000);
});

test('적금: 월 50만 원 · 연 3.5% · 12개월 → 세전 113,750 · 세금 17,517 · 세후 96,233', () => {
  // 500,000 × 0.035 / 12 × (12×13/2 = 78) = 113,750
  const p = { kind: 'installment', amount: 500_000, rate_bp: 350, start_date: '2026-12-07', maturity_date: '2027-12-07', tax: 'normal' };
  const c = computeProduct(p, '2027-03-10');
  assert.equal(c.months, 12);
  assert.equal(c.principal, 6_000_000);
  assert.equal(c.gross, 113_750);
  assert.equal(c.tax, 17_517);           // 113,750 × 15.4% = 17,517.5 → 원 미만 버림
  assert.equal(c.net, 96_233);
  assert.equal(c.total, 6_096_233);
  assert.equal(c.paid, 2_000_000);       // 12/7, 1/7, 2/7, 3/7 → 4번 납입
  assert.equal(c.daysLeft, 272);
  assert.equal(c.matured, false);
});

test('비과세 · 만기 지남 · 가입 전 · 아주 큰 금액도 정확히', () => {
  const free = computeProduct({ kind: 'installment', amount: 500_000, rate_bp: 350, start_date: '2026-12-07', maturity_date: '2027-12-07', tax: 'free' }, '2026-12-07');
  assert.equal(free.tax, 0);
  assert.equal(free.net, 113_750);
  assert.equal(free.paid, 500_000);
  const done = computeProduct({ kind: 'deposit', amount: 1_000_000, rate_bp: 300, start_date: '2025-01-01', maturity_date: '2026-01-01', tax: 'normal' }, '2026-12-07');
  assert.equal(done.matured, true);
  assert.equal(done.progress, 100);
  const before = computeProduct({ kind: 'deposit', amount: 1_000_000, rate_bp: 300, start_date: '2027-01-01', maturity_date: '2028-01-01', tax: 'normal' }, '2026-12-07');
  assert.equal(before.paid, 0);
  assert.equal(before.progress, 0);
  const huge = computeProduct({ kind: 'deposit', amount: 9_999_999_999, rate_bp: 2000, start_date: '2027-01-01', maturity_date: '2037-01-01', tax: 'normal' }, '2027-01-01');
  assert.equal(huge.gross, Number((9_999_999_999n * 2000n * 3653n) / 3_650_000n));   // 소수 오차 없이 BigInt 와 같음
});

test('여러 상품 요약: 세후 합계, 가장 가까운 만기, 지운 것 제외', () => {
  const ps = [
    { id: 'a', kind: 'installment', amount: 500_000, rate_bp: 350, start_date: '2026-12-07', maturity_date: '2027-12-07', tax: 'normal' },
    { id: 'b', kind: 'deposit', amount: 10_000_000, rate_bp: 350, start_date: '2027-01-01', maturity_date: '2028-01-01', tax: 'normal' },
    { id: 'c', kind: 'deposit', amount: 1, rate_bp: 100, start_date: '2026-01-01', maturity_date: '2027-01-01', tax: 'normal', deleted_at: '2026-02-01T00:00:00Z' },
  ];
  const s = summarizeProducts(ps, '2026-12-07');
  assert.equal(s.total, 6_096_233 + 10_296_100);
  assert.equal(s.net, 96_233 + 296_100);
  assert.equal(s.next.p.id, 'a');
  assert.equal(s.rows.length, 2);
});
