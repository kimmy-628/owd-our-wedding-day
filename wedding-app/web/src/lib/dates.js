// 날짜 도우미 — 날짜는 'YYYY-MM-DD' 문자열(시간 없음)로만 다루고,
// "오늘"은 항상 한국 시간(Asia/Seoul) 기준으로 정한다. 폰이 해외 시간대여도 D-DAY 가 흔들리지 않게.

export const TZ = 'Asia/Seoul';
const WEEK = '일월화수목금토';

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function utc(s) {
  if (!isDate(s)) throw new RangeError(`날짜 형식이 아니에요: ${s}`);
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 지금 한국 날짜. now 를 넣으면 그 순간 기준 (테스트용) */
export function today(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** b - a (일) */
export function daysBetween(a, b) {
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

export function addDays(s, n) {
  return fromUtc(utc(s) + n * 86_400_000);
}

/** 결혼일까지: D-705, 당일 D-DAY, 지나면 D+3 */
export function dday(target, todayStr) {
  const n = daysBetween(todayStr, target);
  return { n, label: n > 0 ? `D-${n.toLocaleString('ko-KR')}` : n === 0 ? 'D-DAY' : `D+${(-n).toLocaleString('ko-KR')}` };
}

/** 만난 지 며칠: 만난 날이 1일째. 미래 날짜면 null */
export function daysTogether(anniversary, todayStr) {
  const n = daysBetween(anniversary, todayStr);
  return n < 0 ? null : n + 1;
}

export function weekday(s) {
  return WEEK[new Date(utc(s)).getUTCDay()];
}

/** '2028-11-11' → '2028년 11월 11일 (토)' */
export function longDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일 (${weekday(s)})`;
}

/** '2026-12-06' → '12월 6일 (토)' */
export function shortDate(s) {
  const [, m, d] = s.split('-').map(Number);
  return `${m}월 ${d}일 (${weekday(s)})`;
}

// ── 달(month) ── 'YYYY-MM'
export function monthOf(s) { return s.slice(0, 7); }

export function monthIndex(key) {
  const [y, m] = key.split('-').map(Number);
  return y * 12 + (m - 1);
}

export function addMonths(key, n) {
  const i = monthIndex(key) + n;
  const y = Math.floor(i / 12);
  const m = (i % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function monthsBetween(fromKey, toKey) {
  return monthIndex(toKey) - monthIndex(fromKey);
}

/** 그 달의 첫날과 마지막 날 (윤년 2월 29일 포함) */
export function monthRange(key) {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${key}-01`, `${key}-${String(last).padStart(2, '0')}`];
}

export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return `${y}년 ${m}월`;
}

/** 그 날짜가 속한 주의 월요일 */
export function weekStart(s) {
  const day = new Date(utc(s)).getUTCDay();      // 0=일
  return addDays(s, -((day + 6) % 7));
}
