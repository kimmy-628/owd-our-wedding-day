// 저축 목표 계산 — 데이터분석가 계산식 (docs/01-기획서.md F4) 그대로.
import { sumWon, percentFloor, ceilDiv, assertWon } from './money.js';
import { monthOf, addMonths, monthsBetween, monthIndex } from './dates.js';

/**
 * @param goal     { target_amount, target_date|null, start_amount } | null
 * @param entries  [{ amount, saved_on, saved_by, deleted_at }]
 * @param today    'YYYY-MM-DD' (한국 날짜)
 * @param fallbackDate 목표 날짜가 비었을 때 쓸 결혼 날짜
 */
export function computeSavings({ goal, entries, today, fallbackDate = null }) {
  const live = entries.filter((e) => !e.deleted_at);
  const thisMonth = monthOf(today);

  // 달마다 모은 돈 (최근 6개월, 이번 달 포함)
  const byMonth = new Map();
  for (const e of live) byMonth.set(monthOf(e.saved_on), (byMonth.get(monthOf(e.saved_on)) || 0) + assertWon(e.amount));
  const monthly = [];
  for (let i = 5; i >= 0; i--) {
    const key = addMonths(thisMonth, -i);
    monthly.push({ month: key, amount: byMonth.get(key) || 0, current: i === 0 });
  }

  // 누가 얼마 모았나 (출발 금액은 누구 것인지 모르니 빼고 계산)
  const contributions = {};
  for (const e of live) contributions[e.saved_by] = (contributions[e.saved_by] || 0) + e.amount;
  const contributed = sumWon(Object.values(contributions));

  // 최근 3개월 평균: 이번 달은 아직 안 끝났으니 빼고, 첫 기록 이전 달도 빼고 (0으로 끌어내리지 않게)
  const firstMonth = live.length ? live.map((e) => monthOf(e.saved_on)).sort()[0] : null;
  const complete = [];
  for (let i = 1; i <= 3; i++) {
    const key = addMonths(thisMonth, -i);
    if (firstMonth && monthIndex(key) >= monthIndex(firstMonth)) complete.push(byMonth.get(key) || 0);
  }
  const recentAvg = complete.length ? Math.floor(sumWon(complete) / complete.length) : null;

  if (!goal) {
    return { hasGoal: false, monthly, contributions, contributed, recentAvg, recentMonths: complete.length };
  }

  const target = assertWon(goal.target_amount);
  const saved = assertWon(goal.start_amount || 0) + contributed;
  const remaining = Math.max(0, target - saved);
  const percent = percentFloor(saved, target);
  const targetDate = goal.target_date || fallbackDate || null;

  let monthsLeft = null;
  let perMonth = null;
  if (targetDate) {
    monthsLeft = Math.max(0, monthsBetween(thisMonth, monthOf(targetDate)));
    perMonth = remaining === 0 ? 0 : monthsLeft === 0 ? remaining : ceilDiv(remaining, monthsLeft);
  }

  // 지금 속도로 언제 도착하나
  let projectedMonth = null;
  let monthsEarly = null;   // +면 목표보다 빠름, -면 늦음
  if (remaining === 0) {
    projectedMonth = thisMonth;
  } else if (recentAvg && recentAvg > 0) {
    projectedMonth = addMonths(thisMonth, ceilDiv(remaining, recentAvg));
  }
  if (projectedMonth && targetDate) monthsEarly = monthsBetween(projectedMonth, monthOf(targetDate));

  return {
    hasGoal: true, target, saved, remaining, percent, targetDate, monthsLeft, perMonth,
    recentAvg, recentMonths: complete.length, projectedMonth, monthsEarly, done: remaining === 0,
    monthly, contributions, contributed,
  };
}
