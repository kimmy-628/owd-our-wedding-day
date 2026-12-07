// 테스터 + 에러헌터: 체험 저장소 규칙이 DB 와 같은지, Supabase 저장소가 실패를 정확히 구분하는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalStore } from '../../web/src/data/local-store.js';
import { SupabaseStore } from '../../web/src/data/supabase-store.js';
import { ConflictError, AuthError, NetworkError, ValidationError } from '../../web/src/data/errors.js';

class Mem {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
let n = 0;
const uuid = () => `id-${++n}`;
const NOW = () => new Date('2026-12-07T03:00:00Z');

async function twoPhones() {
  const shared = new Mem();
  const jimin = new LocalStore({ storage: shared, tabStorage: new Mem(), now: NOW, uuid, win: null });
  await jimin.startDemo({ sample: false });
  const doyunTab = new Mem();
  doyunTab.setItem('wedding-demo-user', 'demo-doyun');
  const doyun = new LocalStore({ storage: shared, tabStorage: doyunTab, now: NOW, uuid, win: null });
  return { jimin, doyun };
}

test('둘이 각자 기록하면 서로 보임, 작성자는 각자', async () => {
  const { jimin, doyun } = await twoPhones();
  const sp = await jimin.loadSpace();
  const food = sp.categories.find((c) => c.name === '식비').id;
  await jimin.addTransaction({ kind: 'expense', amount: 48000, category_id: food, spent_on: '2026-12-06', paid_by: 'together', memo: ' 성수 파스타 ' });
  await doyun.addTransaction({ kind: 'expense', amount: 12500, category_id: food, spent_on: '2026-12-06', paid_by: 'demo-doyun' });
  const seenByJimin = await jimin.listTransactions('2026-12-01', '2026-12-31');
  assert.equal(seenByJimin.length, 2);
  assert.deepEqual(seenByJimin.map((x) => x.created_by).sort(), ['demo-doyun', 'demo-jimin']);
  assert.equal(seenByJimin.find((x) => x.amount === 48000).memo, '성수 파스타');
});

test('체험 저장소도 DB 와 같은 규칙으로 거절', async () => {
  const { jimin } = await twoPhones();
  const sp = await jimin.loadSpace();
  const food = sp.categories.find((c) => c.name === '식비').id;
  const salary = sp.categories.find((c) => c.name === '월급').id;
  const base = { kind: 'expense', amount: 1000, category_id: food, spent_on: '2026-12-06', paid_by: 'together' };
  await assert.rejects(jimin.addTransaction({ ...base, amount: 0 }), ValidationError);
  await assert.rejects(jimin.addTransaction({ ...base, amount: 10_000_000_000 }), ValidationError);
  await assert.rejects(jimin.addTransaction({ ...base, amount: 12.5 }), ValidationError);
  await assert.rejects(jimin.addTransaction({ ...base, category_id: salary }), /종류가 맞지 않아요/);
  await assert.rejects(jimin.addTransaction({ ...base, paid_by: 'stranger' }), /멤버가 아니에요/);
  await assert.rejects(jimin.addTransaction({ ...base, spent_on: '2027-02-29' }), /날짜/);
  await assert.rejects(jimin.addTransaction({ ...base, memo: '가'.repeat(61) }), /60자/);
  await jimin.addTransaction({ ...base, amount: 9_999_999_999 });
});

test('동시 수정: 늦게 고친 쪽은 ConflictError + 최신 값, 덮어쓰지 않음', async () => {
  const { jimin, doyun } = await twoPhones();
  const food = (await jimin.loadSpace()).categories.find((c) => c.name === '식비').id;
  const row = await jimin.addTransaction({ kind: 'expense', amount: 48000, category_id: food, spent_on: '2026-12-06', paid_by: 'together' });
  const v1 = row.version;
  const byDoyun = await doyun.updateTransaction(row.id, v1, { amount: 50000 });
  assert.equal(byDoyun.version, 2);
  assert.equal(byDoyun.updated_by, 'demo-doyun');
  const err = await jimin.updateTransaction(row.id, v1, { amount: 47000 }).catch((e) => e);
  assert.ok(err instanceof ConflictError);
  assert.equal(err.latest.amount, 50000);
  assert.equal((await jimin.getTransaction(row.id)).amount, 50000);
  await assert.rejects(jimin.updateTransaction(row.id, 2, { created_by: 'x' }), /바꿀 수 없는 항목/);
});

test('지우기는 표시만, 되돌리기 가능, 목록에서는 빠짐', async () => {
  const { jimin } = await twoPhones();
  const food = (await jimin.loadSpace()).categories.find((c) => c.name === '식비').id;
  const row = await jimin.addTransaction({ kind: 'expense', amount: 1000, category_id: food, spent_on: '2026-12-06', paid_by: 'together' });
  const del = await jimin.deleteTransaction(row.id, 1);
  assert.equal((await jimin.listTransactions('2026-12-01', '2026-12-31')).length, 0);
  const back = await jimin.restoreTransaction(row.id, del.version);
  assert.equal(back.deleted_at, null);
  assert.equal((await jimin.listTransactions('2026-12-01', '2026-12-31')).length, 1);
});

test('저축 목표: 처음 만들 때·고칠 때 version 확인', async () => {
  const { jimin, doyun } = await twoPhones();
  const g = await jimin.saveGoal({ target_amount: 70_000_000, start_amount: 24_000_000, target_date: null }, null);
  assert.equal(g.version, 1);
  await assert.rejects(doyun.saveGoal({ target_amount: 1, start_amount: 0 }, null), ConflictError);  // 재민도 "없음" 상태에서 새로 만들려 함
  await doyun.saveGoal({ target_amount: 80_000_000, start_amount: 24_000_000 }, 1);
  await assert.rejects(jimin.saveGoal({ target_amount: 75_000_000, start_amount: 0 }, 1), ConflictError);
  await assert.rejects(jimin.saveGoal({ target_amount: 0, start_amount: 0 }, 2), ValidationError);
});

test('예시 데이터: 오늘이 1일이어도 이번 달 밖으로 안 나감', async () => {
  const store = new LocalStore({ storage: new Mem(), tabStorage: new Mem(), now: () => new Date('2027-03-01T00:30:00Z'), uuid, win: null });
  await store.startDemo();
  const sp = await store.loadSpace();
  assert.equal(sp.couple.wedding_date, '2029-02-11');
  const march = (await store.listTransactions('2027-03-01', '2027-03-31')).filter((x) => !x.memo.includes('참가비'));   // 대회 참가비는 대회 날짜로
  assert.equal(march.length, 8);
  for (const tx of march) assert.equal(tx.spent_on, '2027-03-01');
});

// ── Supabase 저장소 (가짜 서버) ──
function fakeServer(routes) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, ...opts, body: opts.body ? JSON.parse(opts.body) : undefined });
    for (const [match, handler] of routes) {
      if (url.includes(match)) {
        const r = await handler(url, opts, calls);
        if (r === 'NETWORK') throw new TypeError('Failed to fetch');
        return { status: r.status ?? 200, ok: (r.status ?? 200) < 400, text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)) };
      }
    }
    throw new Error('예상 못한 요청 ' + url);
  };
  return { fetchImpl, calls };
}
const session = (exp = Date.now() + 3600_000) => JSON.stringify({ access_token: 'old', refresh_token: 'r1', expires_at: exp, user: { id: 'u1', email: 'a@b' } });

test('Supabase: version 이 안 맞아 0건이면 ConflictError(최신값)', async () => {
  const { fetchImpl, calls } = fakeServer([
    ['version=eq.1', () => ({ body: [] })],
    ['transactions?id=eq.t1&select=*', () => ({ body: [{ id: 't1', amount: 50000, version: 2 }] })],
  ]);
  const storage = new Mem(); storage.setItem('wedding-session-v1', session());
  const s = new SupabaseStore({ url: 'https://x.supabase.co/', anonKey: 'anon', fetchImpl, storage, doc: null });
  const err = await s.updateTransaction('t1', 1, { amount: 47000 }).catch((e) => e);
  assert.ok(err instanceof ConflictError);
  assert.equal(err.latest.amount, 50000);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].headers.Authorization, 'Bearer old');
  assert.equal(calls[0].headers.apikey, 'anon');
  assert.ok(calls[0].url.startsWith('https://x.supabase.co/rest/v1/'));   // 끝의 / 가 두 번 붙지 않음
});

test('Supabase: 401 이면 한 번만 새 토큰 받아 다시 시도', async () => {
  let n401 = 0;
  const { fetchImpl, calls } = fakeServer([
    ['grant_type=refresh_token', () => ({ body: { access_token: 'new', refresh_token: 'r2', expires_in: 3600, user: { id: 'u1', email: 'a@b' } } })],
    ['savings_entries', (url, opts) => (opts.headers.Authorization === 'Bearer old' ? (n401++, { status: 401, body: { message: 'JWT expired' } }) : { body: [] })],
  ]);
  const storage = new Mem(); storage.setItem('wedding-session-v1', session());
  const s = new SupabaseStore({ url: 'https://x', anonKey: 'anon', fetchImpl, storage, doc: null });
  assert.deepEqual(await s.listSavings(), []);
  assert.equal(n401, 1);
  assert.equal(JSON.parse(storage.getItem('wedding-session-v1')).access_token, 'new');
  assert.equal(calls.filter((c) => c.url.includes('refresh_token')).length, 1);
});

test('Supabase: 새 토큰도 거절되면 AuthError 로 로그인 화면에', async () => {
  const { fetchImpl } = fakeServer([
    ['grant_type=refresh_token', () => ({ status: 400, body: { error: 'invalid_grant' } })],
    ['savings_entries', () => ({ status: 401, body: { message: 'JWT expired' } })],
  ]);
  const storage = new Mem(); storage.setItem('wedding-session-v1', session());
  const s = new SupabaseStore({ url: 'https://x', anonKey: 'anon', fetchImpl, storage, doc: null });
  await assert.rejects(s.listSavings(), AuthError);
  assert.equal(storage.getItem('wedding-session-v1'), null);
});

test('Supabase: 인터넷이 끊기면 NetworkError, DB 거절 이유는 그대로', async () => {
  const net = fakeServer([['transactions', () => 'NETWORK']]);
  const storage = new Mem(); storage.setItem('wedding-session-v1', session());
  const s1 = new SupabaseStore({ url: 'https://x', anonKey: 'anon', fetchImpl: net.fetchImpl, storage, doc: null });
  s1.coupleId = 'c1';
  await assert.rejects(s1.addTransaction({ kind: 'expense', amount: 1, category_id: 'k', spent_on: '2026-12-07', paid_by: 'together' }), NetworkError);

  const bad = fakeServer([['transactions', () => ({ status: 400, body: { message: '누가 냈는지가 이 공간의 멤버가 아니에요' } })]]);
  const s2 = new SupabaseStore({ url: 'https://x', anonKey: 'anon', fetchImpl: bad.fetchImpl, storage, doc: null });
  s2.coupleId = 'c1';
  await assert.rejects(s2.addTransaction({ kind: 'expense', amount: 1, category_id: 'k', spent_on: '2026-12-07', paid_by: 'x' }), /멤버가 아니에요/);
});

test('Supabase: 만료 1분 전이면 요청 전에 미리 새 토큰', async () => {
  const { fetchImpl, calls } = fakeServer([
    ['grant_type=refresh_token', () => ({ body: { access_token: 'new', refresh_token: 'r2', expires_in: 3600, user: { id: 'u1', email: 'a@b' } } })],
    ['savings_entries', () => ({ body: [] })],
  ]);
  const storage = new Mem(); storage.setItem('wedding-session-v1', session(Date.now() + 30_000));
  const s = new SupabaseStore({ url: 'https://x', anonKey: 'anon', fetchImpl, storage, doc: null });
  await s.listSavings();
  assert.equal(calls[0].url.includes('refresh_token'), true);
  assert.equal(calls[1].headers.Authorization, 'Bearer new');
});
