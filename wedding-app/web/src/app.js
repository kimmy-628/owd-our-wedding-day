// 앱의 뼈대: 어떤 화면을 보여 줄지 정하고, 데이터를 불러오고, 버튼을 처리한다.
import { CONFIG } from './config.js';
import { READ_PROMPT } from './lib/screenshot.js';
import { readScreenshotsFree } from './lib/ocr-browser.js';
import { LocalStore } from './data/local-store.js';
import { SupabaseStore } from './data/supabase-store.js';
import { AuthError, NetworkError, ConflictError } from './data/errors.js';
import * as V from './ui/views.js';
import { openEntrySheet, openSavingSheet, openAddMenu, openPostSheet, openTournamentSheet, openProductSheet, openCategorySheet, openEventSheet, openInvestSheet, openPhotoViewer } from './ui/sheets.js';
import { shrinkPhoto, groupByMonth, MAX_PICK } from './lib/photos.js';
import * as O from './ui/owd-views.js';
import { toast } from './ui/toast.js';
import { esc } from './ui/html.js';
import { parseWon, formatNumber, MAX_GOAL } from './lib/money.js';
import { today, monthOf, monthRange, addMonths, weekStart, isDate } from './lib/dates.js';
import { local, tab } from './lib/safe-storage.js';

const cloud = Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
const store = cloud
  ? new SupabaseStore({ url: CONFIG.supabaseUrl, anonKey: CONFIG.supabaseAnonKey, storage: local })
  : new LocalStore({ storage: local, tabStorage: tab });
const ROUTES = ['home', 'ledger', 'board', 'all', 'savings', 'badminton', 'settings', 'calendar', 'album'];
const DETAIL = /^(post|tourney)-([A-Za-z0-9-]+)$/;   // #post-<id>, #tourney-<id>

const state = {
  phase: 'loading',          // loading | welcome | login | nospace | invited | app | fatal
  route: 'home',
  param: null,
  boardFilter: null,
  chartStyle: local.getItem('owd-chart-style') === 'pie' ? 'pie' : 'bar',   // 이 폰에서 보는 방식
  ledgerView: local.getItem('owd-ledger-view') === 'calendar' ? 'calendar' : 'list',   // 가계부: 목록 / 달력
  ledgerDay: null,
  theme: local.getItem('owd-theme') || 'rose',
  font: local.getItem('owd-font') || 'system',
  year: null,
  month: monthOf(today()),
  filter: null,
  data: null,
  sig: '',
  offline: false,
  authMode: 'login', authError: '', authInfo: '',
  invited: null,
  goalEditing: false,
  confirmReset: false,
  email: '',
};
const root = document.getElementById('app');

// ── 디자인: 색 테마 · 글꼴 (이 폰에 저장) ──
const FONT_URL = {
  gowun: 'https://fonts.googleapis.com/css2?family=Gowun+Dodum&display=swap',
  jua: 'https://fonts.googleapis.com/css2?family=Jua&display=swap',
  myeongjo: 'https://fonts.googleapis.com/css2?family=Nanum+Myeongjo:wght@400;700;800&display=swap',
};
function applyLook() {
  const html = document.documentElement;
  if (state.theme === 'rose') delete html.dataset.theme; else html.dataset.theme = state.theme;
  if (state.font === 'system') delete html.dataset.font; else html.dataset.font = state.font;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = getComputedStyle(html).getPropertyValue('--rose').trim() || '#E2657A';
  for (const [k, url] of Object.entries(FONT_URL)) {
    if (k !== state.font || document.querySelector(`link[data-font="${k}"]`)) continue;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = url; l.dataset.font = k;
    document.head.appendChild(l);   // 인터넷이 없으면 기본 글꼴로 보임
  }
}
applyLook();
window.__app = { state, store };   // 브라우저 테스트용

// ── 데이터 불러오기 ──
let loading = false;
let again = false;
async function refresh({ force = false } = {}) {
  if (loading) { again = true; return; }
  loading = true;
  try {
    const sess = await store.session();
    if (!sess) return go(cloud ? 'login' : 'welcome');
    state.email = sess.email || '';
    const space = await store.loadSpace();
    if (!space) return go('nospace');
    const t = today();
    const [mFrom, mTo] = monthRange(state.month);
    const [nFrom, nTo] = monthRange(monthOf(t));
    const from = [mFrom, nFrom, weekStart(t)].sort()[0];
    const to = [mTo, nTo].sort()[1];
    const [txs, savings, invite, posts, comments, seen, tournaments, products, retros, events, investments, photos] = await Promise.all([
      store.listTransactions(from, to),
      store.listSavings(),
      space.members.length < 2 ? store.currentInvite() : Promise.resolve(null),
      store.listPosts(), store.listComments(), store.listSeen(), store.listTournaments(), store.listProducts(), store.listRetros(), store.listEvents(), store.listInvestments(), store.listPhotos(),
    ]);
    const data = { space, txs, savings, invite, posts, comments, seen, tournaments, products, retros, events, investments, photos, today: t };
    const sig = JSON.stringify(data);
    const wasOffline = state.offline;
    state.offline = false;
    if (!force && !wasOffline && sig === state.sig && state.phase === 'app') return;
    state.sig = sig;
    state.data = data;
    if (state.phase !== 'invited') state.phase = 'app';
    render();
  } catch (e) {
    handleError(e, { background: !force });
  } finally {
    loading = false;
    if (again) { again = false; refresh(); }
  }
}

function go(phase) {
  // 로그인 · 공간 만들기처럼 입력하는 화면은, 이미 그 화면이면 다시 그리지 않아요
  // (5초마다 하는 확인 때문에 다시 그리면 입력하던 글자와 키보드가 사라짐)
  if (state.phase === phase && phase !== 'app') return;
  state.phase = phase;
  state.sig = '';
  render();
}

function handleError(e, { background = false } = {}) {
  if (e instanceof AuthError) {
    state.authError = e.message;
    store.signOut();
    if (state.phase === 'login') {   // 이미 로그인 화면이면 입력은 두고 안내만
      const el = root.querySelector('[data-form=auth] [data-error]');
      if (el) { el.textContent = e.message; el.hidden = false; }
      return;
    }
    return go('login');
  }
  if (e instanceof NetworkError) {
    if (!state.offline) { state.offline = true; render(); }
    if (!background) toast(e.message);
    return;
  }
  console.error(e);
  if (!state.data) { state.fatal = e.message; return go('fatal'); }
  toast(e.message || '문제가 생겼어요. 다시 시도해 주세요.');
}

// ── 그리기 ──
function render() {
  const view = root.querySelector('.view');
  const keepScroll = view && view.dataset.route === `${state.route}${state.param ? '-' + state.param : ''}` ? view.scrollTop : 0;
  const d = state.data;
  let body = '';
  switch (state.phase) {
    case 'loading': body = '<div class="onboard"><p class="muted">불러오는 중…</p></div>'; break;
    case 'welcome': body = V.welcome(); break;
    case 'login': body = V.login(state); break;
    case 'nospace': body = V.noSpace(state); break;
    case 'invited': body = V.invited(state.invited.code, state.invited.expires_at); break;
    case 'fatal': body = `<div class="onboard"><h1>열지 못했어요</h1><p class="error">${esc(state.fatal)}</p>
      <button class="btn full" data-act="reload">다시 시도</button>
      ${cloud ? '<button class="btn full ghost" data-act="logout">로그아웃</button>'
        : `<button class="btn full ghost danger" data-act="reset-demo">${state.confirmReset ? '정말 지울까요? 한 번 더 누르세요' : '체험 데이터 지우고 처음부터'}</button>`}</div>`; break;
    case 'app': {
      const views = {
        home: () => V.home(d),
        ledger: () => V.ledger(d, state),
        savings: () => V.savings(d, state),
        settings: () => V.settings(d, state, { demo: !cloud, email: state.email }),
        all: () => O.all(d),
        board: () => O.board(d, state),
        post: () => O.post(d, state.param),
        badminton: () => O.badminton(d, state),
        tourney: () => O.tourney(d, state.param),
        calendar: () => O.calendar(d, state),
        album: () => O.album(d, state),
      };
      body = `${V.banners({ demo: !cloud, offline: state.offline, space: d.space, persistent: local.persistent })}
        ${V.appbar(state.route, O.unreadOf(d))}<main class="view" data-route="${state.route}${state.param ? '-' + state.param : ''}">${views[state.route]()}</main>${V.tabbar(state.route, O.unreadOf(d))}`;
      break;
    }
    default: body = '';
  }
  root.innerHTML = body;
  root.dataset.phase = state.phase;
  const nv = root.querySelector('.view');
  if (nv && keepScroll) nv.scrollTop = keepScroll;
  if (state.phase === 'app' && state.route === 'post') markSeen(state.param);
  if (state.phase === 'app') hydratePhotos(root);
}

/** 화면의 작은 그림 칸(img[data-photo])에 사진 주소 채우기 */
function hydratePhotos(el) {
  const imgs = [...el.querySelectorAll('img[data-photo]')];
  if (!imgs.length || typeof store.photoUrls !== 'function') return;
  store.photoUrls([...new Set(imgs.map((i) => i.dataset.photo))]).then((m) => {
    for (const img of imgs) if (m[img.dataset.photo] && img.src !== m[img.dataset.photo]) img.src = m[img.dataset.photo];
  }).catch(() => {});
}

/** 사진 고르기 → 폰에서 줄이고 → 올리기 (한 장씩, 실패한 건 건너뛰고 알려 줌) */
function pickPhotos() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
  input.addEventListener('change', async () => {
    const files = [...input.files].filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    const pick = files.slice(0, MAX_PICK);
    if (files.length > MAX_PICK) toast(`한 번에 ${MAX_PICK}장까지 올릴 수 있어요. 앞의 ${MAX_PICK}장만 올릴게요`);
    if (state.route !== 'album') location.hash = '#album';
    let ok = 0, bad = 0;
    for (const [n, f] of pick.entries()) {
      state.uploading = `사진 올리는 중 ${n + 1}/${pick.length}…`; render();
      try {
        const s = await shrinkPhoto(f);
        await store.addPhoto({ ...s, taken_on: today(new Date(f.lastModified || Date.now())) });
        ok++;
      } catch (er) { bad++; console.warn(er); if (er instanceof AuthError) { state.uploading = ''; return handleError(er); } }
    }
    state.uploading = '';
    toast(bad ? `${ok}장 올렸어요 · ${bad}장은 올리지 못했어요` : `사진 ${ok}장을 올렸어요`);
    refresh({ force: true });
  });
  input.click();
}

// 글을 열면 "봤음" 표시 → 빨간 점이 사라짐 (같은 글을 동시에 여러 번 표시하지 않게)
const marking = new Set();
async function markSeen(id) {
  const item = O.board_(state.data).find((i) => i.post.id === id);
  if (!item || !item.unread || marking.has(id)) return;
  if (document.visibilityState === 'hidden') return;   // 앱이 뒤에 있을 땐 '봤음' 으로 치지 않음
  marking.add(id);
  try { await store.markPostSeen(id); await refresh({ force: true }); } catch (e) { handleError(e, { background: true }); } finally { marking.delete(id); }
}

// ── 화면 이동 ──
function onRoute() {
  const r = location.hash.replace('#', '');
  const m = DETAIL.exec(r);
  state.route = m ? m[1] : (ROUTES.includes(r) ? r : 'home');
  state.param = m ? m[2] : null;
  state.goalEditing = false;
  state.confirmReset = false;
  if (state.phase === 'app') render();
}

// ── 버튼 ──
root.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  try {
    switch (act) {
      case 'start-demo':
        await store.startDemo({ sample: el.dataset.sample === '1' });
        location.hash = '#home';
        return refresh({ force: true });
      case 'switch-user': {
        const who = await store.switchUser();
        toast(`이제 ${who.nickname}(으)로 보고 있어요`);
        return refresh({ force: true });
      }
      case 'reset-demo':
        if (!state.confirmReset) { state.confirmReset = true; return render(); }
        state.confirmReset = false;
        await store.reset();
        state.data = null;
        return refresh({ force: true });
      case 'add':
        if (Date.now() - Number(document.body.dataset.sheetClosedAt || 0) < 500) return;   // 방금 닫힌 시트의 두 번째 탭
        if (document.querySelector('.sheet-wrap')) return;
        return openAddMenu((kind) => {
          if (kind === 'expense') openEntry(null);
          if (kind === 'saving') openSavingSheet({ store, space: state.data.space, today: today(), onDone: afterSheet });
          if (kind === 'tourney') openTourney(null);
          if (kind === 'post') openPostSheet({ store, onDone: afterSheet });
          if (kind === 'event') openEvent(state.route === 'calendar' && state.calDay ? state.calDay : today(), null);
          if (kind === 'photo') pickPhotos();
        });
      case 'new-post': return openPostSheet({ store, onDone: afterSheet });
      case 'edit-post': {
        const post = state.data.posts.find((x) => x.id === el.dataset.id);
        if (post) openPostSheet({ store, post, onDone: afterSheet });
        return;
      }
      case 'del-post': {
        const post = state.data.posts.find((x) => x.id === el.dataset.id);
        if (!post) return;
        const gone = await store.deletePost(post.id, post.version);
        location.hash = '#board';
        toast('글을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restorePost(gone.id, gone.version)) });
        return refresh({ force: true });
      }
      case 'toggle-notice': {
        const post = state.data.posts.find((x) => x.id === el.dataset.id);
        if (!post) return;
        await store.setPostFlags(post.id, post.version, { notice: !post.notice });
        toast(post.notice ? '공지에서 내렸어요' : '공지로 올렸어요');
        return refresh({ force: true });
      }
      case 'reopen': {
        const post = state.data.posts.find((x) => x.id === el.dataset.id);
        if (!post) return;
        await store.setPostFlags(post.id, post.version, { decided: false });
        return refresh({ force: true });
      }
      case 'del-comment': {
        const c = state.data.comments.find((x) => x.id === el.dataset.id);
        if (!c) return;
        const gone = await store.deleteComment(c.id, c.version);
        toast('댓글을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreComment(gone.id, gone.version)) });
        return refresh({ force: true });
      }
      case 'cheer': {
        const r = state.data.retros.find((x) => x.id === el.dataset.id);
        if (!r) return;
        el.disabled = true;
        const row = await store.cheerRetro(r.id, r.version, 1);
        const undoIt = () => undo(() => store.cheerRetro(row.id, row.version, -1));
        toast(row.cheers >= 3 ? '3번째 좋아졌어요! 연습 과제에서 뺐어요' : `좋아졌어요 ${row.cheers}/3`, { action: '되돌리기', onAction: undoIt });
        return refresh({ force: true });
      }
      case 'del-retro': {
        const r = state.data.retros.find((x) => x.id === el.dataset.id);
        if (!r) return;
        const gone = await store.deleteRetro(r.id, r.version);
        toast('회고를 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreRetro(gone.id, gone.version)) });
        return refresh({ force: true });
      }
      case 'cal-month': {
        const base = state.calMonth || monthOf(today());
        state.calMonth = addMonths(base, Number(el.dataset.step));
        state.calDay = null;
        return render();
      }
      case 'cal-day':
        state.calDay = el.dataset.v;
        if (el.dataset.v.slice(0, 7) !== (state.calMonth || monthOf(today()))) state.calMonth = el.dataset.v.slice(0, 7);
        return render();
      case 'add-event': return openEvent(el.dataset.v || today(), null);
      case 'edit-event': {
        const ev = state.data.events.find((x) => x.id === el.dataset.id);
        if (ev) openEvent(ev.start_date, ev);
        return;
      }
      case 'add-category': return openCategorySheet({ store, space: state.data.space, onDone: afterSheet });
      case 'theme':
        state.theme = el.dataset.v;
        local.setItem('owd-theme', state.theme);
        applyLook();
        return render();
      case 'font':
        state.font = el.dataset.v;
        local.setItem('owd-font', state.font);
        applyLook();
        return render();
      case 'chart-style':
        state.chartStyle = el.dataset.v === 'pie' ? 'pie' : 'bar';
        local.setItem('owd-chart-style', state.chartStyle);
        toast(state.chartStyle === 'pie' ? '분류별 지출을 원형 그래프로 볼게요' : '분류별 지출을 막대로 볼게요');
        return render();
      case 'ledger-view':
        state.ledgerView = el.dataset.v === 'calendar' ? 'calendar' : 'list';
        local.setItem('owd-ledger-view', state.ledgerView);
        return render();
      case 'ledger-day':
        state.ledgerDay = el.dataset.v;
        return render();
      case 'board-filter':
        state.boardFilter = el.dataset.id || null;
        return render();
      case 'add-photo': return pickPhotos();
      case 'album-who': state.albumWho = el.dataset.v; return render();
      case 'open-photo': {
        const p = state.data.space;
        const list = (state.data.photos || []).filter((x) => !state.albumWho || state.albumWho === 'all' || x.uploaded_by === state.albumWho);
        const ordered = groupByMonth(list).flatMap((g) => g.items);
        const at = ordered.findIndex((x) => x.id === el.dataset.id);
        if (at >= 0) openPhotoViewer({ store, space: p, photos: ordered, index: at, onDone: afterSheet });
        return;
      }
      case 'add-invest': return openInvestSheet({ store, space: state.data.space, today: today(), onDone: afterSheet });
      case 'edit-invest': {
        const it = state.data.investments.find((x) => x.id === el.dataset.id);
        if (it) openInvestSheet({ store, space: state.data.space, today: today(), item: it, onDone: afterSheet });
        return;
      }
      case 'add-product': return openProductSheet({ store, space: state.data.space, today: today(), onDone: afterSheet });
      case 'edit-product': {
        const pr = state.data.products.find((x) => x.id === el.dataset.id);
        if (pr) openProductSheet({ store, space: state.data.space, today: today(), product: pr, onDone: afterSheet });
        return;
      }
      case 'new-tourney': return openTourney(null);
      case 'edit-tourney': {
        const t = state.data.tournaments.find((x) => x.id === el.dataset.id);
        if (t) openTourney(t);
        return;
      }
      case 'del-tourney': {
        const t = state.data.tournaments.find((x) => x.id === el.dataset.id);
        if (!t) return;
        const gone = await store.deleteTournament(t.id, t.version);
        location.hash = '#badminton';
        toast('대회 기록을 지웠어요 (가계부 참가비도 같이)', { action: '되돌리기', onAction: () => undo(() => store.restoreTournament(gone.id, gone.version)) });
        return refresh({ force: true });
      }
      case 'year': {
        const cur = state.year || Number(today().slice(0, 4));
        state.year = cur + Number(el.dataset.step);
        return render();
      }
      case 'edit-tx': {
        const tx = state.data.txs.find((t) => t.id === el.dataset.id);
        if (tx) openEntry(tx);
        return;
      }
      case 'month': {
        const next = addMonths(state.month, Number(el.dataset.step));
        if (next > monthOf(today())) return;
        state.month = next;
        state.filter = null;
        state.ledgerDay = null;
        return refresh({ force: true });
      }
      case 'filter':
        state.filter = el.dataset.id || null;
        return render();
      case 'add-saving':
        return openSavingSheet({ store, space: state.data.space, today: today(), onDone: afterSheet });
      case 'del-saving': {
        const row = state.data.savings.find((s) => s.id === el.dataset.id);
        if (!row) return;
        el.disabled = true;
        const gone = await store.deleteSaving(row.id, row.version);
        toast('저축 기록을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreSaving(gone.id, gone.version)) });
        return refresh({ force: true });
      }
      case 'goal-edit': state.goalEditing = true; return render();
      case 'goal-cancel': state.goalEditing = false; return render();
      case 'toggle-contribution': {
        const c = state.data.space.couple;
        await store.updateCouple({ show_contribution: el.checked }, c.version);
        return refresh({ force: true });
      }
      case 'new-invite': {
        const inv = await store.newInvite();
        state.data.invite = inv;
        render();
        return;
      }
      case 'share-code': return shareCode(el.dataset.code);
      case 'go-app': state.phase = 'app'; state.invited = null; return refresh({ force: true });
      case 'auth-mode':
        state.authMode = state.authMode === 'login' ? 'signup' : 'login';
        state.authError = ''; state.authInfo = '';
        return render();
      case 'logout':
        await store.signOut();
        state.data = null;
        return go('login');
      case 'reload': return location.reload();
      default:
    }
  } catch (err) {
    if (err instanceof ConflictError) { toast('짝꿍이 먼저 바꿨어요. 최신 내용을 불러왔어요.'); return refresh({ force: true }); }
    handleError(err);
  } finally {
    if (el.isConnected && act === 'del-saving') el.disabled = false;
  }
});

async function undo(fn) {
  try { await fn(); toast('되돌렸어요'); } catch (e) {
    toast(e instanceof ConflictError ? '그사이 짝꿍이 바꿔서 되돌리지 못했어요.' : (e.message || '되돌리지 못했어요.'));
  }
  refresh({ force: true });
}

function openTourney(t) {
  openTournamentSheet({ store, space: state.data.space, today: today(), tournament: t, onDone: afterSheet, reader: shotReader });
}

// ── 스크린샷 읽기: 실제 앱은 서버 함수, 체험판(Claude 아티팩트)은 Claude 에게 직접 ──
let shotReader = null;
async function shrink(file, max = 1800) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
}
const toB64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
shotReader = (files, onStep) => readScreenshotsFree(files, [], onStep);   // 기본: 무료 (폰 안에서 글자 인식)
if (CONFIG.screenshotAI && typeof store.readScreenshots === 'function') {   // AI 키를 등록했을 때만
  shotReader = async (files) => store.readScreenshots(await Promise.all(files.map(async (f) => ({ media_type: 'image/jpeg', data: await toB64(await shrink(f)) }))));
} else if (window.claude && typeof window.claude.use === 'function') {
  window.claude.use('sample').then(async (sample) => {
    if (!sample || !(await sample.limits()).images) return;
    shotReader = async (files) => {
      try {
        const out = await sample(READ_PROMPT, { images: await Promise.all(files.map((f) => shrink(f))), modelTier: 'default', cache: false });
        return out.text;
      } catch (er) {
        if (er && er.code === 'not_granted') throw new Error('Claude 사용을 허락해야 사진을 읽을 수 있어요');
        if (er && er.code === 'rate_limited') throw new Error('잠깐 뒤에 다시 해 주세요');
        throw new Error('사진을 읽지 못했어요. 직접 적어 주세요.');
      }
    };
  }).catch(() => {});
}

function openEvent(date, ev) {
  openEventSheet({ store, space: state.data.space, date, event: ev, onDone: afterSheet });
}

function openEntry(tx) {
  openEntrySheet({ store, space: state.data.space, today: today(), tx, onDone: afterSheet });
}

function afterSheet(r) {
  if (r.type === 'deleted') {
    toast('기록을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreTransaction(r.row.id, r.row.version)) });
  } else if (r.type === 'added') toast('기록했어요');
  else if (r.type === 'updated') toast('수정했어요');
  else if (r.type === 'saving-added') toast('저축을 기록했어요');
  else if (r.type === 'post-added') { toast('글을 올렸어요'); location.hash = `#post-${r.row.id}`; }
  else if (r.type === 'post-updated') toast('수정했어요');
  else if (r.type === 'photo-saved') toast('설명을 저장했어요');
  else if (r.type === 'photo-deleted') toast('사진을 지웠어요');
  else if (r.type === 'invest-saved') toast('투자를 저장했어요');
  else if (r.type === 'invest-deleted') toast('투자를 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreInvestment(r.row.id, r.row.version)) });
  else if (r.type === 'product-saved') toast('적금·예금을 저장했어요');
  else if (r.type === 'category-added') { state.filter = r.row.id; toast(`'${r.row.name}' 분류를 만들었어요. 가운데 + 로 기록할 때 고를 수 있어요`); }
  else if (r.type === 'product-deleted') toast('적금·예금을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreProduct(r.row.id, r.row.version)) });
  else if (r.type === 'category-hidden') toast(r.row.hidden ? `'${r.row.name}' 분류를 숨겼어요` : `'${r.row.name}' 분류를 꺼냈어요`);
  else if (r.type === 'event-saved') { toast('일정을 저장했어요'); state.calDay = r.row.start_date; state.calMonth = r.row.start_date.slice(0, 7); }
  else if (r.type === 'event-deleted') toast('일정을 지웠어요', { action: '되돌리기', onAction: () => undo(() => store.restoreEvent(r.row.id, r.row.version)) });
  else if (r.type === 'tourney-saved') { toast('대회를 기록했어요'); location.hash = `#tourney-${r.id}`; }
  if (r.row && r.row.spent_on && monthOf(r.row.spent_on) !== state.month && r.type === 'added') {
    toast(`${Number(r.row.spent_on.slice(5, 7))}월 기록으로 저장했어요`);
  }
  refresh({ force: true });
}

async function shareCode(code) {
  const text = `OWD (Our Wedding Day) 초대 코드: ${code}\n${location.origin}${location.pathname}`;
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('초대 코드를 복사했어요. 짝꿍에게 붙여 넣어 보내 주세요.');
  } catch {
    toast(`초대 코드: ${code} (직접 적어서 보내 주세요)`, { ms: 10000 });
  }
}

// ── 입력 칸: 금액에 자동으로 콤마 ──
root.addEventListener('input', (e) => {
  if (!e.target.matches('[data-money]')) return;
  const digits = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const n = digits ? Number(digits) : null;
  e.target.value = n == null ? '' : formatNumber(Math.min(n, MAX_GOAL));
});

// ── 폼 ──
root.addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  const errEl = form.querySelector('[data-error]');
  const fail = (msg) => { if (errEl) { errEl.textContent = msg; errEl.hidden = false; } };
  if (errEl) errEl.hidden = true;
  if (btn && btn.disabled) return;
  const f = Object.fromEntries(new FormData(form).entries());
  if (btn) btn.disabled = true;
  try {
    switch (form.dataset.form) {
      case 'auth': {
        const email = (f.email || '').trim();
        if (!/^\S+@\S+\.\S+$/.test(email)) return fail('이메일을 확인해 주세요.');
        if ((f.password || '').length < 6) return fail('비밀번호는 6자 이상이에요.');
        state.authError = ''; state.authInfo = '';
        if (state.authMode === 'signup') {
          const r = await store.signUp(email, f.password);
          if (r && r.needsConfirm) { state.authMode = 'login'; state.authInfo = '메일함에서 확인 링크를 누른 뒤 로그인해 주세요.'; return render(); }
        } else {
          await store.signIn(email, f.password);
        }
        return refresh({ force: true });
      }
      case 'create': {
        const r = await store.createSpace((f.nickname || '').trim());
        state.invited = r;
        state.phase = 'invited';
        return refresh({ force: true });
      }
      case 'join':
        await store.joinSpace(f.code || '', (f.nickname || '').trim());
        toast('연결됐어요! 이제 둘이 같이 써요.');
        state.phase = 'app';
        return refresh({ force: true });
      case 'goal': {
        const target = parseWon(f.target, MAX_GOAL);
        const start = f.start ? parseWon(f.start, MAX_GOAL) : 0;
        if (!target) return fail('목표 금액을 적어 주세요.');
        if (start == null) return fail('지금까지 모은 돈을 숫자로 적어 주세요.');
        if (f.date && !isDate(f.date)) return fail('목표 날짜를 확인해 주세요.');
        const g = state.data.space.goal;
        await store.saveGoal({ target_amount: target, start_amount: start, target_date: f.date || null }, g ? g.version : null);
        state.goalEditing = false;
        toast('목표를 저장했어요');
        return refresh({ force: true });
      }
      case 'rename':
        await store.renameMe(f.nickname || '');
        toast('이름을 바꿨어요');
        return refresh({ force: true });
      case 'comment': {
        const body = (f.body || '').trim();
        if (!body) return fail('댓글을 적어 주세요.');
        await store.addComment({ post_id: form.dataset.id, body });
        await store.markPostSeen(form.dataset.id);
        return refresh({ force: true });
      }
      case 'retro': {
        const body = (f.body || '').trim();
        if (!body) return fail('회고 내용을 적어 주세요.');
        await store.addRetro({ tournament_id: form.dataset.id, kind: f.kind || 'good', body });
        toast(f.kind === 'try' ? '개선할 점은 연습 과제로 모아 둘게요' : '회고를 남겼어요');
        return refresh({ force: true });
      }
      case 'decide': {
        const post = state.data.posts.find((x) => x.id === form.dataset.id);
        if (!post) return;
        await store.setPostFlags(post.id, post.version, { decided: true, decision: (f.decision || '').trim() });
        toast('정했어요! 결정 모아 보기에 남겨 둘게요');
        return refresh({ force: true });
      }
      case 'wedding': {
        const c = state.data.space.couple;
        if (f.wedding_date && !isDate(f.wedding_date)) return fail('결혼 날짜를 확인해 주세요.');
        if (f.anniversary && !isDate(f.anniversary)) return fail('만난 날을 확인해 주세요.');
        await store.updateCouple({
          wedding_date: f.wedding_date || null,
          wedding_target: (f.wedding_target || '').trim() || null,
          anniversary: f.anniversary || null,
        }, c.version);
        toast('저장했어요');
        return refresh({ force: true });
      }
      default:
    }
  } catch (err) {
    if (err instanceof ConflictError) {
      fail('짝꿍이 먼저 바꿨어요. 최신 내용을 불러왔으니 확인 후 다시 저장해 주세요.');
      state.sig = '';
      await refresh({ force: true });
      return;
    }
    if (err instanceof AuthError) return handleError(err);
    if (form.dataset.form === 'auth') { state.authError = err.message; return render(); }
    fail(err.message || '저장하지 못했어요. 다시 시도해 주세요.');
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
});

// ── 시작 ──
window.addEventListener('hashchange', onRoute);
window.addEventListener('online', () => refresh());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.route === 'post') markSeen(state.param); });
onRoute();
store.subscribe(() => refresh());
refresh({ force: true });
// 앱을 켜 둔 채 자정을 넘기면 D-DAY·이번 주·이번 달을 새 날짜로
setInterval(() => { if (state.data && today() !== state.data.today) refresh({ force: true }); }, 60_000);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('오프라인 준비 실패', e));
}
