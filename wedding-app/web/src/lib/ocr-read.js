// 무료 스크린샷 읽기 — 폰 안에서 글자 인식(Tesseract)으로 대회 결과 화면을 읽어요.
// AI 처럼 화면을 이해하지 못하니까, 대회 앱의 "내 경기 결과" 화면 모양에 맞춘 규칙으로 읽어요:
//   맨 위 "김하나/이두리" · (주최) · 날짜 · 종목 · 최종순위
//   경기 카드마다: 시간 · 날짜 / "N코트 N경기" / "혼복-20,30-초심 예선1조" / 왼쪽 클럽 · 점수 · 점수 · 오른쪽 클럽 / 이름들
// 결과는 AI 읽기와 같은 모양(JSON)이라 fromReading() 이 그대로 받아요.
//
// ocr(rect, { psm, whitelist }) → { width, height, words: [{ text, x0, y0, x1, y1 }] }
//   rect = null 이면 사진 전체. 좌표는 원본 사진 기준.
import { GRADES } from './badminton.js';

const STAGE_RE = /(예선|본선|결승|준결승|풀리그|리그|\d{1,2}강)/;
const hangulOrLatin = (s) => /[가-힣A-Za-z]/.test(s);
const squash = (s) => String(s || '').replace(/\s+/g, '');

/** 단어 → 줄 (세로 가운데가 가까우면 같은 줄) */
export function toRows(words) {
  const ws = words.map((w) => ({ ...w, yc: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 })).sort((a, b) => a.yc - b.yc);
  const rows = [];
  for (const w of ws) {
    const r = rows.find((x) => Math.abs(x.yc - w.yc) < Math.max(8, Math.min(x.h, w.h) * 0.6));
    if (r) { r.words.push(w); r.y0 = Math.min(r.y0, w.y0); r.y1 = Math.max(r.y1, w.y1); }
    else rows.push({ yc: w.yc, h: w.h, y0: w.y0, y1: w.y1, words: [w] });
  }
  for (const r of rows) {
    r.words.sort((a, b) => a.x0 - b.x0);
    r.text = r.words.map((w) => w.text).join(' ');
    r.x0 = r.words[0].x0; r.x1 = Math.max(...r.words.map((w) => w.x1));
  }
  return rows.sort((a, b) => a.y0 - b.y0);
}

/** 급수 글자를 아는 급수로 맞추기 ("조심" → "초심") */
export function snapGrade(s) {
  const t = squash(s).toUpperCase();
  if (!t) return '';
  if (GRADES.includes(t)) return t;
  const dist = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return d[a.length][b.length];
  };
  const best = GRADES.map((g) => [g, dist(t, g.toUpperCase())]).sort((a, b) => a[1] - b[1])[0];
  return best[1] <= 1 && t.length >= 2 ? best[0] : t.slice(0, 10);
}

/** "혼복-20,30-초심 예선1조" → { stage:"예선1조", ages:"20,30", grade:"초심" } */
export function parseStageLine(text) {
  const s = squash(text).replace(/[.·]/g, ',');
  const at = s.search(/예선|본선|결승|준결승|풀리그|리그/);
  const stage = at >= 0 ? s.slice(at).replace(/^본선-?/, '본선-') : '';
  const head = at >= 0 ? s.slice(0, at) : s;
  const ages = (head.match(/\d{2}/g) || []).filter((n) => Number(n) >= 10 && Number(n) <= 70);
  const parts = head.split('-').filter(Boolean);
  const gradeRaw = parts.length >= 3 ? parts[parts.length - 1] : (head.match(/[가-힣A-Z]{1,3}$/) || [''])[0];
  return { stage, ages: ages.join(','), grade: snapGrade(gradeRaw) };
}

/** 점수 칸 글자 → 숫자 2개 (붙어 읽힌 "1221" 은 둘로 나눔) */
export function parseScores(text) {
  const nums = String(text || '').match(/\d+/g) || [];
  let out = nums.map(Number).filter((n) => n <= 40);
  if (out.length < 2 && nums.length === 1 && nums[0].length >= 3 && nums[0].length <= 4) {
    const s = nums[0];
    const cut = s.length === 4 ? 2 : (Number(s.slice(0, 2)) <= 30 && Number(s.slice(2)) <= 30 ? 2 : 1);
    out = [Number(s.slice(0, cut)), Number(s.slice(cut))];
  }
  return out.length >= 2 ? out.slice(0, 2) : null;
}

const cleanClub = (s) => String(s || '').replace(/[^가-힣A-Za-z0-9\-_ ]/g, ' ').replace(/\s+/g, ' ').trim()
  .split(' ').filter((w) => w.length >= 2 || /[가-힣]/.test(w)).join(' ').replace(/(?<=[가-힣]) (?=[가-힣])/g, '');

/**
 * 사진 한 장 읽기 → AI 읽기와 같은 모양의 JSON
 * ourNames: 우리 이름 후보 (화면 맨 위 이름도 스스로 찾아요)
 */
export async function readOneByOcr(ocr, ourNames = []) {
  const page = await ocr(null, { psm: 11 });
  const W = page.width;
  const rows = toRows(page.words);
  const top = rows.filter((r) => r.y1 < page.height * 0.3);

  // 맨 위: 선수 이름 · 주최 · 날짜 · 종목 · 최종순위
  const labelRow = top.find((r) => /[가-힣]{1,4}\s*\/\s*[가-힣]/.test(r.text.replace(/\s+(?=[가-힣/])/g, '')));
  const player_label = labelRow ? squash(labelRow.text).replace(/[^가-힣/]/g, '') : null;
  const hostRow = top.find((r) => /\(.*\)/.test(squash(r.text)) || /^\(/.test(squash(r.text)));
  let host = hostRow ? squash(hostRow.text).replace(/[()]/g, '') : null;
  if (hostRow) {   // 주최 줄만 잘라 다시 읽으면 더 정확해요
    const pad = (hostRow.y1 - hostRow.y0) * 0.4;
    const hr = await ocr({ left: 0, top: Math.max(0, Math.round(hostRow.y0 - pad)), width: W, height: Math.round(hostRow.y1 - hostRow.y0 + pad * 2) }, { psm: 7 });
    const t = mergeSingles(hr.words.map((w) => w.text)).replace(/[()（）|]/g, '').trim();
    if (/[가-힣]{3,}/.test(t)) host = t;
  }
  // 대회명: 주최 줄 바로 위의 큰 글자 줄 (잘려 있으면 없음)
  let name = null;
  if (hostRow) {
    const above = top.filter((r) => r.y1 <= hostRow.y0 + 2 && r.y0 > hostRow.y0 - (hostRow.y1 - hostRow.y0) * 4).sort((a, b) => b.y0 - a.y0)[0];
    const t = above ? mergeSingles(above.words.map((w) => w.text)) : '';
    if (/[가-힣]{2,}/.test(t) && /(대회|배|오픈|리그|선수권|축전|페스티벌)/.test(t) && !/\//.test(t)) name = t.slice(0, 40);
  }
  const dateRow = rows.find((r) => /20\d{2}-\d{2}-\d{2}/.test(r.text));
  const date = dateRow ? r0(dateRow.text.match(/20\d{2}-\d{2}-\d{2}/)) : null;
  // 종목 · 최종순위 칸: 날짜 아래 ~ 첫 경기 카드 위를 문단으로 다시 읽기 (메달 그림 옆 "2위" 같은 글자)
  let final_rank = null;
  const firstCardRow = rows.find((r) => /\d{1,2}:\d{2}/.test(r.text) && r.y0 > (dateRow ? dateRow.y1 : 0));
  if (dateRow && firstCardRow && firstCardRow.y0 - dateRow.y1 > 20) {
    const info = await ocr({ left: 0, top: Math.round(dateRow.y1), width: W, height: Math.round(firstCardRow.y0 - dateRow.y1) }, { psm: 4 });
    final_rank = parseRank(info.words.map((w) => w.text).join(' '));
  }
  if (!final_rank) {
    const rankRow = rows.find((r) => /순위/.test(squash(r.text)));
    if (rankRow) final_rank = parseRank(rankRow.text);
  }
  const eventRow = rows.find((r) => /종목/.test(squash(r.text)));
  const eventInfo = eventRow ? parseStageLine(squash(eventRow.text).split(/[:：]/).slice(1).join('')) : null;
  // 장소: 카드 위 오른쪽에 반복되는 작은 꼬리표 (예: 웰빙스포츠센터)
  const tagCount = {};
  for (const r of rows) {
    const t = squash(r.text);
    if (r.x0 > W * 0.55 && /^[가-힣A-Za-z]{3,20}$/.test(t) && !NOT_VENUE.test(t)) tagCount[t] = (tagCount[t] || 0) + 1;
  }
  const venue = Object.entries(tagCount).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const venueGuess = venue || '';

  // 경기 카드: 단계 줄("…예선1조", "…본선-준결승")을 기준으로
  const stageRows = rows.filter((r) => STAGE_RE.test(squash(r.text)) && (/\d/.test(r.text) || /결승|리그/.test(r.text)) && r.x0 < W * 0.5 && r.x1 > W * 0.5);
  const matches = [];
  let grades = [], ageList = [];
  for (let k = 0; k < stageRows.length; k++) {
    const st = stageRows[k];
    const sh = st.y1 - st.y0;
    const next = stageRows[k + 1] ? stageRows[k + 1].y0 : page.height;
    const info = parseStageLine(st.text);
    if (!info.stage) continue;
    if (info.grade) grades.push(info.grade);
    if (info.ages) ageList.push(info.ages);
    // 시간 · 코트: 단계 줄 바로 위 두 줄
    const above = rows.filter((r) => r.y1 <= st.y0 && r.y0 > st.y0 - sh * 7);
    const timeRow = [...above].reverse().find((r) => /\d{1,2}:\d{2}/.test(r.text));
    const courtRow = [...above].reverse().find((r) => /코트|경기/.test(squash(r.text)));
    // 점수: 전체 읽기에서 카드 안 가운데 숫자 2개 → 없으면 가운데만 잘라 숫자로 다시 읽기
    const cardBottom = stageRows[k + 1] ? Math.min(next - sh * 4, st.y1 + sh * 10) : Math.min(page.height - 2, st.y1 + sh * 10);
    const digits = page.words.filter((w) => /^\d{1,2}$/.test(w.text) && w.y0 > st.y1 && w.y1 < cardBottom && w.x0 > W * 0.25 && w.x1 < W * 0.8)
      .sort((a, b) => a.y0 - b.y0);
    let scores = null;
    for (const d0 of digits) {
      const pair = digits.filter((w) => Math.abs((w.y0 + w.y1) / 2 - (d0.y0 + d0.y1) / 2) < sh).sort((a, b) => a.x0 - b.x0);
      if (pair.length >= 2) { scores = parseScores(pair.map((w) => w.text).join(' ')); break; }
    }
    if (!scores) {
      const sc = await ocr({ left: Math.round(W * 0.3), top: Math.round(st.y1 + sh * 0.8), width: Math.round(W * 0.4), height: Math.round(sh * 3.6) },
        { psm: 7, whitelist: '0123456789 ' });
      scores = parseScores(sc.words.map((w) => w.text).join(' '));
    }
    // 양쪽 칸을 따로 읽기: 첫 줄 = 클럽, 그 아래 = 이름
    const sideTop = Math.round(st.y1 + sh * 0.3);
    const sideH = Math.round(cardBottom - sideTop);
    const sideOf = async (x0f, x1f) => {
      const r = await ocr({ left: Math.round(W * x0f), top: sideTop, width: Math.round(W * (x1f - x0f)), height: sideH }, { psm: 6 });
      const ws = r.words.filter((w) => isWord(w.text) && w.text !== venueGuess).sort((a, b) => a.y0 - b.y0);
      const lines = [];
      for (const w of ws) {
        const L = lines.find((l) => Math.abs(l.yc - (w.y0 + w.y1) / 2) < 16);
        if (L) L.words.push(w); else lines.push({ yc: (w.y0 + w.y1) / 2, words: [w] });
      }
      // 이름 줄은 촘촘하게 이어져요. 큰 틈이 생기면 거기서 끝 (다음 카드의 장소 꼬리표 등)
      const kept = [];
      for (const l of lines) {
        if (kept.length >= 2 && l.yc - kept[kept.length - 1].yc > sh * 2) break;
        kept.push(l);
      }
      const clubWords = kept[0] ? kept[0].words.sort((a, b) => a.x0 - b.x0) : [];
      const hangul = clubWords.filter((w) => /[가-힣]/.test(w.text));
      const club = cleanClub(joinWords(hangul.length ? hangul : clubWords));
      const names = kept.slice(1).map((l) => joinWords(l.words.sort((a, b) => a.x0 - b.x0))).filter((t) => t.length >= 2 && t !== venueGuess);
      return { club, names };
    };
    const L = await sideOf(0.02, 0.36);
    const R = await sideOf(0.64, 0.98);
    if (!scores) continue;
    matches.push({
      time: timeRow ? r0(timeRow.text.match(/\d{1,2}:\d{2}/)) : null,
      court_game: courtRow ? squash(courtRow.text).replace(/[^0-9코트경기]/g, '') : null,
      stage: info.stage,
      left: { club: L.club || null, names: L.names, scores: [scores[0]] },
      right: { club: R.club || null, names: R.names, scores: [scores[1]] },
    });
  }
  // 급수 · 나이: 카드마다 같은 글자가 반복되니 여러 카드의 다수결을 먼저 믿어요
  const grade = majority(grades) || eventInfo?.grade;
  return {
    tournament: { name, cut: false, date, host, venue },
    player_label,
    division: { event: '혼복', ages: majority(ageList) || eventInfo?.ages || null, grade: grade || null, final_rank },
    matches,
  };
}

// 장소가 아닌 꼬리표
const NOT_VENUE = /^(개인전|단체전|승급대회|경기종료|경기중|대기|진행중|예정)$/;

/** 낱자 여러 개를 붙이기: "서 울 시 배 드 민 턴 협회" → "서울시배드민턴 협회" */
export function mergeSingles(tokens) {
  const out = [];
  for (const raw of tokens) {
    const t = String(raw).trim();
    if (!t) continue;
    const prev = out[out.length - 1];
    if (prev && /^[가-힣]$/.test(t) && /[가-힣]$/.test(prev.text) && prev.single) { prev.text += t; continue; }
    out.push({ text: t, single: /^[가-힣]$/.test(t) });
  }
  return out.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
}

/** 최종순위 글자 → "우승" · "준우승" · "N위" · "미입상" */
export function parseRank(text) {
  const s = String(text || '');
  const after = s.includes('순위') ? s.slice(s.indexOf('순위') + 2) : s.replace(/^.*?(최\s*종)/, '');
  const t = after.replace(/\s+/g, '');
  if (/미입상/.test(t)) return '미입상';
  if (/준우승/.test(t)) return '준우승';
  if (/우승/.test(t)) return '우승';
  const m = t.match(/([1-8])위/) || t.match(/([1-4])[9우의외]/) || t.match(/[:：>]\D*([1-4])(?!\d)/);
  return m ? `${m[1]}위` : null;
}

/** 쓸모 있는 낱말만 (기호 · 낱자모 · 영문 한 글자 빼기) */
function isWord(t) {
  const s = String(t || '').replace(/[^가-힣A-Za-z0-9\-]/g, '');
  if (!s) return false;
  if (/^[ㄱ-ㅎㅏ-ㅣ]+$/.test(t)) return false;
  if (/^[A-Za-z]$/.test(s)) return false;
  return /[가-힣]/.test(s) || /[A-Za-z]{2,}/.test(s) || /^[A-Za-z0-9-]{2,}$/.test(s);
}
/** 한 줄 낱말 붙이기: 한글 조각은 붙이고("뉴 민스" → "뉴민스"), 영문은 띄어 쓰기 */
function joinWords(ws) {
  let out = '';
  for (const w of ws) {
    const t = w.text.replace(/[^가-힣A-Za-z0-9\-]/g, '');
    if (!t) continue;
    out += out && !(/[가-힣]$/.test(out) && /^[가-힣]/.test(t)) ? ' ' + t : t;
  }
  return out;
}
function r0(m) { return m ? m[0] : null; }
function majority(list) {
  const c = {};
  for (const x of list) if (x) c[x] = (c[x] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

/** 여러 장: 각각 읽고 합치기 (겹친 경기는 fromReading 이 빼요) */
export async function readByOcr(ocrs, ourNames = []) {
  const parts = [];
  for (const ocr of ocrs) parts.push(await readOneByOcr(ocr, ourNames));
  const pick = (f) => parts.map(f).find((v) => v) || null;
  return {
    tournament: { name: pick((p) => p.tournament.name), cut: false, date: pick((p) => p.tournament.date), host: pick((p) => p.tournament.host), venue: pick((p) => p.tournament.venue) },
    player_label: pick((p) => p.player_label),
    division: { event: '혼복', ages: pick((p) => p.division.ages), grade: pick((p) => p.division.grade), final_rank: pick((p) => p.division.final_rank) },
    matches: parts.flatMap((p) => p.matches),
    free: true,
  };
}
