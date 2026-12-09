// 체험 모드 사진 보관: 브라우저 IndexedDB (안 되면 이 탭 메모리)
const DB = 'owd-demo-photos', STORE = 'blobs';
const mem = new Map();
let opening = null;
function open() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!opening) {
    opening = new Promise((ok) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => ok(null);
      } catch { ok(null); }
    });
  }
  return opening;
}
function run(db, mode, op) {
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode);
    const req = op(t.objectStore(STORE));
    t.oncomplete = () => ok(req ? req.result : undefined);
    t.onerror = () => no(t.error);
    t.onabort = () => no(t.error);
  });
}
export const blobStore = {
  async put(key, blob) { const db = await open(); if (!db) { mem.set(key, blob); return; } await run(db, 'readwrite', (s) => s.put(blob, key)); },
  async get(key) { const db = await open(); if (!db) return mem.get(key); return run(db, 'readonly', (s) => s.get(key)); },
  async del(key) { mem.delete(key); const db = await open(); if (db) await run(db, 'readwrite', (s) => s.delete(key)); },
  async clear() { mem.clear(); const db = await open(); if (db) await run(db, 'readwrite', (s) => s.clear()); },
};
