import test from 'node:test';
import assert from 'node:assert/strict';
import { fromReading, stageToRound, rankToResult, parseReading } from '../../web/src/lib/screenshot.js';
import { parseScore, matchWon } from '../../web/src/lib/badminton.js';

// 사용자가 보낸 실제 스크린샷 2장을 읽은 결과 (두 번째 장에 첫 장의 마지막 카드가 다시 보인다고 가정)
const reading = {
  tournament: { name: '제19회 문채원배드민턴 전국오픈대회', cut: true, date: '2026-12-06', host: '(문.배추진위원회)', venue: '웰빙스포츠센터' },
  player_label: '김하나/이두리',
  division: { event: '혼복', ages: '20,30', grade: '초심', final_rank: '미입상' },
  matches: [
    { time: '07:36', court_game: '2코트 4경기', stage: '혼복-20,30-초심 예선1조', left: { club: '무소속', names: ['박가람', '최나래'], scores: [9] }, right: { club: '뉴민스', names: ['김하나', '이두리'], scores: [21] } },
    { time: '07:12', court_game: '1코트 2경기', stage: '혼복-20,30-초심 예선1조', left: { club: 'V-SMASH', names: ['Anna Lee', 'Ben Park'], scores: [12] }, right: { club: '뉴민스', names: ['김하나', '이두리'], scores: [21] } },
    { time: '08:00', court_game: '4코트 6경기', stage: '혼복-20,30-초심 예선1조', left: { club: '뉴민스', names: ['김하나', '이두리'], scores: [9] }, right: { club: '셔틀홀릭', names: ['CARA KIM', 'DAN CHO'], scores: [21] } },
    { time: '07:36', court_game: '2코트 4경기', stage: '혼복-20,30-초심 예선1조', left: { club: '무소속', names: ['박가람', '최나래'], scores: [9] }, right: { club: '뉴민스', names: ['김하나', '이두리'], scores: [21] } },
    { time: '08:24', court_game: '5코트 8경기', stage: '혼복-20,30-초심 본선-준결승', left: { club: '헌터헌터', names: ['한바다', '윤솔'], scores: [21] }, right: { club: '뉴민스', names: ['김하나', '이두리'], scores: [18] } },
  ],
};

test('스크린샷 결과 → 대회 기록 (뉴민스 = 우리, 4경기, 2승 2패)', () => {
  const r = fromReading(reading, ['민', '재민']);
  assert.equal(r.tournament.start_date, '2026-12-06');
  assert.equal(r.tournament.host, '문.배추진위원회');
  assert.equal(r.tournament.place, '웰빙스포츠센터');
  assert.equal(r.entry.age_group, '20·30대');
  assert.equal(r.entry.grade, '초심');
  assert.equal(r.entry.group_no, '1');
  assert.deepEqual(r.entry.matches.map((m) => [m.round, m.club, m.score]), [
    ['예선', 'V-SMASH', '21:12'], ['예선', '무소속', '21:9'], ['예선', '셔틀홀릭', '9:21'], ['4강', '헌터헌터', '18:21'],
  ]);
  assert.deepEqual(r.entry.matches.map((m) => matchWon(parseScore(m.score))), [true, true, false, false]);
  assert.equal(r.entry.result, 'group_out');   // 미입상
  assert.ok(r.notes.some((n) => /대회명이 맞는지/.test(n)));
});
test('이름이 없어도 모든 경기에 나온 클럽이 우리 팀', () => {
  const x = structuredClone(reading); x.player_label = null;
  for (const m of x.matches) { m.left.names = []; m.right.names = []; }
  assert.equal(fromReading(x).entry.matches.length, 4);
});
test('단계 · 순위 바꾸기', () => {
  assert.deepEqual(stageToRound('혼복-20,30-초심 예선3조'), { round: '예선', group: 3 });
  assert.equal(stageToRound('본선-8강').round, '8강');
  assert.equal(stageToRound('본선-결승').round, '결승');
  assert.equal(rankToResult('우승'), 'win');
  assert.equal(rankToResult('준우승'), 'runner_up');
  assert.equal(rankToResult('공동3위'), 'third');
  assert.equal(rankToResult('미입상', true), 'group_out');
  assert.throws(() => parseReading('잘 모르겠어요'), /찾지 못했어요/);
  assert.equal(parseReading('```json\n{"a":1}\n```').a, 1);
});
test('서버 함수의 읽기 지시문이 앱과 같음', async () => {
  const { readFileSync } = await import('node:fs');
  const { READ_PROMPT } = await import('../../web/src/lib/screenshot.js');
  const ts = readFileSync(new URL('../../supabase/functions/read-screenshot/index.ts', import.meta.url), 'utf8');
  assert.ok(ts.includes(READ_PROMPT));
});
test('처음 설치 파일(setup_all.sql)이 migrations 를 모두 담고 있음', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const all = readFileSync(new URL('../../supabase/setup_all.sql', import.meta.url), 'utf8');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) assert.ok(all.includes(readFileSync(new URL(f, dir), 'utf8')), `${f} 가 빠졌어요 — python3 tools/make_setup.py`);
});
test('앱 버전 표시와 오프라인 저장 버전이 같음', async () => {
  const { readFileSync } = await import('node:fs');
  const { APP_VERSION } = await import('../../web/src/ui/views.js');
  const sw = readFileSync(new URL('../../web/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes(`'owd-v${APP_VERSION}'`), 'web/sw.js 의 VERSION 을 APP_VERSION 과 맞춰 주세요');
});
