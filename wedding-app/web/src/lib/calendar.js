// 함께 보는 캘린더: 달력 칸 만들기 · 날짜별 일정 · 입력 확인
import { isDate, addDays, daysBetween } from './dates.js';

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_SPAN = 31;

/** 'YYYY-MM' → 일요일부터 시작하는 주 단위 칸 (앞뒤 달 날짜 포함, 4~6주) */
export function monthGrid(key) {
  const first = `${key}-01`;
  const [y, m] = key.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = addDays(first, -dow);
  const weeks = Math.ceil((dow + days) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, w * 7 + i);
    return { date, inMonth: date.slice(0, 7) === key };
  }));
}

/** 일정 확인 — 맞으면 다듬은 값을, 틀리면 Error(한국어 문구) */
export function checkEvent(e, memberIds) {
  const title = String(e.title || '').trim();
  if (title.length < 1 || title.length > 40) throw new Error('일정 이름을 1~40자로 적어 주세요');
  if (e.who !== 'both' && !memberIds.includes(e.who)) throw new Error('누구 일정인지 골라 주세요');
  if (!isDate(e.start_date)) throw new Error('날짜를 골라 주세요');
  const end = e.end_date || e.start_date;
  if (!isDate(end) || end < e.start_date) throw new Error('끝나는 날은 시작하는 날과 같거나 뒤여야 해요');
  if (daysBetween(e.start_date, end) > MAX_SPAN) throw new Error(`일정은 최대 ${MAX_SPAN + 1}일까지 이어서 잡을 수 있어요`);
  const at_time = e.at_time ? String(e.at_time) : null;
  if (at_time && !TIME_RE.test(at_time)) throw new Error('시간을 확인해 주세요');
  const memo = String(e.memo || '').trim();
  if (memo.length > 100) throw new Error('메모는 100자까지예요');
  return { title, who: e.who, start_date: e.start_date, end_date: end, at_time, memo };
}

/** 그날 걸친 일정 + 대회 (시간 없는 것 먼저 → 시간순) */
export function itemsOn(date, events, tournaments = []) {
  const ev = events.filter((e) => e.start_date <= date && date <= e.end_date)
    .map((e) => ({ kind: 'event', id: e.id, title: e.title, who: e.who, at_time: e.at_time, multi: e.start_date !== e.end_date, row: e }));
  const tr = tournaments.filter((t) => t.start_date <= date && date <= (t.end_date || t.start_date))
    .map((t) => ({ kind: 'tourney', id: t.id, title: t.name, who: 'both', at_time: null, multi: false, row: t }));
  return [...tr, ...ev].sort((a, b) => (a.at_time || '') < (b.at_time || '') ? -1 : (a.at_time || '') > (b.at_time || '') ? 1 : 0);
}

/** 오늘부터 n일 안의 일정 (진행 중인 것 포함), 가까운 순 */
export function upcomingEvents(events, todayStr, n = 7) {
  const last = addDays(todayStr, n);
  return events.filter((e) => e.end_date >= todayStr && e.start_date <= last)
    .sort((a, b) => (a.start_date + (a.at_time || '')).localeCompare(b.start_date + (b.at_time || '')));
}
