// 돈 계산 도우미 — 모든 금액은 "원 단위 정수"로만 다룬다. 소수·문자열 계산 금지.

export const MAX_AMOUNT = 9_999_999_999;          // 한 건 최대 99억 9999만 9999원 (DB 와 같음)
export const MAX_GOAL = 99_999_999_999;           // 목표·출발 금액 최대

export function assertWon(n) {
  if (!Number.isSafeInteger(n)) throw new TypeError(`금액이 정수가 아니에요: ${n}`);
  return n;
}

/** 48000 → "48,000" */
export function formatNumber(n) {
  assertWon(n);
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 48000 → "48,000원" */
export function formatWon(n) {
  return formatNumber(n) + '원';
}

/** 24000000 → "2,400만 원", 24003400 → "2,400만 3,400원", 5000 → "5,000원". 반올림하지 않는다. */
export function formatMan(n) {
  assertWon(n);
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const man = Math.floor(a / 10000);
  const rest = a % 10000;
  if (man === 0) return sign + formatWon(rest);
  return sign + formatNumber(man) + '만' + (rest ? ' ' + formatWon(rest) : ' 원');
}

/**
 * 결혼 자금용 백만 원 단위: 24,000,000 → "24백만 원", 24,100,000 → "24.1백만 원",
 * 1억 이상 → "1억 2,400만 원", 100만 원 아래 → "50만 원".
 * 줄이면서 버려지는 금액이 있으면 앞에 "약"을 붙여요 (몰래 반올림하지 않음).
 */
export function formatBaek(n) {
  assertWon(n);
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a < 1_000_000) return sign + formatMan(a);
  if (a >= 100_000_000) {
    const eok = Math.floor(a / 100_000_000);
    const man = Math.floor((a % 100_000_000) / 10_000);
    const cut = a % 10_000;
    return (cut ? '약 ' : '') + sign + `${formatNumber(eok)}억` + (man ? ` ${formatNumber(man)}만` : '') + ' 원';
  }
  const tenths = Math.floor(a / 100_000);            // 0.1백만 = 10만 원 단위
  const cut = a % 100_000;
  const body = tenths % 10 ? `${Math.floor(tenths / 10)}.${tenths % 10}` : String(tenths / 10);
  return (cut ? '약 ' : '') + sign + body + '백만 원';
}

/** "48,000원" / " 48 000 " / "48000" → 48000. 숫자가 아니거나 범위 밖이면 null */
export function parseWon(text, max = MAX_AMOUNT) {
  if (text == null) return null;
  const s = String(text).replace(/[\s,원]/g, '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n > max) return null;
  return n;
}

/** 금액 키패드: 현재 값에 키를 눌렀을 때의 새 값. 최대를 넘으면 그대로 둔다 */
export function pressKey(current, key, max = MAX_AMOUNT) {
  assertWon(current);
  if (key === 'back') return Math.floor(current / 10);
  if (key === 'clear') return 0;
  if (!/^(\d|00)$/.test(key)) return current;
  if (current === 0 && (key === '0' || key === '00')) return 0;
  const next = Number(String(current) + key);
  return next > max ? current : next;
}

/** 정수 합계. 하나라도 정수가 아니면 바로 에러 (조용히 틀리지 않게) */
export function sumWon(list, pick = (x) => x) {
  let total = 0;
  for (const item of list) total += assertWon(pick(item));
  return assertWon(total);
}

/** 비율(%)을 내림으로. 34.99% → 34 (달성률을 부풀리지 않음). 전체가 0 이면 null */
export function percentFloor(part, whole) {
  assertWon(part); assertWon(whole);
  if (whole <= 0) return null;
  return Math.floor((part * 100) / whole);
}

/** 여러 몫을 정수 %로 나누되 합이 꼭 100 이 되게 (큰 나머지 순으로 1%씩 보탬). 57%+42%=99% 같은 일이 없게 */
export function splitPercent(values) {
  values.forEach(assertWon);
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return values.map(() => 0);
  const raw = values.map((v) => (v * 100) / total);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k][1]] += 1;
  return out;
}

/** 나눗셈 올림 (매달 필요한 금액은 올려야 목표에 닿는다) */
export function ceilDiv(a, b) {
  assertWon(a); assertWon(b);
  if (b <= 0) throw new RangeError('0 이하로 나눌 수 없어요');
  return Math.floor((a + b - 1) / b);
}
