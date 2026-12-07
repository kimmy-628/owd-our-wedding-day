// 정기적금 · 예금 — 만기 이자와 남은 날 계산 (단리, 예상치)
// 돈계산 검사관 원칙: 이율은 "베이시스 포인트"(3.5% = 350) 정수로, 계산은 BigInt 로 → 소수 오차 없음.
//   예금 이자  = 원금 × 연이율 × 예치일수 / 365
//   적금 이자  = 월 납입액 × 연이율 / 12 × n(n+1)/2   (n = 납입 개월 수, 매달 같은 날 넣는다고 가정)
//   세금       = 이자 × 15.4% (일반과세: 이자소득세 14% + 지방소득세 1.4%) — 비과세면 0
// 실제 은행 금액은 반올림·우대금리·중도 납입 방식에 따라 조금 다를 수 있어요 → 화면에 "예상" 으로 표시.
import { daysBetween } from './dates.js';

export const KINDS = { installment: '정기적금', deposit: '예금' };
export const TAX = { normal: { label: '일반과세 15.4%', permille: 154 }, free: { label: '비과세', permille: 0 } };
export const MAX_RATE_BP = 2000;   // 연 20% 까지

/** "3.5" · "3.50%" · "4" → 350 · 350 · 400. 소수 둘째 자리까지 */
export function parseRate(text) {
  const s = String(text ?? '').replace(/[%\s]/g, '');
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error('연 이율을 숫자로 적어 주세요 (예: 3.5)');
  const bp = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0') || 0);
  if (bp <= 0 || bp > MAX_RATE_BP) throw new Error('연 이율은 0.01% ~ 20% 사이로 적어 주세요');
  return bp;
}

export function formatRate(bp) {
  const whole = Math.floor(bp / 100);
  const frac = String(bp % 100).padStart(2, '0').replace(/0+$/, '');
  return `${whole}${frac ? '.' + frac : ''}%`;
}

/** 가입일 ~ 만기일 개월 수 (같은 날짜 기준, 모자라면 한 달 덜) */
export function termMonths(start, end) {
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

/** 가입일에서 n개월 뒤 날짜 (말일 보정: 1/31 + 1개월 → 2/28 또는 2/29) */
export function addMonthsToDate(start, n) {
  const [y, m, d] = start.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

const big = (n) => BigInt(n);
const num = (b) => {
  const n = Number(b);
  if (!Number.isSafeInteger(n)) throw new RangeError('금액이 너무 커요');
  return n;
};

/**
 * @param p { kind, amount, rate_bp, start_date, maturity_date, tax }
 *          amount = 적금이면 월 납입액, 예금이면 맡긴 원금
 */
export function computeProduct(p, todayStr) {
  const days = daysBetween(p.start_date, p.maturity_date);
  const taxPm = (TAX[p.tax] || TAX.normal).permille;
  let principal; let gross; let months = null; let paid;
  if (p.kind === 'installment') {
    months = Math.max(1, termMonths(p.start_date, p.maturity_date));
    principal = p.amount * months;
    gross = num((big(p.amount) * big(p.rate_bp) * big(months) * big(months + 1)) / big(2 * 12 * 10000));
    const sofar = todayStr < p.start_date ? 0 : Math.min(months, termMonths(p.start_date, todayStr) + 1);
    paid = p.amount * sofar;
  } else {
    principal = p.amount;
    gross = num((big(p.amount) * big(p.rate_bp) * big(days)) / big(365 * 10000));
    paid = todayStr < p.start_date ? 0 : p.amount;
  }
  const tax = Math.floor((gross * taxPm) / 1000);
  const net = gross - tax;
  const daysLeft = daysBetween(todayStr, p.maturity_date);
  const elapsed = Math.min(Math.max(daysBetween(p.start_date, todayStr), 0), days);
  return {
    days, months, principal, paid, gross, tax, net, total: principal + net,
    daysLeft, matured: daysLeft <= 0, progress: days > 0 ? Math.floor((elapsed * 100) / days) : 100,
  };
}

/** 여러 상품 요약: 만기 때 받을 돈(세후) 합계, 가장 가까운 만기 */
export function summarizeProducts(products, todayStr) {
  const live = products.filter((p) => !p.deleted_at);
  const rows = live.map((p) => ({ p, c: computeProduct(p, todayStr) }));
  const upcoming = rows.filter((r) => !r.c.matured).sort((a, b) => a.c.daysLeft - b.c.daysLeft);
  return {
    rows: rows.sort((a, b) => (a.p.maturity_date < b.p.maturity_date ? -1 : 1)),
    total: rows.reduce((a, r) => a + r.c.total, 0),
    net: rows.reduce((a, r) => a + r.c.net, 0),
    paid: rows.reduce((a, r) => a + r.c.paid, 0),
    next: upcoming[0] || null,
  };
}
