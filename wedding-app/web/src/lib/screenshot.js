// 대회 결과 스크린샷 → 대회 기록 자동 채우기
// 1) READ_PROMPT 로 AI 가 사진 속 글자를 JSON 으로 읽어 오고
// 2) fromReading() 이 그 JSON 을 우리 앱 입력값으로 바꿔요 (누가 우리 팀인지, 승패, 단계, 조 번호…)
import { parseAges, formatAges, ROUNDS } from './badminton.js';

export const MAX_SHOTS = 4;

export const READ_PROMPT = `배드민턴 대회 결과 화면 스크린샷입니다 (여러 장이면 같은 사람의 한 대회 결과를 이어서 찍은 것).
화면에 보이는 글자만 그대로 읽어서 아래 JSON 하나로만 답하세요. 설명·코드블록 없이 JSON 만.
보이지 않거나 잘린 값은 추측하지 말고 null. 잘려서 일부만 보이면 보이는 만큼 적고 "cut": true.
{
  "tournament": { "name": string|null, "cut": boolean, "date": "YYYY-MM-DD"|null, "host": string|null, "venue": string|null },
  "player_label": string|null,          // 화면 맨 위 선수 이름 (예: "김하나/이두리")
  "division": { "event": string|null, "ages": string|null, "grade": string|null, "final_rank": string|null },
                                        // 예: "종목 : 혼복 20,30 초심" → event "혼복", ages "20,30", grade "초심". "최종순위 : 미입상" → final_rank "미입상"
  "matches": [                          // 경기 카드마다 하나 (같은 경기가 두 장에 겹치면 한 번만)
    { "time": "HH:MM"|null, "court_game": string|null,   // 예: "1코트 2경기"
      "stage": string|null,                               // 예: "예선1조", "본선-준결승", "본선-8강", "결승"
      "left":  { "club": string|null, "names": [string], "scores": [number] },
      "right": { "club": string|null, "names": [string], "scores": [number] } }
  ]
}
scores 는 세트별 점수 (한 세트면 [21]). 왼쪽/오른쪽은 화면에 보이는 그대로.`;

/** AI 답 글자 → JSON (앞뒤 설명이나 ``` 가 붙어도 첫 { … 마지막 } 만) */
export function parseReading(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('사진에서 대회 결과를 찾지 못했어요');
  try { return JSON.parse(s.slice(a, b + 1)); } catch { throw new Error('사진을 제대로 읽지 못했어요. 다시 해 볼까요?'); }
}

const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const nameKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

/** "예선1조" → { round:'예선', group:1 } · "본선-준결승" → '4강' · "본선-8강" → '8강' */
export function stageToRound(stage) {
  const s = String(stage || '').replace(/\s+/g, '');
  const g = s.match(/예선(\d{1,2})조/);
  if (g || /예선/.test(s)) return { round: '예선', group: g ? Number(g[1]) : null };
  if (/풀리그|리그/.test(s)) return { round: '풀리그', group: null };
  if (/준결승|4강/.test(s)) return { round: '4강', group: null };
  if (/결승/.test(s)) return { round: '결승', group: null };
  const k = s.match(/(\d{1,2})강/);
  if (k && ROUNDS.includes(`${k[1]}강`)) return { round: `${k[1]}강`, group: null };
  return { round: clean(stage, 10) || '본선', group: null };
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** 최종순위 글자 → 결과 키 (1등 · 2등 · 3등 · 4등 · 미입상) */
export function rankToResult(rank, reachedMain) {
  const s = String(rank || '').replace(/\s+/g, '');
  if (!s) return 'pending';
  if (/준우승|2위|2등/.test(s)) return 'runner_up';
  if (/우승|1위|1등/.test(s)) return 'win';
  if (/3위|3등|공동3/.test(s)) return 'third';
  if (/4위|4등/.test(s)) return 'fourth';
  if (/미입상|예선탈락|예탈|탈락/.test(s)) return 'group_out';
  return 'pending';
}

/**
 * 읽어 온 JSON → { tournament, entry, notes }
 * ourNames: 우리 두 사람 이름 후보 (앱 이름 + 화면 맨 위 이름)
 */
export function fromReading(raw, ourNames = []) {
  const r = parseReading(raw);
  const notes = [];
  const label = String(r.player_label || '').split(/[\/,·&]/).map(nameKey).filter(Boolean);
  const ours = new Set([...label, ...ourNames.map(nameKey).filter((x) => x.length >= 2)]);

  // 겹친 경기 빼기 (두 장에 같은 카드가 찍힐 수 있음)
  const seen = new Set();
  const cards = (Array.isArray(r.matches) ? r.matches : []).filter((m) => {
    if (!m || !m.left || !m.right) return false;
    const k = [m.time, m.court_game, m.stage, (m.left.scores || []).join(), (m.right.scores || []).join()].join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

  // 우리 쪽 찾기: ① 우리 이름(설정 · 화면 맨 위)과 비슷한 이름이 있는 쪽
  //              ② 모든 경기에 똑같이 나오는 이름이 있는 쪽 (우리는 모든 경기에 나오니까)
  //              ③ 모든 경기에 나오는 클럽
  const oursList = [...ours];
  const isOurs = (n) => { const k = nameKey(n); return k.length >= 2 && oursList.some((o) => o === k || (o.length >= 2 && (k.includes(o) || o.includes(k)) && Math.min(o.length, k.length) >= 2) || (o.length >= 3 && k.length >= 3 && editDistance(o, k) <= 1)); };
  const sideNames = (side) => new Set((side.names || []).map(nameKey).filter((k) => k.length >= 2));
  const common = cards.length > 1 ? [...cards.reduce((acc, m) => {
    const here = new Set([...sideNames(m.left), ...sideNames(m.right)]);
    return acc === null ? here : new Set([...acc].filter((k) => here.has(k)));
  }, null) || []] : [];
  const hasUs = (side) => (side.names || []).some(isOurs) || [...sideNames(side)].some((k) => common.includes(k));
  const everywhere = cards.length > 1 ? [...new Set(cards.flatMap((m) => [clean(m.left.club, 20), clean(m.right.club, 20)]))]
    .filter((c) => c && cards.every((m) => clean(m.left.club, 20) === c || clean(m.right.club, 20) === c)) : [];
  const ourClub = everywhere.length === 1 ? everywhere[0] : null;

  const matches = [];
  let groupNo = null;
  let reachedMain = false;
  for (const m of cards) {
    let us, them;
    if (hasUs(m.left) && !hasUs(m.right)) { us = m.left; them = m.right; }
    else if (hasUs(m.right) && !hasUs(m.left)) { us = m.right; them = m.left; }
    else if (ourClub && clean(m.left.club, 20) === ourClub && clean(m.right.club, 20) !== ourClub) { us = m.left; them = m.right; }
    else if (ourClub && clean(m.right.club, 20) === ourClub && clean(m.left.club, 20) !== ourClub) { us = m.right; them = m.left; }
    else { notes.push(`${m.time || ''} 경기는 어느 쪽이 우리 팀인지 몰라서 뺐어요`.trim()); continue; }
    const a = (us.scores || []).map(Number), b = (them.scores || []).map(Number);
    if (!a.length || a.length !== b.length || [...a, ...b].some((x) => !Number.isInteger(x) || x < 0 || x > 40)) {
      notes.push(`${m.stage || '한'} 경기 점수를 읽지 못했어요`); continue;
    }
    const { round, group } = stageToRound(m.stage);
    if (group && !groupNo) groupNo = group;
    if (round !== '예선' && round !== '풀리그') reachedMain = true;
    matches.push({
      round,
      club: clean(them.club, 20) || '무소속',
      names: clean((them.names || []).join(' · '), 30),
      score: a.map((x, i) => `${x}:${b[i]}`).join(' '),
    });
  }

  const d = r.division || {};
  const t = r.tournament || {};
  const ages = formatAges(parseAges(d.ages));
  const result = rankToResult(d.final_rank, reachedMain);
  if (r.free) notes.push('무료 글자 인식으로 읽었어요. 상대 클럽·이름 글자가 조금 틀릴 수 있으니 확인해 주세요');
  if (!clean(t.name, 40)) notes.push('대회명은 직접 적어 주세요');
  else if (t.cut || r.free) notes.push('대회명이 맞는지 확인해 주세요');
  if (d.event && !/혼복|혼합/.test(d.event)) notes.push(`종목이 "${clean(d.event, 10)}"로 보여요. 우리 기록은 혼복으로 저장돼요`);
  if (!matches.length) notes.push('경기 카드를 찾지 못했어요');

  return {
    tournament: {
      name: clean(t.name, 40),
      start_date: /^\d{4}-\d{2}-\d{2}$/.test(String(t.date || '')) ? t.date : '',
      host: clean(String(t.host || '').replace(/^\((.*)\)$/, '$1'), 40),
      place: clean(t.venue, 40),
    },
    entry: {
      format: matches.some((x) => x.round === '풀리그') ? 'league' : 'groups',
      group_no: groupNo ? String(groupNo) : '',
      age_group: ages,
      grade: clean(d.grade, 10),
      result,
      matches,
    },
    notes,
  };
}
