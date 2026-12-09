// 앱 껍데기(화면 파일)만 저장해 두고, 돈 기록은 항상 서버에서 새로 받는다.
// 파일을 고쳐 배포할 때마다 VERSION 을 올리면 폰의 앱도 새 버전으로 바뀐다.
const VERSION = 'owd-v2.8.0';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './src/styles.css', './src/app.js', './src/config.js',
  './src/lib/money.js', './src/lib/dates.js', './src/lib/savings.js', './src/lib/ledger.js',
  './src/lib/safe-storage.js', './src/data/errors.js', './src/data/local-store.js', './src/data/supabase-store.js',
  './src/ui/html.js', './src/ui/views.js', './src/ui/owd-views.js', './src/ui/sheets.js', './src/ui/toast.js', './src/lib/board.js', './src/lib/badminton.js', './src/lib/deposits.js', './src/lib/calendar.js', './src/lib/screenshot.js', './src/lib/invest.js', './src/lib/ocr-read.js', './src/lib/ocr-browser.js', './src/lib/photos.js', './src/data/blob-store.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;   // Supabase 요청은 건드리지 않음
  // 화면 파일: 네트워크 먼저(새 버전 반영), 끊기면 저장해 둔 것
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'))),
  );
});
