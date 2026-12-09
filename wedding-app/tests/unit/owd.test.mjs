// 2차: 점수·승패·올해 기록(돈계산 검사관), 게시판 새 글 점(테스터), 체험 저장소의 대회↔가계부 연동(에러헌터)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScore, formatScore, matchWon, entryRecord, yearStats, splitByToday, checkMatch } from '../../web/src/lib/badminton.js';
import { boardList, unreadCount } from '../../web/src/lib/board.js';
import { LocalStore } from '../../web/src/data/local-store.js';
import { ConflictError, ValidationError } from '../../web/src/data/errors.js';

test('점수 읽기', () => {
  assert.deepEqual(parseScore('25:21'), { us: [25], them: [21] });
  assert.deepEqual(parseScore(' 25 - 21 '), { us: [25], them: [21] });
  assert.deepEqual(parseScore('21:19 18:21 21:15'), { us: [21, 18, 21], them: [19, 21, 15] });
  assert.deepEqual(parseScore('21:19, 18:21, 21:15'), { us: [21, 18, 21], them: [19, 21, 15] });
  assert.throws(() => parseScore(''), /점수를 적어/);
  assert.throws(() => parseScore('25'), /읽지 못했어요/);
  assert.throws(() => parseScore('21:21'), /비긴 세트/);
  assert.throws(() => parseScore('21:19 19:21'), /같아요/);
  assert.throws(() => parseScore('21:1 21:2 21:3 21:4'), /3개까지/);
  assert.throws(() => parseScore('100:98'), /읽지 못했어요/);
  assert.equal(formatScore({ us: [21, 18, 21], them: [19, 21, 15] }), '21:19 18:21 21:15');
});

test('경기 검사: 상대 클럽명은 꼭', () => {
  assert.throws(() => checkMatch({ club: ' ', us: [25], them: [20] }), /상대 클럽명/);
  assert.throws(() => checkMatch({ club: '가'.repeat(21), us: [25], them: [20] }), /상대 클럽명/);
  assert.throws(() => checkMatch({ club: 'A', us: [21.5], them: [18] }), /0~99/);
  checkMatch({ club: '스매시클럽', us: [25], them: [20] });
});

test('승패: 세트를 더 많이 이긴 쪽', () => {
  assert.equal(matchWon({ us: [25], them: [21] }), true);
  assert.equal(matchWon({ us: [21, 21, 18], them: [23, 19, 21] }), false);   // 1:2 세트 → 패
  assert.equal(matchWon({ us: [19, 21, 21], them: [21, 15, 17] }), true);
  assert.deepEqual(entryRecord({ matches: [{ us: [25], them: [21] }, { us: [22], them: [25] }, { us: [25], them: [19] }] }), { won: 2, lost: 1 });
  assert.deepEqual(entryRecord({ matches: [] }), { won: 0, lost: 0 });
});

const T = (id, start_date, entries, end_date = null) => ({ id, start_date, end_date, entries, deleted_at: null });
const E = (event, result, fee, matches = [], extra = {}) => ({ event, result, fee, matches, deleted_at: null, ...extra });

test('올해 기록: 대회 수·메달·입상·참가비·전적', () => {
  const ts = [
    T('a', '2026-12-05', [E('XD', 'third', 40000, [{ us: [25], them: [21] }, { us: [21, 21, 18], them: [23, 19, 21] }]), E('WD', 'top8', 30000, [{ us: [25], them: [22] }, { us: [19], them: [25] }])]),
    T('b', '2026-11-28', [E('XD', 'runner_up', 40000), E('MD', 'group_out', 40000)]),
    T('c', '2026-09-27', [E('XD', 'win', 40000)]),
    T('d', '2025-12-31', [E('XD', 'win', 40000)], '2026-01-01'),       // 해를 넘긴 대회는 시작한 해로
    { ...T('e', '2026-06-01', [E('XD', 'win', 99999)]), deleted_at: '2026-06-02T00:00:00Z' },   // 지운 대회는 빼고
  ];
  const s = yearStats(ts, 2026);
  assert.equal(s.tournaments, 3);
  assert.equal(s.entries, 5);
  assert.deepEqual(s.medals, { g: 1, s: 1, b: 1 });
  assert.equal(s.podium, 3);
  assert.equal(s.fee, 190000);
  assert.equal(s.won, 2);
  assert.equal(s.lost, 2);
  assert.equal(s.winRate, 50);
  assert.equal(s.byEvent.XD.entries, 3);
  assert.equal(s.byEvent.XD.podium, 3);
  assert.equal(yearStats(ts, 2025).tournaments, 1);
  assert.equal(yearStats([], 2026).winRate, null);
});

test('다가오는 대회 / 지난 대회 (끝나는 날 기준, 오늘은 다가오는 쪽)', () => {
  const { upcoming, past } = splitByToday([T('x', '2026-12-12', []), T('y', '2026-12-06', [], '2026-12-07'), T('z', '2026-12-05', []), T('w', '2026-12-19', [])], '2026-12-07');
  assert.deepEqual(upcoming.map((t) => t.id), ['y', 'x', 'w']);
  assert.deepEqual(past.map((t) => t.id), ['z']);
});

test('게시판: 공지 먼저, 짝꿍의 새 글·댓글에만 빨간 점', () => {
  const posts = [
    { id: 'p1', author: 'A', notice: true, created_at: '2026-11-20T00:00:00Z' },
    { id: 'p2', author: 'B', notice: false, created_at: '2026-12-07T00:00:00Z' },
    { id: 'p3', author: 'A', notice: false, created_at: '2026-12-01T00:00:00Z' },
    { id: 'p4', author: 'A', notice: false, created_at: '2026-11-30T00:00:00Z' },
  ];
  const comments = [
    { post_id: 'p3', author: 'B', created_at: '2026-12-06T00:00:00Z' },
    { post_id: 'p4', author: 'A', created_at: '2026-12-08T00:00:00Z' },   // 내 댓글은 새 글이 아님
    { post_id: 'p1', author: 'B', created_at: '2026-11-21T00:00:00Z', deleted_at: '2026-11-22T00:00:00Z' },
  ];
  const items = boardList(posts, comments, { p3: '2026-12-05T00:00:00Z' }, 'A');
  assert.deepEqual(items.map((i) => i.post.id), ['p1', 'p4', 'p2', 'p3']);
  assert.deepEqual(Object.fromEntries(items.map((i) => [i.post.id, i.unread])), { p1: false, p2: true, p3: true, p4: false });
  assert.equal(items.find((i) => i.post.id === 'p1').commentCount, 0);   // 지운 댓글은 세지 않음
  assert.equal(unreadCount(items), 2);
  assert.equal(unreadCount(boardList(posts, comments, { p2: '2026-12-07T01:00:00Z', p3: '2026-12-06T01:00:00Z' }, 'A')), 0);
});

// ── 체험 저장소 (DB 와 같은 규칙인지) ──
class Mem { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
let n = 0;
const uuid = () => `id-${++n}`;
async function couple() {
  const shared = new Mem();
  const A = new LocalStore({ storage: shared, tabStorage: new Mem(), now: () => new Date('2026-12-07T03:00:00Z'), uuid, win: null });
  await A.startDemo({ sample: false });
  const tb = new Mem(); tb.setItem('wedding-demo-user', 'demo-doyun');
  const B = new LocalStore({ storage: shared, tabStorage: tb, now: () => new Date('2026-12-07T04:00:00Z'), uuid, win: null });
  return { A, B };
}
const linkedSum = async (s) => {
  const sp = await s.loadSpace();
  const cat = sp.categories.find((c) => c.name === '배드민턴').id;
  return (await s.listTransactions('2000-01-01', '2100-01-01')).filter((t) => t.category_id === cat).reduce((a, t) => a + t.amount, 0);
};

test('체험: 대회 저장 → 연동 켠 참가비만 가계부에, 고치면 따라 바뀜, 빼면 지워짐', async () => {
  const { A, B } = await couple();
  const r = await A.saveTournament({ name: '구청장배', start_date: '2026-12-05', entries: [
    { who: 'both', event: 'XD', fee: 40000, result: 'third', matches: [{ round: '예선', club: '스매시', us: [25], them: [21] }] },
    { who: 'demo-jimin', event: 'WD', fee: 30000, link_ledger: false, partner_name: '서연' },
  ] });
  assert.equal(await linkedSum(A), 40000);
  const [t] = await B.listTournaments();
  assert.equal(t.entries.length, 2);
  const xd = t.entries.find((e) => e.event === 'XD');
  const tx = (await A.listTransactions('2026-12-01', '2026-12-31'))[0];
  assert.equal(tx.memo, '구청장배 · 혼복 참가비');
  assert.equal(tx.paid_by, 'together');
  // 재민이 참가비를 고치고 여복 연동을 켬
  const r2 = await B.saveTournament({ id: t.id, version: r.version, name: '구청장배', start_date: '2026-12-05', entries: [
    { ...xd, fee: 45000 }, { ...t.entries.find((e) => e.event === 'WD'), link_ledger: true },
  ] });
  assert.equal(await linkedSum(A), 75000);
  assert.equal((await A.listTransactions('2026-12-01', '2026-12-31')).length, 2);   // 중복 없이 2건
  // 민이 옛 version 으로 저장 → 충돌, 아무것도 안 바뀜
  await assert.rejects(A.saveTournament({ id: t.id, version: r.version, name: '덮어쓰기', start_date: '2026-12-05', entries: [{ who: 'both', event: 'XD' }] }), ConflictError);
  assert.equal((await A.listTournaments())[0].name, '구청장배');
  // 여복을 빼고 저장 → 여복 지출도 지워짐
  await A.saveTournament({ id: t.id, version: r2.version, name: '구청장배', start_date: '2026-12-05', entries: [{ ...xd, fee: 45000 }] });
  assert.equal(await linkedSum(A), 45000);
});

test('체험: 잘못된 대회 기록은 하나도 저장하지 않음', async () => {
  const { A } = await couple();
  const base = { name: '대회', start_date: '2026-12-05' };
  await assert.rejects(A.saveTournament({ ...base, entries: [] }), /하나 이상/);
  await assert.rejects(A.saveTournament({ ...base, name: ' ', entries: [{ who: 'both', event: 'XD' }] }), /대회명/);
  await assert.rejects(A.saveTournament({ ...base, entries: [{ who: 'both', event: 'XD', fee: 1000 }, { who: 'both', event: 'XD', matches: [{ club: '', us: [25], them: [1] }] }] }), /상대 클럽명/);
  await assert.rejects(A.saveTournament({ ...base, entries: [{ who: 'stranger', event: 'XD' }] }), /멤버가 아니에요/);
  await assert.rejects(A.saveTournament({ ...base, end_date: '2026-12-04', entries: [{ who: 'both', event: 'XD' }] }), /끝나는 날/);
  await assert.rejects(A.saveTournament({ ...base, entries: [{ who: 'both', event: 'XD', fee: -1 }] }), /참가비/);
  assert.equal((await A.listTournaments()).length, 0);
  assert.equal(await linkedSum(A), 0);     // 첫 종목의 1,000원도 남지 않음
});

test('체험: 가계부에서 직접 지운 참가비는 되살리지 않고, 대회 지우기·되돌리기는 같이', async () => {
  const { A } = await couple();
  const r = await A.saveTournament({ name: '리그', start_date: '2026-12-12', entries: [{ who: 'both', event: 'XD', fee: 40000 }] });
  const [tx] = await A.listTransactions('2026-12-01', '2026-12-31');
  const d1 = await A.deleteTransaction(tx.id, tx.version);
  const [t] = await A.listTournaments();
  const r2 = await A.saveTournament({ id: t.id, version: r.version, name: '리그', start_date: '2026-12-12', entries: t.entries });
  assert.equal(await linkedSum(A), 0);
  await A.restoreTransaction(d1.id, d1.version);
  assert.equal(await linkedSum(A), 40000);
  const del = await A.deleteTournament(t.id, r2.version);
  assert.equal(await linkedSum(A), 0);
  assert.equal((await A.listTournaments()).length, 0);
  await A.restoreTournament(t.id, del.version);
  assert.equal(await linkedSum(A), 40000);
  assert.equal((await A.listTournaments()).length, 1);
});

test('체험: 게시판 — 내 글만 고치기, 공지·정했어요는 둘 다, 지운 글엔 댓글 불가', async () => {
  const { A, B } = await couple();
  const p = await A.addPost({ topic: 'decide', title: '신혼여행', body: '어디로?', notice: true });
  assert.equal(p.author, 'demo-jimin');
  await assert.rejects(B.updatePost(p.id, p.version, { body: '몰래' }), /내가 쓴 글만/);
  const f = await B.setPostFlags(p.id, p.version, { notice: false, decided: true, decision: ' 발리 ' });
  assert.equal(f.notice, false);
  assert.equal(f.decision, '발리');
  await assert.rejects(A.setPostFlags(p.id, p.version, { notice: true }), ConflictError);
  const c = await B.addComment({ post_id: p.id, body: '좋아!' });
  assert.equal(c.author, 'demo-doyun');
  await assert.rejects(A.deleteComment(c.id, c.version), /내가 쓴 댓글만/);
  await assert.rejects(A.addPost({ topic: 'free', body: '   ' }), ValidationError);
  const gone = await A.deletePost(p.id, f.version);
  await assert.rejects(B.addComment({ post_id: p.id, body: '늦은 댓글' }), /댓글을 달 수 없어요/);
  await A.restorePost(p.id, gone.version);
  await B.markPostSeen(p.id);
  assert.ok((await B.listSeen())[p.id]);
  assert.equal((await A.listSeen())[p.id], undefined);
});

test('체험: 1차 때 만든 체험 데이터도 2차 모양으로 올라감 (배드민턴 분류 추가, 한 번만)', async () => {
  const s = new Mem();
  const old = { couple: { id: 'c', version: 1 }, members: [{ user_id: 'demo-jimin', nickname: '민' }, { user_id: 'demo-doyun', nickname: '재민' }],
    categories: [{ id: 'k1', kind: 'expense', name: '식비', color: '#E2657A', sort: 0 }], transactions: [], savings: [], goal: null };
  s.setItem('wedding-demo-v1', JSON.stringify(old));
  const st = new LocalStore({ storage: s, tabStorage: new Mem(), uuid, win: null });
  const a = await st.loadSpace();
  const b = await st.loadSpace();
  assert.equal(a.categories.filter((c) => c.name === '배드민턴').length, 1);
  assert.equal(a.categories.find((c) => c.name === '배드민턴').id, b.categories.find((c) => c.name === '배드민턴').id);   // id 가 매번 바뀌지 않음
  assert.deepEqual(await st.listTournaments(), []);
});

test('체험 예시 데이터: 대회 5개(모두 혼복), 참가비 합계 = 가계부 배드민턴 합계', async () => {
  const st = new LocalStore({ storage: new Mem(), tabStorage: new Mem(), now: () => new Date('2026-12-07T03:00:00Z'), uuid, win: null });
  await st.startDemo();
  const ts = await st.listTournaments();
  assert.equal(ts.length, 5);
  assert.ok(ts.flatMap((t) => t.entries).every((e) => e.event === 'XD' && e.who === 'both'));
  assert.equal(ts.find((t) => t.name === '구청장배 생활체육 대회').entries[0].group_no, 3);
  assert.equal(ts.find((t) => t.name === '동네 클럽 풀리그').entries[0].format, 'league');
  const feeSum = ts.flatMap((t) => t.entries).filter((e) => e.link_ledger && e.fee > 0).reduce((a, e) => a + e.fee, 0);
  assert.equal(feeSum, 190000);   // 가을 4만 + 한강 4만 + 구청장배 4만 + 풀리그 3만 + 겨울 4만
  assert.equal(await linkedSum(st), feeSum);
  assert.equal((await st.listPosts()).length, 4);
});

test('분류 추가 (예: 운동) — 같은 이름 금지, 바로 지출에 쓸 수 있음', async () => {
  const { A, B } = await couple();
  const c = await A.addCategory({ kind: 'expense', name: ' 운동 ', color: '#6C8EBF' });
  assert.equal(c.name, '운동');
  await assert.rejects(B.addCategory({ kind: 'expense', name: '운동' }), /이미 있는 분류/);
  await assert.rejects(A.addCategory({ kind: 'expense', name: '' }), /1~12글자/);
  await assert.rejects(A.addCategory({ kind: 'expense', name: '열세글자가넘는분류이름입니다' }), /1~12글자/);
  const tx = await B.addTransaction({ kind: 'expense', amount: 15000, category_id: c.id, spent_on: '2026-12-07', paid_by: 'together', memo: '헬스장 일일권' });
  assert.equal(tx.category_id, c.id);
  assert.ok((await B.loadSpace()).categories.some((k) => k.name === '운동'));   // 짝꿍 화면에도
});

test('예선 조 · 풀리그 표시와 검사', async () => {
  const { formatLabel } = await import('../../web/src/lib/badminton.js');
  assert.equal(formatLabel({ format: 'groups', group_no: 3, group_rank: 1 }), '예선 3조 · 조 1위');
  assert.equal(formatLabel({ format: 'groups', group_no: 3 }), '예선 3조');
  assert.equal(formatLabel({ format: 'league' }), '풀리그');
  const { A } = await couple();
  await assert.rejects(A.saveTournament({ name: 'x', start_date: '2026-12-05', entries: [{ who: 'both', event: 'XD', group_no: 100 }] }), /1~99/);
  const r = await A.saveTournament({ name: 'x', start_date: '2026-12-05', entries: [{ who: 'both', event: 'XD', format: 'groups', group_no: 4, group_rank: 2 }] });
  const [t] = await A.listTournaments();
  assert.deepEqual([t.entries[0].format, t.entries[0].group_no, t.entries[0].group_rank], ['groups', 4, 2]);
  assert.ok(r.id);
});

test('연령대: 통합 부 (10·20·30대 · 10~20대 · 20대)', async () => {
  const { parseAges, formatAges } = await import('../../web/src/lib/badminton.js');
  assert.deepEqual(parseAges('10,20,30(통합)'), [10, 20, 30]);
  assert.deepEqual(parseAges('10~20'), [10, 20]);
  assert.deepEqual(parseAges('10~30대'), [10, 20, 30]);
  assert.deepEqual(parseAges('20대'), [20]);
  assert.deepEqual(parseAges(''), []);
  assert.equal(formatAges([30, 10, 20]), '10·20·30대');
  assert.equal(formatAges([20]), '20대');
  assert.equal(formatAges([]), '');
  const { A } = await couple();
  await A.saveTournament({ name: 'x', start_date: '2026-12-05', entries: [{ who: 'both', event: 'XD', age_group: '10·20·30·40·50대', grade: 'D' }] });
  assert.equal((await A.listTournaments())[0].entries[0].age_group, '10·20·30·40·50대');
});

test('체험: 회고 — 내 회고만 지우기, 좋아졌어요는 짝꿍만 3번, 지운 대회엔 못 남김', async () => {
  const { A, B } = await couple();
  const r = await A.saveTournament({ name: '회고 대회', start_date: '2026-12-05', entries: [{ who: 'both', event: 'XD' }] });
  const t = await A.addRetro({ tournament_id: r.id, kind: 'try', body: ' 서브 리시브 낮게 ' });
  assert.equal(t.body, '서브 리시브 낮게');
  assert.equal(t.status, 'open');
  await assert.rejects(A.cheerRetro(t.id, t.version, 1), /짝꿍이 눌러/);
  let d = await B.cheerRetro(t.id, t.version, 1);
  assert.deepEqual([d.cheers, d.status], [1, 'open']);
  d = await B.cheerRetro(d.id, d.version, 1);
  d = await B.cheerRetro(d.id, d.version, 1);
  assert.deepEqual([d.cheers, d.status], [3, 'done']);
  assert.ok(d.done_at);
  await assert.rejects(B.cheerRetro(d.id, d.version, 1), /0~3번/);
  const back = await B.cheerRetro(d.id, d.version, -1);
  assert.deepEqual([back.cheers, back.status, back.done_at], [2, 'open', null]);
  d = await B.cheerRetro(back.id, back.version, 1);
  await assert.rejects(B.deleteRetro(t.id, d.version), /내가 쓴 회고만/);
  await assert.rejects(A.addRetro({ tournament_id: r.id, kind: 'meh', body: 'x' }), /골라 주세요/);
  await assert.rejects(A.addRetro({ tournament_id: r.id, kind: 'good', body: '   ' }), /1~200자/);
  await A.deleteTournament(r.id, r.version);
  await assert.rejects(A.addRetro({ tournament_id: r.id, kind: 'good', body: '늦은 회고' }), /남길 수 없어요/);
});
