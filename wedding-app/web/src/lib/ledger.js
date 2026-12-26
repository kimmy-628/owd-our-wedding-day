// 가계부 요약 — 화면에 보이는 목록과 같은 데이터로, 정수로만 합계를 낸다.
import { sumWon } from './money.js';
import { weekStart, addDays, today } from './dates.js';

export const TOGETHER = 'together';

/** 한 달 치 기록 → 합계, 누가 냈나, 분류별, 날짜별 묶음 */
export function summarizeMonth(transactions, categoryFilter = null) {
  const live = transactions.filter((t) => !t.deleted_at);
  const expenses = live.filter((t) => t.kind === 'expense');
  const incomes = live.filter((t) => t.kind === 'income');

  const byPayer = {};
  for (const t of expenses) byPayer[t.paid_by] = (byPayer[t.paid_by] || 0) + t.amount;

  const catMap = new Map();
  for (const t of expenses) catMap.set(t.category_id, (catMap.get(t.category_id) || 0) + t.amount);
  const byCategory = [...catMap.entries()].map(([category_id, amount]) => ({ category_id, amount }))
    .sort((a, b) => b.amount - a.amount);

  const shown = categoryFilter ? live.filter((t) => t.category_id === categoryFilter) : live;
  const dayMap = new Map();
  for (const t of shown) {
    if (!dayMap.has(t.spent_on)) dayMap.set(t.spent_on, []);
    dayMap.get(t.spent_on).push(t);
  }
  const days = [...dayMap.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, items]) => ({
      date,
      items: items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
      net: sumWon(items, (t) => (t.kind === 'income' ? t.amount : -t.amount)),
    }));

  return {
    expense: sumWon(expenses, (t) => t.amount),
    income: sumWon(incomes, (t) => t.amount),
    byPayer, byCategory, days, count: live.length,
  };
}

/** 이번 주(월~일, 한국 시간) 누가 몇 번 기록했나 — "기록한 날" 기준 */
export function weeklyCounts(transactions, todayStr) {
  const from = weekStart(todayStr);
  const to = addDays(from, 6);
  const counts = {};
  for (const t of transactions) {
    if (t.deleted_at) continue;
    const day = t.created_at ? today(new Date(t.created_at)) : t.spent_on;
    if (day < from || day > to) continue;
    counts[t.created_by] = (counts[t.created_by] || 0) + 1;
  }
  return counts;
}

/** "○○이 고침" 표시는 고친 뒤 하루(24시간) 동안만 */
export const EDIT_NOTE_MS = 24 * 60 * 60 * 1000;
export function recentlyEditedBy(t, now = Date.now()) {
  if (!t.updated_by || t.updated_by === t.created_by || !t.updated_at) return null;
  const at = Date.parse(t.updated_at);
  return Number.isFinite(at) && now - at < EDIT_NOTE_MS ? t.updated_by : null;
}

/** 가계부 달력: 날짜별 지출·수입 합계 { 'YYYY-MM-DD': { expense, income } } (분류 거르기 반영) */
export function dailyTotals(days) {
  const out = {};
  for (const d of days) {
    out[d.date] = {
      expense: sumWon(d.items.filter((t) => t.kind === 'expense'), (t) => t.amount),
      income: sumWon(d.items.filter((t) => t.kind === 'income'), (t) => t.amount),
    };
  }
  return out;
}

/** 달력 칸에 들어가는 짧은 금액: 8,000 · 3.4만 · 12만 · 120만 */
export function shortWon(n) {
  if (n < 10000) return n.toLocaleString('ko-KR');
  const man = n / 10000;
  if (man < 100) return `${(Math.floor(man * 10) / 10).toString()}만`;
  return `${Math.floor(man).toLocaleString('ko-KR')}만`;
}
