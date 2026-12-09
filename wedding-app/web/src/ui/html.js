// 화면에 넣는 모든 글자는 esc() 를 거친다 (메모·이름에 <script> 를 넣어도 글자로만 보이게).
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export function esc(v) {
  return String(v ?? '').replace(/[&<>"'`]/g, (c) => MAP[c]);
}

/** 받침이 있으면 a, 없으면 b — "도윤이 고침" / "민지가 고침" */
export function josa(word, a, b) {
  const ch = String(word || '').trim().slice(-1);
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return a;           // 한글이 아니면 받침 있는 쪽으로
  return code % 28 ? a : b;
}

// 0 = 공간을 만든 사람(민) 노랑, 1 = 초대받은 사람(재민) 파랑
export const PAYER_COLORS = ['#E0A21B', '#4F7DDB'];
export const TOGETHER_COLOR = '#E2657A';

/** 색 코드만 통과 (DB 에도 같은 검사가 있지만 화면에서도 한 번 더) */
export function safeColor(c) {
  return /^#[0-9A-Fa-f]{6}$/.test(c || '') ? c : '#A39A9E';
}
