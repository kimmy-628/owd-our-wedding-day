// 배드민턴 대회 — 점수 읽기, 승패, 올해 기록 계산. 규칙은 DB(check_matches)와 똑같이.
import { sumWon } from './money.js';

export const EVENTS = { XD: '혼복', WD: '여복', MD: '남복' };
// 결과는 다섯 가지만 고른다: 1등 · 2등 · 3등 · 4등 · 예탈 (아직 안 고르면 '결과 전')
export const RESULT_OPTIONS = [
  { key: 'win', label: '1등', medal: 'g' },
  { key: 'runner_up', label: '2등', medal: 's' },
  { key: 'third', label: '3등', medal: 'b' },
  { key: 'fourth', label: '4등' },
  { key: 'group_out', label: '미입상' },
];
// 예전 기록을 보여 주기 위한 이름까지 포함 (고르는 칸에는 안 나옴)
export const RESULTS = [
  ...RESULT_OPTIONS,
  { key: 'pending', label: '결과 전' },
  { key: 'top8', label: '8강' },
  { key: 'top16', label: '16강' },
  { key: 'main_draw', label: '본선 진출' },
  { key: 'withdrawn', label: '기권' },
];
export const RESULT = Object.fromEntries(RESULTS.map((r) => [r.key, r]));
export const AGE_GROUPS = ['20대', '30대', '40대', '50대', '60대'];
export const AGE_DECADES = [10, 20, 30, 40, 50, 60, 70];

/** "10·20·30대" · "10~30대" · "10,20,30(통합)" · "20대" → [10, 20, 30] 처럼 나이대 목록으로 */
export function parseAges(text) {
  const s = String(text || '');
  const out = new Set();
  for (const m of s.matchAll(/(\d{2})\s*[~\-]\s*(\d{2})/g)) {
    for (let a = Number(m[1]); a <= Number(m[2]); a += 10) out.add(a);
  }
  for (const m of s.matchAll(/\d{2}/g)) out.add(Number(m[0]));
  return [...out].filter((a) => AGE_DECADES.includes(a)).sort((a, b) => a - b);
}

/** [10, 20, 30] → "10·20·30대" (여러 나이대를 합친 통합 부), [20] → "20대", [] → "" */
export function formatAges(list) {
  const a = [...new Set(list)].sort((x, y) => x - y);
  return a.length ? `${a.join('·')}대` : '';
}
export const GRADES = ['자강', '준자강', 'S', 'A', 'B', 'C', 'D', 'D1', 'E', '초심'];
export const ROUNDS = ['예선', '32강', '16강', '8강', '4강', '결승'];   // 예선 조별 → 본선
export const LEAGUE_ROUNDS = ['풀리그'];                                 // 참가 팀이 적으면 풀리그
export const FORMATS = { groups: '예선 조별 → 본선', league: '풀리그' };

/** "예선 3조 · 조 1위" / "풀리그" */
export function formatLabel(e) {
  if (e.format === 'league') return '풀리그';
  const parts = [];
  if (e.group_no) parts.push(`예선 ${e.group_no}조`);
  if (e.group_rank) parts.push(`조 ${e.group_rank}위`);
  if (e.advance && ADVANCE[e.advance]) parts.push(ADVANCE[e.advance].short);
  return parts.join(' · ');
}
/** 본선 진출 방식 (대회마다 달라요) */
export const ADVANCE = {
  top1: { label: '조 1위만', short: '조 1위만 본선' },
  top2: { label: '조 1·2위', short: '조 1·2위 본선' },
  wildcard: { label: '와일드카드', short: '와일드카드 진출' },
  bye: { label: '부전승 (결승 직행)', short: '부전승으로 결승 직행' },
};
export const MAX_FEE = 9_999_999;

/** "25:21" · "25-21" · "21:19 18:21 21:15" · "21:19, 18:21, 21:15" → { us:[...], them:[...] }. 틀리면 Error(이유) */
export function parseScore(text) {
  const s = String(text ?? '').trim();
  if (!s) throw new Error('점수를 적어 주세요 (예: 25:21)');
  const parts = s.replace(/\s*([:\-])\s*/g, '$1').split(/[\s,/]+/).filter(Boolean);   // "25 - 21" 처럼 띄어 써도
  if (parts.length > 3) throw new Error('세트는 3개까지예요');
  const us = [];
  const them = [];
  for (const p of parts) {
    const m = /^(\d{1,2})\s*[:\-]\s*(\d{1,2})$/.exec(p);
    if (!m) throw new Error(`"${p}" 를 점수로 읽지 못했어요 (예: 25:21)`);
    us.push(Number(m[1]));
    them.push(Number(m[2]));
  }
  checkSets(us, them);
  return { us, them };
}

function checkSets(us, them) {
  if (!Array.isArray(us) || !Array.isArray(them) || us.length < 1 || us.length > 3 || us.length !== them.length) {
    throw new Error('경기마다 점수를 적어 주세요 (예: 25:21)');
  }
  let won = 0;
  let lost = 0;
  for (let i = 0; i < us.length; i++) {
    for (const v of [us[i], them[i]]) if (!Number.isInteger(v) || v < 0 || v > 99) throw new Error('점수는 0~99 사이 숫자로 적어 주세요');
    if (us[i] === them[i]) throw new Error('비긴 세트가 있어요. 점수를 확인해 주세요');
    if (us[i] > them[i]) won++; else lost++;
  }
  if (won === lost) throw new Error('이긴 세트와 진 세트 수가 같아요. 점수를 확인해 주세요');
}

/** 경기 한 줄 검사 (DB check_matches 와 같은 규칙) */
export function checkMatch(m) {
  const club = String(m.club ?? '').trim();
  if (club.length < 1 || club.length > 20) throw new Error('경기마다 상대 클럽명을 적어 주세요 (20자까지)');
  if (String(m.names ?? '').length > 30 || String(m.round ?? '').length > 10) throw new Error('경기 정보가 너무 길어요');
  checkSets(m.us, m.them);
}

export function formatScore(m) {
  return m.us.map((v, i) => `${v}:${m.them[i]}`).join(' ');
}

export function matchWon(m) {
  let w = 0;
  m.us.forEach((v, i) => { if (v > m.them[i]) w++; });
  return w > m.us.length - w;
}

/** 한 종목의 경기 전적 */
export function entryRecord(entry) {
  const ms = entry.matches || [];
  const won = ms.filter(matchWon).length;
  return { won, lost: ms.length - won };
}
/** "4전 2승 2패" (경기 기록이 없으면 '') */
export function recordText(entry) {
  const { won, lost } = entryRecord(entry);
  return won + lost ? `${won + lost}전 ${won}승 ${lost}패` : '';
}
export const MEDAL_EMOJI = { g: '🥇', s: '🥈', b: '🥉' };

export function yearOf(t) { return Number(t.start_date.slice(0, 4)); }

/** 대회를 다가오는 것(끝나는 날이 오늘 이후)과 지난 것으로 */
export function splitByToday(tournaments, todayStr) {
  const live = tournaments.filter((t) => !t.deleted_at);
  const upcoming = live.filter((t) => (t.end_date || t.start_date) >= todayStr).sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const past = live.filter((t) => (t.end_date || t.start_date) < todayStr).sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  return { upcoming, past };
}

/** 그 해 우리 기록 — 해는 대회 "시작일" 기준. 참가비 합계는 대회 기록 기준(가계부 연동과 무관) */
export function yearStats(tournaments, year, todayStr = null) {
  const ts = tournaments.filter((t) => !t.deleted_at && yearOf(t) === year);
  const planned = todayStr ? ts.filter((t) => (t.end_date || t.start_date) >= todayStr).length : 0;
  const entries = ts.flatMap((t) => (t.entries || []).filter((e) => !e.deleted_at));
  const medals = { g: 0, s: 0, b: 0 };
  const byEvent = {};
  let won = 0;
  let lost = 0;
  for (const e of entries) {
    const r = RESULT[e.result];
    if (r && r.medal) medals[r.medal]++;
    const rec = entryRecord(e);
    won += rec.won; lost += rec.lost;
    const ev = (byEvent[e.event] ||= { entries: 0, won: 0, lost: 0, podium: 0 });
    ev.entries++; ev.won += rec.won; ev.lost += rec.lost;
    if (r && r.medal) ev.podium++;
  }
  const games = won + lost;
  return {
    year, tournaments: ts.length, planned, entries: entries.length,
    podium: medals.g + medals.s + medals.b, medals,
    fee: sumWon(entries, (e) => e.fee || 0),
    won, lost, winRate: games ? Math.floor((won * 100) / games) : null,
    byEvent,
  };
}

export function yearsOf(tournaments, todayStr) {
  const ys = new Set(tournaments.filter((t) => !t.deleted_at).map(yearOf));
  ys.add(Number(todayStr.slice(0, 4)));
  return [...ys].sort((a, b) => b - a);
}
