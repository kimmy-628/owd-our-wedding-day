import test from 'node:test';
import assert from 'node:assert/strict';
import { groupByMonth, thumbPath } from '../../web/src/lib/photos.js';

test('앨범: 달별로 묶기 · 최근 먼저', () => {
  const g = groupByMonth([
    { id: 1, taken_on: '2026-11-03', created_at: '2026-12-01T00:00:00Z' },
    { id: 2, taken_on: '2026-12-09', created_at: '2026-12-09T00:00:00Z' },
    { id: 3, taken_on: '2026-12-01', created_at: '2026-12-02T00:00:00Z' },
    { id: 4, taken_on: null, created_at: '2026-10-05T00:00:00Z' },
  ]);
  assert.deepEqual(g.map((x) => [x.label, x.items.map((i) => i.id)]), [['2026년 12월', [2, 3]], ['2026년 11월', [1]], ['2026년 10월', [4]]]);
  assert.equal(thumbPath('c/abc.jpg'), 'c/abc_t.jpg');
});
