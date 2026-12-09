// 앨범 사진: 올리기 전에 폰에서 크기를 줄이고(큰 사진 1600px · 작은 그림 480px), 달별로 묶어요
export const MAX_PICK = 10;          // 한 번에 고를 수 있는 사진
export const FULL_SIDE = 1600;
export const THUMB_SIDE = 480;

export const thumbPath = (path) => String(path).replace(/\.jpg$/, '_t.jpg');

/** 사진 목록 → [{ key:'2026-12', label:'2026년 12월', items:[…] }] (최근 달 먼저, 달 안에서는 최근 사진 먼저) */
export function groupByMonth(photos) {
  const by = new Map();
  for (const p of [...photos].sort((a, b) => (sortKey(b) < sortKey(a) ? -1 : 1))) {
    const k = (p.taken_on || p.created_at || '').slice(0, 7);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(p);
  }
  return [...by.entries()].map(([key, items]) => ({ key, label: key ? `${Number(key.slice(0, 4))}년 ${Number(key.slice(5, 7))}월` : '날짜 없음', items }));
}
const sortKey = (p) => `${p.taken_on || (p.created_at || '').slice(0, 10)}|${p.created_at || ''}`;

/** 브라우저: 사진 파일 → 줄인 큰 사진 · 작은 그림 (JPEG) */
export async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
  const draw = async (side, q) => {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // 투명 PNG → 흰 배경
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
    if (!blob) throw new Error('사진을 줄이지 못했어요');
    return { blob, width: c.width, height: c.height };
  };
  const full = await draw(FULL_SIDE, 0.82);
  const thumb = await draw(THUMB_SIDE, 0.75);
  return { full: full.blob, thumb: thumb.blob, width: full.width, height: full.height };
}
