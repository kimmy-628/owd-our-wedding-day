// 무료 스크린샷 읽기 — 브라우저용: Tesseract.js(무료 글자 인식)를 처음 쓸 때만 내려받아요.
// 사진은 폰 밖으로 나가지 않아요. 글자 인식 프로그램과 한글·영문 데이터(10MB 안팎)만 인터넷에서 받아요.
import { readByOcr } from './ocr-read.js';

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let loading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!loading) {
    loading = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = TESSERACT_URL; s.async = true;
      s.onload = () => (window.Tesseract ? ok(window.Tesseract) : no(new Error('글자 인식 프로그램을 불러오지 못했어요')));
      s.onerror = () => { loading = null; no(new Error('글자 인식 프로그램을 받지 못했어요. 인터넷 연결을 확인해 주세요')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

/** 흑백 → 이진화(밝은 배경은 흰색, 글자는 검정) → 확대. 테스트(ocr_helper.py)와 같은 처리 */
function prep(bmp, rect) {
  const area = rect.width * rect.height;
  const scale = area > 400_000 ? 1.5 : 2.0;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(rect.width * scale)); c.height = Math.max(1, Math.round(rect.height * scale));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, rect.left, rect.top, rect.width, rect.height, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const b = v < 175 ? 0 : 255;
    p[i] = p[i + 1] = p[i + 2] = b;
  }
  g.putImageData(img, 0, 0);
  return { canvas: c, scale };
}

function wordsOf(data) {
  if (Array.isArray(data.words) && data.words.length) return data.words;
  const out = [];
  for (const b of data.blocks || []) for (const pa of b.paragraphs || []) for (const l of pa.lines || []) out.push(...(l.words || []));
  return out;
}

/** files(File[]) → AI 읽기와 같은 모양의 JSON. onStep(글자) 로 진행 상황 */
export async function readScreenshotsFree(files, ourNames = [], onStep = () => {}) {
  onStep('글자 인식 준비 중… (처음 한 번은 데이터를 받느라 30초쯤 걸려요)');
  const T = await loadTesseract();
  const worker = await T.createWorker('kor+eng', 1);
  try {
    const ocrs = [];
    for (const [n, f] of files.entries()) {
      const bmp = await createImageBitmap(f);
      ocrs.push(async (rect, { psm, whitelist = '' }) => {
        const r = rect ? {
          left: Math.max(0, rect.left), top: Math.max(0, rect.top),
          width: Math.min(rect.width, bmp.width - Math.max(0, rect.left)), height: Math.min(rect.height, bmp.height - Math.max(0, rect.top)),
        } : { left: 0, top: 0, width: bmp.width, height: bmp.height };
        if (r.width < 4 || r.height < 4) return { width: bmp.width, height: bmp.height, words: [] };
        if (!rect) onStep(`${n + 1}번째 사진 읽는 중…`);
        const { canvas, scale } = prep(bmp, r);
        await worker.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: whitelist });
        const { data } = await worker.recognize(canvas);
        const words = wordsOf(data).filter((w) => w.text && w.text.trim()).map((w) => ({
          text: w.text.trim(),
          x0: Math.round(r.left + w.bbox.x0 / scale), y0: Math.round(r.top + w.bbox.y0 / scale),
          x1: Math.round(r.left + w.bbox.x1 / scale), y1: Math.round(r.top + w.bbox.y1 / scale),
        }));
        return { width: bmp.width, height: bmp.height, words };
      });
    }
    return await readByOcr(ocrs, ourNames);
  } finally {
    await worker.terminate().catch(() => {});
  }
}
