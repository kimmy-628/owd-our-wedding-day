// 투자 (주식 · 코인 · 펀드) — 넣은 돈 vs 지금 평가금액. 정수(원)로만 계산
export const INVEST_KINDS = { stock: '주식', coin: '코인', fund: '펀드', etc: '기타' };
export const MAX_INVEST = 9_999_999_999;
export const MAX_VALUE = 99_999_999_999;

/** 손익과 수익률(소수 첫째 자리, 0 쪽으로 버림) */
export function computeInvestment(x) {
  const profit = x.value - x.invested;
  const tenths = Math.trunc((profit * 1000) / x.invested);   // 12.3% → 123
  return { profit, tenths, rate: `${profit < 0 ? '-' : profit > 0 ? '+' : ''}${Math.floor(Math.abs(tenths) / 10)}.${Math.abs(tenths) % 10}%` };
}

export function summarizeInvestments(list) {
  const rows = list.filter((x) => !x.deleted_at).map((x) => ({ x, c: computeInvestment(x) }))
    .sort((a, b) => b.x.value - a.x.value);
  const invested = rows.reduce((a, r) => a + r.x.invested, 0);
  const value = rows.reduce((a, r) => a + r.x.value, 0);
  return { rows, invested, value, ...(invested ? computeInvestment({ invested, value }) : { profit: 0, tenths: 0, rate: '0.0%' }) };
}

/** 입력 확인 — 맞으면 다듬은 값 */
export function checkInvestment(r, memberIds, isDate) {
  const name = String(r.name || '').trim();
  if (!INVEST_KINDS[r.kind]) throw new Error('주식·코인·펀드 중에 골라 주세요');
  if (name.length < 1 || name.length > 20) throw new Error('이름(종목·계좌)을 1~20자로 적어 주세요');
  if (r.owner !== 'both' && !memberIds.includes(r.owner)) throw new Error('누구 것인지 골라 주세요');
  if (!Number.isSafeInteger(r.invested) || r.invested < 1 || r.invested > MAX_INVEST) throw new Error('넣은 돈을 확인해 주세요');
  if (!Number.isSafeInteger(r.value) || r.value < 0 || r.value > MAX_VALUE) throw new Error('지금 평가금액을 확인해 주세요');
  if (!isDate(r.valued_on)) throw new Error('평가금액을 확인한 날을 골라 주세요');
  const memo = String(r.memo || '').trim();
  if (memo.length > 60) throw new Error('메모는 60자까지예요');
  return { kind: r.kind, name, owner: r.owner, invested: r.invested, value: r.value, valued_on: r.valued_on, memo };
}
