// 무료 스크린샷 읽기 검사 — 실제 사용자 스크린샷 2장을 같은 엔진(Tesseract 5, kor+eng)으로 읽어 봄
// 실행: node --test tests/ocr/ (tesseract · pytesseract 가 있어야 해요. 없으면 건너뜀)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readByOcr, parseStageLine, parseScores, snapGrade } from '../../web/src/lib/ocr-read.js';
import { fromReading } from '../../web/src/lib/screenshot.js';
import { parseScore, matchWon } from '../../web/src/lib/badminton.js';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
import { existsSync } from 'node:fs';
// 실제 대회 스크린샷(sample-1~4)은 다른 선수 실명이 있어 저장소에 올리지 않아요. 있을 때만 검사해요.
// 우리 이름은 OWD_OUR_NAMES="이름1,이름2" 로 알려 주세요.
const OUR = (process.env.OWD_OUR_NAMES || '').split(',').map((x) => x.trim()).filter(Boolean);
let hasEngine = true;
try { execFileSync('tesseract', ['--version']); execFileSync('python3', ['-c', 'import pytesseract']); } catch { hasEngine = false; }
const ocrFor = (img) => async (rect, { psm, whitelist = '' }) => {
  const r = rect || { left: 0, top: 0, width: 0, height: 0 };
  const out = execFileSync('python3', [here('./ocr_helper.py'), img, r.left, r.top, r.width, r.height, psm, whitelist].map(String));
  return JSON.parse(out);
};

test('단계 줄 · 점수 · 급수 다듬기', () => {
  assert.deepEqual(parseStageLine('혼 복 -20,30- 초 심 예 선 1 조'), { stage: '예선1조', ages: '20,30', grade: '초심' });
  assert.deepEqual(parseStageLine('혼복 -20.30- 조심 본선 - 준결승'), { stage: '본선-준결승', ages: '20,30', grade: '초심' });
  assert.deepEqual(parseScores('12 21'), [12, 21]);
  assert.deepEqual(parseScores('1221'), [12, 21]);
  assert.deepEqual(parseScores('921'), [9, 21]);
  assert.equal(parseScores('7'), null);
  assert.equal(snapGrade('조심'), '초심');
  assert.equal(snapGrade('d'), 'D');
});

const has = (...f) => f.every((x) => existsSync(here(x)));
test('실제 스크린샷 2장 → 4경기, 점수 · 상대 클럽 · 단계', { skip: (!hasEngine && 'tesseract 없음') || (!has('./sample-1.png', './sample-2.png') && '스크린샷 없음') }, async () => {
  const raw = await readByOcr([ocrFor(here('./sample-1.png')), ocrFor(here('./sample-2.png'))], OUR);
  const r = fromReading(raw, OUR);
  assert.equal(r.tournament.start_date, '2026-12-06');
  assert.equal(r.entry.group_no, '1');
  assert.equal(r.entry.grade, '초심');
  assert.equal(r.entry.age_group, '20·30대');
  assert.equal(r.entry.result, 'group_out');
  const ms = r.entry.matches;
  assert.deepEqual(ms.map((m) => m.round), ['예선', '예선', '예선', '4강']);
  assert.deepEqual(ms.map((m) => m.score), ['21:12', '21:9', '9:21', '18:21']);
  assert.deepEqual(ms.map((m) => matchWon(parseScore(m.score))), [true, true, false, false]);
  assert.equal(ms[0].club, 'V-SMASH');
  assert.equal(ms[1].club, '무소속');
  assert.equal(ms[3].club, '헌터헌터');
});

test('실제 스크린샷 2장 (구 대항 · 2위) → 우리 팀은 모든 경기에 나오는 이름으로 찾음', { skip: (!hasEngine && 'tesseract 없음') || (!has('./sample-3.jpg', './sample-4.jpg') && '스크린샷 없음') }, async () => {
  const raw = await readByOcr([ocrFor(here('./sample-3.jpg')), ocrFor(here('./sample-4.jpg'))]);
  const r = fromReading(raw, []);   // 우리 이름을 몰라도
  assert.match(r.tournament.name, /서울시 한마음/);
  assert.equal(r.tournament.start_date, '2026-12-05');
  assert.match(r.tournament.host, /서울시배드민턴/);
  assert.equal(r.tournament.place, '');            // "개인전"은 장소가 아님
  assert.equal(r.entry.result, 'runner_up');       // 최종순위 2위
  assert.equal(r.entry.age_group, '10·20·30대');
  assert.equal(r.entry.grade, 'D');
  assert.deepEqual(r.entry.matches.map((m) => [m.round, m.club, m.score]), [
    ['예선', '동대문구', '21:11'], ['예선', '강동구', '21:13'], ['예선', '영등포구', '21:10'], ['결승', '종로구', '15:21'],
  ]);
  const withNames = fromReading(raw, OUR);
  assert.equal(withNames.entry.matches.length, 4);
});

test('이름 설정이 있으면 한 장짜리도 우리 팀을 찾음', { skip: (!hasEngine && 'tesseract 없음') || (!has('./sample-3.jpg') && '스크린샷 없음') || (!OUR.length && 'OWD_OUR_NAMES 없음') }, async () => {
  const raw = await readByOcr([ocrFor(here('./sample-3.jpg'))]);
  assert.equal(fromReading(raw, []).entry.matches.length, 0);
  assert.deepEqual(fromReading(raw, OUR).entry.matches.map((m) => m.score), ['21:11']);
});
