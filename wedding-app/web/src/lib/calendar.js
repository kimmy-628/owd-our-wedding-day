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

/** 반복: 안 함 · 매일 · 매주 · 2주마다 · 매달 */
export const REPEATS = { none: '반복 안 함', daily: '매일', weekly: '매주', biweekly: '2주마다', monthly: '매달' };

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
  if (at_time && !TIME_RE.test(at_time)) throw new Error('시작 시간을 확인해 주세요');
  const end_time = at_time && e.end_time ? String(e.end_time) : null;
  if (end_time && !TIME_RE.test(end_time)) throw new Error('끝나는 시간을 확인해 주세요');
  if (end_time && end === e.start_date && end_time <= at_time) throw new Error('끝나는 시간은 시작 시간보다 뒤여야 해요');
  const repeat = e.repeat || 'none';
  if (!REPEATS[repeat]) throw new Error('반복을 골라 주세요');
  const repeat_until = repeat !== 'none' && e.repeat_until ? e.repeat_until : null;
  if (repeat_until && (!isDate(repeat_until) || repeat_until < e.start_date)) throw new Error('반복이 끝나는 날은 시작하는 날과 같거나 뒤여야 해요');
  const memo = String(e.memo || '').trim();
  if (memo.length > 100) throw new Error('메모는 100자까지예요');
  return { title, who: e.who, start_date: e.start_date, end_date: end, at_time, end_time, repeat, repeat_until, memo };
}

/** "19:00~21:00" · "19:00" · "하루 종일" */
export function timeLabel(e) {
  if (!e.at_time) return '하루 종일';
  return e.end_time ? `${e.at_time}~${e.end_time}` : e.at_time;
}

function addMonthsKeepDay(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  if (d > last) return null;                                   // 31일 일정은 30일까지인 달엔 건너뛰어요
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 그날 걸친 회차의 {start, end} — 없으면 null. 반복 일정도 회차마다 같은 길이로 */
export function occurrenceOn(e, date) {
  const span = daysBetween(e.start_date, e.end_date || e.start_date);
  const repeat = e.repeat || 'none';
  if (date < e.start_date) return null;
  if (repeat === 'none') return date <= (e.end_date || e.start_date) ? { start: e.start_date, end: e.end_date || e.start_date } : null;
  const fits = (s) => s && s >= e.start_date && (!e.repeat_until || s <= e.repeat_until) && s <= date && date <= addDays(s, span) ? { start: s, end: addDays(s, span) } : null;
  if (repeat === 'daily') {
    for (let k = 0; k <= span; k++) { const o = fits(addDays(date, -k)); if (o) return o; }
    return null;
  }
  if (repeat === 'weekly' || repeat === 'biweekly') {
    const step = repeat === 'weekly' ? 7 : 14;
    for (let n = Math.floor(daysBetween(e.start_date, date) / step); n >= 0; n--) {
      const s = addDays(e.start_date, n * step);
      if (addDays(s, span) < date) break;
      const o = fits(s); if (o) return o;
    }
    return null;
  }
  // 매달: 같은 날짜 (그 날짜가 없는 달은 건너뜀)
  const months = (Number(date.slice(0, 4)) - Number(e.start_date.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(e.start_date.slice(5, 7));
  for (let n = months; n >= Math.max(0, months - 2); n--) { const o = fits(addMonthsKeepDay(e.start_date, n)); if (o) return o; }
  return null;
}

/** 그날 걸친 일정 + 대회 (시간 없는 것 먼저 → 시간순). 반복 일정은 그 회차로 */
export function itemsOn(date, events, tournaments = []) {
  const ev = events.map((e) => [e, occurrenceOn(e, date)]).filter(([, o]) => o)
    .map(([e, o]) => ({ kind: 'event', id: e.id, title: e.title, who: e.who, at_time: e.at_time, multi: o.start !== o.end, start: o.start, end: o.end, row: e }));
  const tr = tournaments.filter((t) => t.start_date <= date && date <= (t.end_date || t.start_date))
    .map((t) => ({ kind: 'tourney', id: t.id, title: t.name, who: 'both', at_time: null, multi: false, row: t }));
  return [...tr, ...ev].sort((a, b) => (a.at_time || '') < (b.at_time || '') ? -1 : (a.at_time || '') > (b.at_time || '') ? 1 : 0);
}

/** 오늘부터 n일 안의 일정 (진행 중인 것 포함), 가까운 순. 반복 일정은 가장 가까운 회차 하나 */
export function upcomingEvents(events, todayStr, n = 7) {
  const out = [];
  for (const e of events) {
    for (let k = 0; k <= n; k++) {
      const o = occurrenceOn(e, addDays(todayStr, k));
      if (o) { out.push({ ...e, start_date: o.start, end_date: o.end }); break; }
    }
  }
  return out.sort((a, b) => (a.start_date + (a.at_time || '')).localeCompare(b.start_date + (b.at_time || '')));
}
