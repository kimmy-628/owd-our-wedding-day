import test from 'node:test';
import assert from 'node:assert/strict';
import { computeInvestment, summarizeInvestments, checkInvestment } from '../../web/src/lib/invest.js';
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

test('수익률: 소수 첫째 자리, 손실도', () => {
  assert.deepEqual(computeInvestment({ invested: 1_000_000, value: 1_123_456 }), { profit: 123_456, tenths: 123, rate: '+12.3%' });
  assert.equal(computeInvestment({ invested: 3_000_000, value: 2_700_000 }).rate, '-10.0%');
  assert.equal(computeInvestment({ invested: 1_000_000, value: 999_999 }).rate, '-0.0%');
  assert.equal(computeInvestment({ invested: 500, value: 500 }).rate, '0.0%');
});
test('합계', () => {
  const s = summarizeInvestments([{ invested: 1_000_000, value: 1_200_000 }, { invested: 1_000_000, value: 900_000 }, { invested: 9, value: 9, deleted_at: 'x' }]);
  assert.equal(s.invested, 2_000_000); assert.equal(s.value, 2_100_000); assert.equal(s.profit, 100_000); assert.equal(s.rate, '+5.0%');
  assert.equal(s.rows[0].x.value, 1_200_000);
});
test('입력 확인', () => {
  const ok = { kind: 'coin', name: ' 비트코인 ', owner: 'a', invested: 100, value: 0, valued_on: '2026-12-07' };
  assert.equal(checkInvestment(ok, ['a'], isDate).name, '비트코인');
  assert.throws(() => checkInvestment({ ...ok, kind: 'gold' }, ['a'], isDate), /골라/);
  assert.throws(() => checkInvestment({ ...ok, invested: 0 }, ['a'], isDate), /넣은 돈/);
  assert.throws(() => checkInvestment({ ...ok, owner: 'z' }, ['a'], isDate), /누구/);
});
