// 브라우저 저장소(localStorage / sessionStorage)가 막혀 있어도(사생활 보호 모드, 일부 앱 안 브라우저)
// 앱이 죽지 않게: 쓸 수 있으면 그대로 쓰고, 못 쓰면 이번 실행 동안만 메모리에 둔다.
export function safeStorage(kind) {
  let real = null;
  try {
    real = globalThis[kind];
    const probe = '__wedding_probe__';
    real.setItem(probe, '1');
    real.removeItem(probe);
  } catch {
    real = null;
  }
  const mem = new Map();
  return {
    persistent: Boolean(real),
    getItem(k) { try { return real ? real.getItem(k) : (mem.has(k) ? mem.get(k) : null); } catch { return mem.has(k) ? mem.get(k) : null; } },
    setItem(k, v) { try { if (real) { real.setItem(k, String(v)); return; } } catch { /* 가득 찼거나 막힘 → 메모리 */ } mem.set(k, String(v)); },
    removeItem(k) { try { if (real) real.removeItem(k); } catch { /* 무시 */ } mem.delete(k); },
  };
}

export const local = safeStorage('localStorage');
export const tab = safeStorage('sessionStorage');
