// 아래에서 올라오는 입력 시트 — 지출/수입 기록하기·수정, 저축 기록하기.
// 원칙: 저장이 실패하면 입력값을 그대로 두고 이유를 보여 준다. 저장 중에는 버튼을 막아 두 번 저장되지 않게.
import { esc, josa, safeColor } from './html.js';
import { formatNumber, pressKey, parseWon } from '../lib/money.js';
import { TOPICS } from '../lib/board.js';
import { KINDS, TAX, parseRate, formatRate, computeProduct, addMonthsToDate } from '../lib/deposits.js';
import { parseAges, formatAges, AGE_DECADES } from '../lib/badminton.js';
import { ADVANCE } from '../lib/badminton.js';
import { fromReading, MAX_SHOTS } from '../lib/screenshot.js';
import { INVEST_KINDS, MAX_INVEST, MAX_VALUE, computeInvestment } from '../lib/invest.js';
import { EVENTS, RESULT_OPTIONS, AGE_GROUPS, GRADES, ROUNDS, LEAGUE_ROUNDS, FORMATS, MAX_FEE, parseScore, formatScore, matchWon } from '../lib/badminton.js';
import { isDate, shortDate } from '../lib/dates.js';
import { REPEATS } from '../lib/calendar.js';
import { ConflictError } from '../data/errors.js';
import { people } from './views.js';
import { local } from '../lib/safe-storage.js';

const LAST_PAYER = 'wedding-last-payer';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'back'];

export function frame(inner, label) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="dim" data-close></div><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}"><div class="grab"></div>${inner}</div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('sheet-open');
  const close = () => {
    wrap.remove();
    document.body.classList.remove('sheet-open');
    document.body.dataset.sheetClosedAt = String(Date.now());   // 두 번 누른 손가락이 아래 + 버튼을 누르지 않게
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    const typing = e.target.closest && e.target.closest('input, textarea');
    if (typing) return;
    if (/^\d$/.test(e.key)) { wrap.dispatchEvent(new CustomEvent('key', { detail: e.key })); e.preventDefault(); }
    if (e.key === 'Backspace') { wrap.dispatchEvent(new CustomEvent('key', { detail: 'back' })); e.preventDefault(); }
  };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  return { wrap, close };
}

const keypad = () => `<div class="keys">${KEYS.map((k) => `<button type="button" data-key="${k}" aria-label="${k === 'back' ? '한 자리 지우기' : k}">${k === 'back' ? '⌫' : k}</button>`).join('')}</div>`;

/** 지출/수입 시트. tx 가 있으면 수정 */
export function openEntrySheet({ store, space, today, tx = null, onDone }) {
  const p = people(space);
  let cur = tx ? { ...tx } : null;
  const st = {
    kind: tx ? tx.kind : 'expense',
    amount: tx ? tx.amount : 0,
    category_id: tx ? tx.category_id : null,
    paid_by: tx ? tx.paid_by : (local.getItem(LAST_PAYER) || p.me.user_id),
    saving: false,
  };
  if (st.paid_by !== 'together' && !p.members.some((m) => m.user_id === st.paid_by)) st.paid_by = p.me.user_id;
  const catsOf = (kind) => space.categories.filter((c) => c.kind === kind && (!c.hidden || c.id === st.category_id)).sort((a, b) => a.sort - b.sort);
  if (!st.category_id) st.category_id = catsOf(st.kind)[0]?.id || null;

  const payers = [...p.members.map((m) => m.user_id), 'together'];
  const editedNote = cur && cur.updated_by ? `<p class="muted small center">${esc(p.name(cur.updated_by))}${josa(p.name(cur.updated_by), '이', '가')} 마지막으로 수정했어요</p>` : '';
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>${tx ? '기록 수정' : '기록하기'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="seg" role="tablist"><button type="button" data-kind="expense">지출</button><button type="button" data-kind="income">수입</button></div>
    <div class="amount" aria-live="polite"><span data-amount>0</span><small>원</small></div>
    <div class="hint">${p.partner ? `기록하면 ${esc(p.partner.nickname)}에게도 바로 보여요` : '짝꿍이 연결되면 함께 보여요'}</div>
    <div class="catgrid" data-cats></div>
    <div class="addcat" data-addcat-row hidden>
      <input name="newcat" maxlength="12" placeholder="새 분류 이름 (예: 운동)" aria-label="새 분류 이름">
      <button type="button" class="btn small" data-savecat>추가</button>
      <button type="button" class="btn small ghost" data-cancelcat>취소</button>
    </div>
    <div class="field"><span>누가 냈나요</span><span class="payers">${payers.map((id) => `<button type="button" class="pill" data-payer="${esc(id)}" style="--c:${p.color(id)}">${esc(p.name(id))}</button>`).join('')}</span></div>
    <label class="field"><span>날짜</span><input type="date" name="date" value="${esc(tx ? tx.spent_on : today)}" required></label>
    <label class="field"><span>메모</span><input name="memo" maxlength="60" placeholder="선택 · 예: 을지로 국밥" value="${esc(tx ? tx.memo : '')}"></label>
    ${keypad()}
    <p class="error" data-error hidden></p>
    ${editedNote}
    <div class="row gap">${tx ? '<button type="button" class="btn ghost danger" data-delete>지우기</button>' : ''}<button type="button" class="btn full" data-save>${tx ? '수정 내용 저장' : '기록하기'}</button></div>
  `, tx ? '기록 수정' : '기록하기');

  const $ = (s) => wrap.querySelector(s);
  const err = $('[data-error]');
  const saveBtn = $('[data-save]');
  const showError = (msg) => { err.textContent = msg; err.hidden = !msg; };

  function paint() {
    $('[data-amount]').textContent = formatNumber(st.amount);
    wrap.querySelectorAll('[data-kind]').forEach((b) => { b.classList.toggle('on', b.dataset.kind === st.kind); b.setAttribute('aria-selected', b.dataset.kind === st.kind); });
    $('[data-cats]').innerHTML = catsOf(st.kind).map((c) => `<button type="button" data-cat="${esc(c.id)}" class="${c.id === st.category_id ? 'on' : ''}" style="--c:${safeColor(c.color)}">${esc(c.name)}</button>`).join('')
      + '<button type="button" class="addcat-btn" data-addcat aria-label="새 분류 추가">+ 추가</button>';
    wrap.querySelectorAll('[data-payer]').forEach((b) => b.classList.toggle('on', b.dataset.payer === st.paid_by));
    saveBtn.disabled = st.saving;
    saveBtn.textContent = st.saving ? '저장하는 중…' : (tx ? '수정 내용 저장' : '기록하기');
  }

  wrap.addEventListener('key', (e) => { st.amount = pressKey(st.amount, e.detail); paint(); });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.name === 'newcat') { e.preventDefault(); addCat($('[data-savecat]')); } });
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.key) { st.amount = pressKey(st.amount, t.dataset.key); paint(); }
    if (t.dataset.kind && t.dataset.kind !== st.kind) {
      st.kind = t.dataset.kind;
      if (!catsOf(st.kind).some((c) => c.id === st.category_id)) st.category_id = catsOf(st.kind)[0]?.id || null;
      paint();
    }
    if (t.dataset.cat) { st.category_id = t.dataset.cat; paint(); }
    if (t.hasAttribute('data-addcat')) { $('[data-addcat-row]').hidden = false; $('[name=newcat]').focus(); }
    if (t.hasAttribute('data-cancelcat')) { $('[data-addcat-row]').hidden = true; $('[name=newcat]').value = ''; }
    if (t.hasAttribute('data-savecat')) await addCat(t);
    if (t.dataset.payer) { st.paid_by = t.dataset.payer; paint(); }
    if (t.hasAttribute('data-save')) await save();
    if (t.hasAttribute('data-delete')) await remove(t);
  });

  // 새 분류 추가 (예: 운동) → 바로 골라 둠
  const PALETTE = ['#6C8EBF', '#E07A5F', '#3D9970', '#D4A017', '#8E6C8A', '#5FA8A0', '#C06C84'];
  async function addCat(btn) {
    const name = $('[name=newcat]').value.trim();
    if (!name) return showError('새 분류 이름을 적어 주세요.');
    if (catsOf(st.kind).some((c) => c.name === name)) return showError('이미 있는 분류예요.');
    btn.disabled = true;
    try {
      const sort = Math.max(0, ...catsOf(st.kind).map((c) => c.sort)) + 1;
      const row = await store.addCategory({ kind: st.kind, name, color: PALETTE[space.categories.length % PALETTE.length], sort });
      space.categories.push(row);
      st.category_id = row.id;
      $('[name=newcat]').value = '';
      $('[data-addcat-row]').hidden = true;
      showError('');
      paint();
      onDone({ type: 'refresh' });
    } catch (e) {
      showError(e.message || '분류를 추가하지 못했어요.');
    } finally {
      btn.disabled = false;
    }
  }

  async function save() {
    if (st.saving) return;
    const date = $('[name=date]').value;
    const memo = $('[name=memo]').value.trim();
    if (st.amount < 1) return showError('금액을 눌러 주세요.');
    if (!st.category_id) return showError('분류를 골라 주세요.');
    if (!isDate(date)) return showError('날짜를 골라 주세요.');
    showError('');
    st.saving = true; paint();
    const data = { kind: st.kind, amount: st.amount, category_id: st.category_id, spent_on: date, paid_by: st.paid_by, memo };
    try {
      const row = cur ? await store.updateTransaction(cur.id, cur.version, data) : await store.addTransaction(data);
      local.setItem(LAST_PAYER, st.paid_by);
      close();
      onDone({ type: cur ? 'updated' : 'added', row });
    } catch (e) {
      st.saving = false; paint();
      if (e instanceof ConflictError) {
        if (!e.latest || e.latest.deleted_at) {
          showError(`${p.partner ? p.partner.nickname : '짝꿍'}${josa(p.partner?.nickname || '짝꿍', '이', '가')} 이 기록을 지웠어요. 닫고 다시 확인해 주세요.`);
          saveBtn.disabled = true;
          return;
        }
        cur = e.latest;
        Object.assign(st, { kind: cur.kind, amount: cur.amount, category_id: cur.category_id, paid_by: cur.paid_by });
        $('[name=date]').value = cur.spent_on; $('[name=memo]').value = cur.memo;
        paint();
        showError(`${e.message} 바꿀 내용이 있으면 다시 수정해서 저장해 주세요.`);
        onDone({ type: 'refresh' });
        return;
      }
      showError(e.message || '저장하지 못했어요. 다시 시도해 주세요.');
      saveBtn.textContent = '다시 시도';
    }
  }

  async function remove(btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const row = await store.deleteTransaction(cur.id, cur.version);
      close();
      onDone({ type: 'deleted', row });
    } catch (e) {
      btn.disabled = false;
      showError(e instanceof ConflictError ? '짝꿍이 먼저 수정하거나 지웠어요. 닫고 다시 확인해 주세요.' : (e.message || '지우지 못했어요.'));
      if (e instanceof ConflictError) onDone({ type: 'refresh' });
    }
  }

  paint();
  return { close, wrap };
}

/** 저축 기록 시트 */
export function openSavingSheet({ store, space, today, onDone }) {
  const p = people(space);
  const st = { amount: 0, saved_by: p.me.user_id, saving: false };
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>저축 기록하기</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="amount" aria-live="polite"><span data-amount>0</span><small>원</small></div>
    <div class="hint">결혼 자금에 보탠 돈을 적어 주세요</div>
    <div class="field"><span>누가 모았나요</span><span class="payers">${p.members.map((m) => `<button type="button" class="pill" data-who="${esc(m.user_id)}" style="--c:${p.color(m.user_id)}">${esc(m.nickname)}</button>`).join('')}</span></div>
    <label class="field"><span>날짜</span><input type="date" name="date" value="${esc(today)}" required></label>
    <label class="field"><span>메모</span><input name="memo" maxlength="60" placeholder="선택 · 예: 12월 월급날" value=""></label>
    ${keypad()}
    <p class="error" data-error hidden></p>
    <button type="button" class="btn full" data-save>저축 기록하기</button>
  `, '저축 기록하기');
  const $ = (s) => wrap.querySelector(s);
  const err = $('[data-error]');
  const showError = (m) => { err.textContent = m; err.hidden = !m; };
  const paint = () => {
    $('[data-amount]').textContent = formatNumber(st.amount);
    wrap.querySelectorAll('[data-who]').forEach((b) => b.classList.toggle('on', b.dataset.who === st.saved_by));
    $('[data-save]').disabled = st.saving;
    $('[data-save]').textContent = st.saving ? '저장하는 중…' : '저축 기록하기';
  };
  wrap.addEventListener('key', (e) => { st.amount = pressKey(st.amount, e.detail); paint(); });
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.key) { st.amount = pressKey(st.amount, t.dataset.key); paint(); }
    if (t.dataset.who) { st.saved_by = t.dataset.who; paint(); }
    if (t.hasAttribute('data-save')) {
      if (st.saving) return;
      const date = $('[name=date]').value;
      if (st.amount < 1) return showError('금액을 눌러 주세요.');
      if (!isDate(date)) return showError('날짜를 골라 주세요.');
      showError('');
      st.saving = true; paint();
      try {
        const row = await store.addSaving({ amount: st.amount, saved_on: date, saved_by: st.saved_by, memo: $('[name=memo]').value.trim() });
        close();
        onDone({ type: 'saving-added', row });
      } catch (err2) {
        st.saving = false; paint();
        showError(err2.message || '저장하지 못했어요. 다시 시도해 주세요.');
        $('[data-save]').textContent = '다시 시도';
      }
    }
  });
  paint();
  return { close, wrap };
}



/** + 버튼: 무엇을 남길까요? */
export function openAddMenu(onPick) {
  const items = [['expense', '₩', 'rose', '지출·수입'], ['saving', '저', 'mint', '저축'], ['tourney', '<i class="shuttle"></i>', 'sky', '대회'], ['post', '글', 'purple', '게시판 글'], ['event', '일', 'olive', '일정'], ['photo', '앨', 'brown', '사진']];
  const soon = [];
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>무엇을 남길까요?</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="addgrid">
      ${items.map(([k, ico, c, l]) => `<button type="button" data-pick="${k}"><span class="ico ${c}">${ico}</span>${l}</button>`).join('')}
      ${soon.map(([ico, c, l, when]) => `<button type="button" class="soon" disabled><span class="ico ${c}">${ico}</span>${l} <small>${when}</small></button>`).join('')}
    </div>`, '무엇을 남길까요?');
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    close();
    onPick(b.dataset.pick);
  });
  return { close, wrap };
}

/** 사진 크게 보기 — 앞뒤로 넘기기, 내가 올린 사진만 설명 고치기 · 지우기 */
export function openPhotoViewer({ store, space, photos, index = 0, onDone }) {
  const p = people(space);
  let i = Math.max(0, Math.min(index, photos.length - 1));
  let confirmDel = false;
  const { wrap, close } = frame(`<div class="viewer" data-test="viewer"></div>`, '사진 보기');
  wrap.querySelector('.sheet').classList.add('photo-sheet');
  const box = wrap.querySelector('.viewer');
  function paint() {
    const x = photos[i];
    const mine = x.uploaded_by === space.me;
    const day = x.taken_on || (x.created_at || '').slice(0, 10);
    box.innerHTML = `
      <div class="sheet-head"><span class="small muted">${i + 1} / ${photos.length}</span><button class="icon" data-close aria-label="닫기">×</button></div>
      <div class="pimg"><img alt="${esc(x.caption || '사진')}" data-full>
        ${i > 0 ? '<button class="nav prev" data-go="-1" aria-label="앞 사진">‹</button>' : ''}
        ${i < photos.length - 1 ? '<button class="nav next" data-go="1" aria-label="다음 사진">›</button>' : ''}</div>
      <div class="row small mt"><span class="pill" style="color:${p.color(x.uploaded_by)};background:${p.color(x.uploaded_by)}1f">${esc(p.name(x.uploaded_by))}</span><span class="muted">${esc(day ? shortDate(day) : '')}</span></div>
      ${mine ? `<label class="lab">설명 <span class="muted">(선택)</span><input class="box" data-caption maxlength="100" placeholder="예: 첫 웨딩홀 투어" value="${esc(x.caption || '')}"></label>
        <p class="error" data-error hidden></p>
        <div class="row gap"><button type="button" class="btn ghost danger" data-del>${confirmDel ? '정말 지울까요? 한 번 더' : '지우기'}</button><button type="button" class="btn full" data-save>설명 저장</button></div>`
      : `${x.caption ? `<p class="mt">${esc(x.caption)}</p>` : ''}<p class="muted small">짝꿍이 올린 사진은 짝꿍만 고치거나 지울 수 있어요</p>`}`;
    const img = box.querySelector('[data-full]');
    store.photoUrls([x.path]).then((m) => { if (m[x.path] && photos[i] === x) img.src = m[x.path]; }).catch(() => {});
  }
  const go = (d) => { const n = i + d; if (n >= 0 && n < photos.length) { i = n; confirmDel = false; paint(); } };
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.go) return go(Number(t.dataset.go));
    const x = photos[i];
    const err = box.querySelector('[data-error]');
    const fail = (er) => { if (err) { err.textContent = er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '저장하지 못했어요.'); err.hidden = false; } };
    if (t.hasAttribute('data-save')) {
      t.disabled = true;
      try { const row = await store.updatePhoto(x.id, x.version, { caption: box.querySelector('[data-caption]').value }); photos[i] = row; onDone({ type: 'photo-saved', row, quiet: true }); paint(); }
      catch (er) { t.disabled = false; fail(er); }
    }
    if (t.hasAttribute('data-del')) {
      if (!confirmDel) { confirmDel = true; return paint(); }
      t.disabled = true;
      try { const row = await store.deletePhoto(x.id, x.version); close(); onDone({ type: 'photo-deleted', row }); }
      catch (er) { t.disabled = false; fail(er); }
    }
  });
  // 손가락으로 옆으로 밀어 넘기기
  let sx = null;
  box.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); });
  paint();
  return { close, wrap };
}

/** 게시판 글쓰기 · 수정 */
export function openPostSheet({ store, post = null, onDone }) {
  const st = { topic: post ? post.topic : 'free', saving: false };
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>${post ? '글 수정' : '글쓰기'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="seg">${Object.entries(TOPICS).map(([k, v]) => `<button type="button" data-topic="${k}">${v}</button>`).join('')}</div>
    <input class="box mt" name="title" maxlength="40" placeholder="제목 (선택)" value="${esc(post ? post.title : '')}">
    <textarea class="box" name="body" maxlength="2000" rows="8" placeholder="자유롭게 적어 주세요">${esc(post ? post.body : '')}</textarea>
    <label class="check"><input type="checkbox" name="notice" ${post && post.notice ? 'checked' : ''}> <b>공지</b>로 올리기 <span class="muted">· 목록 맨 위에 보여요</span></label>
    <p class="error" data-error hidden></p>
    <button type="button" class="btn full" data-save>${post ? '수정 내용 저장' : '올리기'}</button>`, post ? '글 수정' : '글쓰기');
  const $ = (q) => wrap.querySelector(q);
  const err = $('[data-error]');
  const showError = (m) => { err.textContent = m; err.hidden = !m; };
  const paint = () => {
    wrap.querySelectorAll('[data-topic]').forEach((b) => b.classList.toggle('on', b.dataset.topic === st.topic));
    $('[data-save]').disabled = st.saving;
  };
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.topic) { st.topic = t.dataset.topic; paint(); }
    if (t.hasAttribute('data-save')) {
      if (st.saving) return;
      const data = { topic: st.topic, title: $('[name=title]').value.trim(), body: $('[name=body]').value.trim(), notice: $('[name=notice]').checked };
      if (!data.body) return showError('내용을 적어 주세요.');
      showError('');
      st.saving = true; paint();
      try {
        const row = post ? await store.updatePost(post.id, post.version, data) : await store.addPost(data);
        close();
        onDone({ type: post ? 'post-updated' : 'post-added', row });
      } catch (er) {
        st.saving = false; paint();
        showError(er instanceof ConflictError ? '짝꿍이 먼저 바꿨거나 지웠어요. 닫고 다시 확인해 주세요.' : (er.message || '올리지 못했어요. 다시 시도해 주세요.'));
      }
    }
  });
  paint();
  setTimeout(() => $('[name=body]').focus(), 50);
  return { close, wrap };
}

/** 대회 기록 (새로 · 수정) — 대회 정보 + 출전 종목 여러 개 + 종목마다 경기(상대 클럽 · 점수) */
export function openTournamentSheet({ store, space, today, tournament = null, onDone, reader = null }) {
  const p = people(space);
  // 우리 대회는 항상 혼복 · 둘이 같이 (기본값). 예선 조별 → 본선, 또는 풀리그
  const blankEntry = () => ({ id: null, who: 'both', event: 'XD', age_group: '', grade: '', partner_name: '', fee: '', result: 'pending', prize: '', memo: '', link_ledger: true,
    format: 'groups', group_no: '', group_rank: null, matches: [] });
  const roundsOf = (e) => (e.format === 'league' ? LEAGUE_ROUNDS : ROUNDS);
  const blankMatch = (e) => ({ round: roundsOf(e)[0], club: '', names: '', score: '' });
  const st = tournament ? {
    id: tournament.id, version: tournament.version, name: tournament.name, start_date: tournament.start_date, end_date: tournament.end_date || '',
    place: tournament.place, host: tournament.host, link: tournament.link, memo: tournament.memo,
    entries: tournament.entries.map((e) => ({ ...e, format: e.format || 'groups', group_no: e.group_no ?? '', group_rank: e.group_rank ?? null, fee: e.fee ? formatNumber(e.fee) : '', matches: e.matches.map((m) => ({ round: m.round, club: m.club, names: m.names || '', score: formatScore(m) })) })),
  } : { id: null, version: null, name: '', start_date: today, end_date: '', place: '', host: '', link: '', memo: '', entries: [blankEntry()] };
  let saving = false;
  const shot = { busy: false, notes: [], done: false, step: '' };

  const { wrap, close } = frame(`<div class="tf"></div>`, tournament ? '대회 기록 수정' : '대회 기록');
  const sheet = wrap.querySelector('.sheet');
  sheet.classList.add('full');
  const box = wrap.querySelector('.tf');

  const wl = (score) => { try { return matchWon(parseScore(score)) ? '승' : '패'; } catch { return ''; } };
  const seg = (act, i, cur, opts) => `<div class="segs">${opts.map(([v, l]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-act="${act}" data-e="${i}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
  const inp = (f, val, attrs = '', e = null, m = null) => `<input data-f="${f}" ${e != null ? `data-e="${e}"` : ''} ${m != null ? `data-m="${m}"` : ''} value="${esc(val ?? '')}" ${attrs}>`;

  function html() {
    return `
      <div class="sheet-head"><b>${tournament ? '대회 기록 수정' : '대회 기록'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
      ${reader ? `<div class="shotbox" data-test="shot-box">
        <button type="button" class="btn ghost full" data-act="shot" ${shot.busy ? 'disabled' : ''}>${shot.busy ? esc(shot.step || '사진 읽는 중…') : '결과 스크린샷으로 자동 채우기'}</button>
        <input type="file" accept="image/*" multiple hidden data-shot-file>
        <p class="muted small">대회 앱의 내 경기 결과 화면을 찍어 올리면 대회명·날짜·상대 클럽·점수·성적을 채워요. 여러 장 가능 (최대 ${MAX_SHOTS}장)</p>
        <label class="lab small">스크린샷에 나오는 우리 이름 <span class="muted">(이 폰에 저장)</span>
          <input class="box" data-shot-names maxlength="40" placeholder="예: 김하나, 이두리" value="${esc(local.getItem('owd-player-names') || '')}"></label>
        ${shot.done ? `<div class="shotnote" data-test="shot-notes"><b>자동으로 채웠어요. 확인하고 저장해 주세요.</b>${shot.notes.map((n) => `<span>· ${esc(n)}</span>`).join('')}</div>` : ''}
      </div>` : ''}
      <label class="lab">대회명 <span class="req">필수</span>${inp('name', st.name, 'maxlength="40" placeholder="예: 구청장배 생활체육 대회" class="box"')}</label>
      <div class="two">
        <label class="lab">날짜${inp('start_date', st.start_date, 'type="date" class="box"')}</label>
        <label class="lab">끝나는 날 <span class="muted">(이틀이면)</span>${inp('end_date', st.end_date, 'type="date" class="box"')}</label>
      </div>
      <div class="two">
        <label class="lab">장소${inp('place', st.place, 'maxlength="40" class="box" placeholder="예: 구민체육센터"')}</label>
        <label class="lab">주최${inp('host', st.host, 'maxlength="40" class="box"')}</label>
      </div>
      <label class="lab">요강 링크 <span class="muted">(선택)</span>${inp('link', st.link, 'maxlength="300" class="box" placeholder="https://"')}</label>
      <div class="section-title">출전 · 혼복 (둘이 같이)</div>
      ${st.entries.map((e, i) => `
        <div class="entry-edit" data-entry="${i}">
          ${st.entries.length > 1 ? `<div class="row"><b>${i + 1}번째 출전</b><button type="button" class="link danger" data-act="del-entry" data-e="${i}">빼기</button></div>` : ''}
          ${e.event !== 'XD' || e.who !== 'both' ? `<p class="muted small">예전 기록: ${EVENTS[e.event]} · ${e.who === 'both' ? '둘이 같이' : esc(p.name(e.who))}</p>` : ''}
          <div class="lab">경기 방식</div>${seg('format', i, e.format, Object.entries(FORMATS))}
          ${e.format === 'groups' ? `<div class="two">
            <label class="lab">예선 몇 조${inp('group_no', e.group_no, 'inputmode="numeric" maxlength="2" class="box" placeholder="예: 3"', i)}</label>
            <div><div class="lab">조 순위</div>${seg('grank', i, e.group_rank == null ? '' : String(e.group_rank), [['1', '1위'], ['2', '2위'], ['3', '3위'], ['4', '4위']])}</div>
          </div>
          <div class="lab">본선 진출 방식 <span class="muted">(대회마다 달라요 · 선택)</span></div>${seg('advance', i, e.advance || '', Object.entries(ADVANCE).map(([k, v]) => [k, v.label]))}
          <p class="muted small">와일드카드: 조 2위끼리 승점을 비교해 1팀 더 올라가요 · 부전승: 준결승 없이 결승으로 바로 가요</p>` : '<p class="muted small">참가 팀이 적어서 모두 한 번씩 붙는 방식이에요.</p>'}
          <div class="lab">연령대 <span class="muted">· 여러 개 고르면 통합 부 (예: 10·20·30대)</span></div>
          <div class="segs ages">${AGE_DECADES.map((a) => `<button type="button" class="${parseAges(e.age_group).includes(a) ? 'on' : ''}" data-act="age" data-e="${i}" data-v="${a}">${a}대</button>`).join('')}</div>
          <div class="muted small mt2" data-test="age-label">${e.age_group ? `→ ${esc(e.age_group)}${parseAges(e.age_group).length > 1 ? ' 통합' : ''}` : '연령대를 골라 주세요'}</div>
          <label class="lab">급수 (조)${inp('grade', e.grade, 'list="owd-grades" maxlength="10" class="box" placeholder="예: D"', i)}</label>
          ${e.who !== 'both' ? `<label class="lab">파트너 이름${inp('partner_name', e.partner_name, 'maxlength="12" class="box" placeholder="같이 나간 사람"', i)}</label>` : ''}
          <div class="lab">경기 <span class="muted">· 상대 클럽명과 점수는 꼭 (예: 25:21, 3세트는 21:19 18:21 21:15)</span></div>
          ${e.matches.map((m, j) => `<div class="match">
            <select data-f="round" data-e="${i}" data-m="${j}" aria-label="경기 단계">${[...new Set([...roundsOf(e), m.round].filter(Boolean))].map((r) => `<option ${m.round === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
            ${inp('club', m.club, 'maxlength="20" placeholder="상대 클럽" class="club" aria-label="상대 클럽명"', i, j)}
            ${inp('score', m.score, 'maxlength="20" placeholder="25:21" class="score" aria-label="점수"', i, j)}
            <span class="wl ${wl(m.score) === '승' ? 'win' : 'lose'}" data-wl="${i}-${j}">${wl(m.score)}</span>
            <button type="button" class="icon del" data-act="del-match" data-e="${i}" data-m="${j}" aria-label="이 경기 빼기">×</button>
            ${inp('names', m.names, 'maxlength="30" placeholder="상대 이름 (선택)" class="names" aria-label="상대 이름"', i, j)}
          </div>`).join('')}
          <button type="button" class="addm" data-act="add-match" data-e="${i}">+ 경기 추가</button>
          <div class="lab">결과 <span class="muted">(대회 전이면 비워 두세요 · 다시 누르면 취소)</span></div>${seg('result', i, e.result, RESULT_OPTIONS.map((r) => [r.key, r.label]))}
          <div class="two">
            <label class="lab">참가비${inp('fee', e.fee, 'data-money inputmode="numeric" class="box" placeholder="40,000"', i)}</label>
            <label class="lab">기타 · 상품${inp('prize', e.prize, 'maxlength="40" class="box" placeholder="예: 셔틀콕 1타"', i)}</label>
          </div>
          <label class="check"><input type="checkbox" data-f="link_ledger" data-e="${i}" ${e.link_ledger ? 'checked' : ''}> 가계부에도 지출로 남기기 <span class="muted">· 배드민턴</span></label>
        </div>`).join('')}

      <label class="lab">메모 <span class="muted">(선택)</span><textarea data-f="memo" maxlength="200" rows="2" class="box">${esc(st.memo)}</textarea></label>
      <datalist id="owd-ages">${AGE_GROUPS.map((a) => `<option value="${a}">`).join('')}</datalist>
      <datalist id="owd-grades">${GRADES.map((g) => `<option value="${g}">`).join('')}</datalist>
      <p class="error" data-error hidden></p>
      <button type="button" class="btn full" data-act="save">${saving ? '저장하는 중…' : '기록하기'}</button>`;
  }
  function collect() {
    box.querySelectorAll('[data-f]').forEach((el) => {
      const v = el.type === 'checkbox' ? el.checked : el.value;
      const f = el.dataset.f;
      if (el.dataset.m != null) st.entries[+el.dataset.e].matches[+el.dataset.m][f] = v;
      else if (el.dataset.e != null) st.entries[+el.dataset.e][f] = v;
      else st[f] = v;
    });
  }
  function paint() {
    const y = sheet.scrollTop;
    box.innerHTML = html();
    sheet.scrollTop = y;
  }
  const err = () => box.querySelector('[data-error]');
  const showError = (m) => { const el = err(); el.textContent = m; el.hidden = !m; if (m) el.scrollIntoView({ block: 'center' }); };

  // 스크린샷 → 자동 채우기
  box.addEventListener('change', async (e) => {
    if (e.target.matches('[data-shot-names]')) { local.setItem('owd-player-names', e.target.value.trim()); return; }
    if (!e.target.matches('[data-shot-file]')) return;
    const files = [...e.target.files].filter((f) => /^image\//.test(f.type)).slice(0, MAX_SHOTS);
    e.target.value = '';
    if (!files.length || shot.busy) return;
    collect();
    shot.busy = true; shot.done = false; paint(); showError('');
    try {
      const raw = await reader(files, (msg) => {
        if (!shot.busy) return;
        collect(); shot.step = msg; paint();
      });
      const saved = (local.getItem('owd-player-names') || '').split(/[,/·\s]+/).filter(Boolean);
      const got = fromReading(raw, [...p.members.map((m) => m.nickname), ...saved]);
      const t = got.tournament;
      for (const k of ['name', 'start_date', 'place', 'host']) if (t[k]) st[k] = t[k];
      let e0 = st.entries.find((x) => !x.matches.length && !x.age_group) || st.entries[st.entries.length - 1];
      if (e0.matches.length) { e0 = blankEntry(); st.entries.push(e0); }
      Object.assign(e0, { format: got.entry.format, group_no: got.entry.group_no || e0.group_no, age_group: got.entry.age_group || e0.age_group,
        grade: got.entry.grade || e0.grade, matches: got.entry.matches.map((m) => ({ ...m })) });
      if (got.entry.result !== 'pending') e0.result = got.entry.result;
      shot.notes = got.notes; shot.done = true;
    } catch (er) {
      showError(er.message || '사진을 읽지 못했어요. 직접 적어 주세요.');
    } finally {
      shot.busy = false; shot.step = ''; paint();
      if (shot.done) box.querySelector('[data-test=shot-notes]')?.scrollIntoView({ block: 'center' });
    }
  });

  box.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('[data-money]')) {
      const digits = el.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      el.value = digits ? formatNumber(Math.min(Number(digits), MAX_FEE)) : '';
    }
    if (el.dataset.f === 'score') {
      const tag = box.querySelector(`[data-wl="${el.dataset.e}-${el.dataset.m}"]`);
      const r = wl(el.value);
      tag.textContent = r; tag.className = `wl ${r === '승' ? 'win' : 'lose'}`;
    }
  });

  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    collect();
    const i = b.dataset.e != null ? +b.dataset.e : null;
    switch (b.dataset.act) {
      case 'shot': box.querySelector('[data-shot-file]').click(); return;
      case 'who': st.entries[i].who = b.dataset.v; if (b.dataset.v === 'both') st.entries[i].partner_name = ''; break;
      case 'event': st.entries[i].event = b.dataset.v; break;
      case 'result': st.entries[i].result = st.entries[i].result === b.dataset.v ? 'pending' : b.dataset.v; break;
      case 'age': {
        const e = st.entries[i];
        const set = new Set(parseAges(e.age_group));
        const v = Number(b.dataset.v);
        if (set.has(v)) set.delete(v); else set.add(v);
        e.age_group = formatAges([...set]);
        break;
      }
      case 'format': {
        const e = st.entries[i];
        if (e.format === b.dataset.v) break;
        e.format = b.dataset.v;
        e.matches.forEach((m) => { m.round = roundsOf(e)[0]; });
        if (e.format === 'league') { e.group_no = ''; e.group_rank = null; e.advance = null; }
        break;
      }
      case 'advance': {
        const e = st.entries[i];
        e.advance = e.advance === b.dataset.v ? null : b.dataset.v;
        break;
      }
      case 'grank': {
        const e = st.entries[i];
        const v = Number(b.dataset.v);
        e.group_rank = e.group_rank === v ? null : v;
        if (e.group_rank && e.group_rank > 2 && e.result === 'pending') e.result = 'group_out';   // 3·4위면 보통 예탈
        break;
      }
      case 'add-match': st.entries[i].matches.push(blankMatch(st.entries[i])); break;
      case 'del-match': st.entries[i].matches.splice(+b.dataset.m, 1); break;
      case 'add-entry': st.entries.push(blankEntry()); break;
      case 'del-entry': st.entries.splice(i, 1); break;
      case 'save': return save();
      default: return;
    }
    paint();
    if (b.dataset.act === 'add-match') {
      const rows = box.querySelectorAll(`[data-entry="${i}"] .match .club`);
      rows[rows.length - 1].focus();
    }
  });

  async function save() {
    if (saving) return;
    if (!st.name.trim()) return showError('대회명을 적어 주세요.');
    if (!isDate(st.start_date)) return showError('대회 날짜를 골라 주세요.');
    if (st.end_date && (!isDate(st.end_date) || st.end_date < st.start_date)) return showError('끝나는 날이 시작하는 날보다 앞이에요.');
    if (st.link && !/^https?:\/\//.test(st.link.trim())) return showError('요강 링크는 http 로 시작하는 주소로 적어 주세요.');
    const entries = [];
    for (const [i, e] of st.entries.entries()) {
      const fee = e.fee === '' ? 0 : parseWon(e.fee, MAX_FEE);
      if (fee == null) return showError('참가비를 숫자로 적어 주세요.');
      const gno = String(e.group_no ?? '').trim();
      if (e.format === 'groups' && gno && !/^\d{1,2}$/.test(gno)) return showError('예선 조 번호는 숫자로 적어 주세요 (예: 3).');
      const matches = [];
      for (const [j, m] of e.matches.entries()) {
        const where = `${st.entries.length > 1 ? `${i + 1}번째 출전 ` : ''}${j + 1}번째 경기`;
        if (!m.club.trim()) return showError(`${where}: 상대 클럽명을 적어 주세요.`);
        let sc;
        try { sc = parseScore(m.score); } catch (er) { return showError(`${where}: ${er.message}`); }
        matches.push({ round: m.round, club: m.club.trim(), names: m.names.trim(), ...sc });
      }
      entries.push({ id: e.id || undefined, who: e.who, event: e.event, age_group: e.age_group.trim(), grade: e.grade.trim(),
        partner_name: e.who === 'both' ? '' : e.partner_name.trim(), fee, result: e.result, prize: e.prize.trim(), memo: (e.memo || '').trim(),
        link_ledger: Boolean(e.link_ledger), matches,
        format: e.format, group_no: e.format === 'groups' && gno ? Number(gno) : null, group_rank: e.format === 'groups' ? e.group_rank : null, advance: e.format === 'groups' ? (e.advance || null) : null });
    }
    const payload = { name: st.name.trim(), start_date: st.start_date, end_date: st.end_date || null, place: st.place.trim(), host: st.host.trim(),
      link: st.link.trim(), memo: st.memo.trim(), entries };
    if (st.id) Object.assign(payload, { id: st.id, version: st.version });
    showError('');
    saving = true; paint();
    try {
      const r = await store.saveTournament(payload);
      close();
      onDone({ type: 'tourney-saved', id: r.id });
    } catch (er) {
      saving = false; paint();
      if (er instanceof ConflictError) {
        showError('짝꿍이 먼저 수정했어요. 닫고 최신 내용으로 다시 열어 주세요.');
        onDone({ type: 'refresh' });
      } else showError(er.message || '저장하지 못했어요. 다시 시도해 주세요.');
    }
  }
  paint();
  return { close, wrap };
}

/** 정기적금 · 예금 추가 · 수정 — 입력하는 동안 만기 때 받을 돈(세후 예상)을 바로 보여 줌 */
/** 투자 추가 · 수정 — 넣은 돈, 지금 평가금액 → 손익 · 수익률 */
export function openInvestSheet({ store, space, today, item = null, onDone }) {
  const p = people(space);
  const st = { kind: item ? item.kind : 'stock', owner: item ? item.owner : 'both', saving: false };
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>${item ? '투자 수정' : '투자 추가'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="segs">${Object.entries(INVEST_KINDS).map(([k, l]) => `<button type="button" data-kind="${k}">${l}</button>`).join('')}</div>
    <label class="lab">이름 <span class="muted">(종목 · 계좌)</span><input class="box" name="name" maxlength="20" placeholder="예: 삼성전자, 비트코인, ISA 계좌" value="${esc(item ? item.name : '')}"></label>
    <div class="lab">누구 것</div>
    <div class="segs">${[...p.members.map((m) => [m.user_id, m.nickname]), ['both', '둘이 같이']].map(([v, l]) => `<button type="button" data-owner="${esc(v)}">${esc(l)}</button>`).join('')}</div>
    <div class="two">
      <label class="lab">넣은 돈<input class="box" name="invested" data-money inputmode="numeric" placeholder="1,000,000" value="${item ? formatNumber(item.invested) : ''}"></label>
      <label class="lab">지금 평가금액<input class="box" name="value" data-money inputmode="numeric" placeholder="1,120,000" value="${item ? formatNumber(item.value) : ''}"></label>
    </div>
    <label class="lab">평가금액 확인한 날<input class="box" type="date" name="valued_on" value="${esc(today)}"></label>
    <div class="card prod-sum" data-preview></div>
    <label class="lab">메모 <span class="muted">(선택)</span><input class="box" name="memo" maxlength="60" value="${esc(item ? item.memo : '')}"></label>
    <p class="error" data-error hidden></p>
    <div class="row gap">${item ? '<button type="button" class="btn ghost danger" data-delete>지우기</button>' : ''}<button type="button" class="btn full" data-save>${item ? '수정 내용 저장' : '추가하기'}</button></div>
  `, item ? '투자 수정' : '투자 추가');
  const $ = (q) => wrap.querySelector(q);
  const err = $('[data-error]');
  const showError = (m) => { err.textContent = m; err.hidden = !m; };
  const read = () => ({ kind: st.kind, owner: st.owner, name: $('[name=name]').value.trim(), invested: parseWon($('[name=invested]').value, MAX_INVEST),
    value: parseWon($('[name=value]').value, MAX_VALUE), valued_on: $('[name=valued_on]').value, memo: $('[name=memo]').value.trim() });
  function paint() {
    wrap.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === st.kind));
    wrap.querySelectorAll('[data-owner]').forEach((b) => b.classList.toggle('on', b.dataset.owner === st.owner));
    const r = read();
    const pv = $('[data-preview]');
    if (r.invested > 0 && r.value != null) {
      const c = computeInvestment(r);
      pv.hidden = false;
      pv.innerHTML = `<div class="row"><span class="muted">손익</span><b class="won pl ${c.profit > 0 ? 'up' : c.profit < 0 ? 'down' : ''}">${c.profit > 0 ? '+' : ''}${esc(formatNumber(c.profit))}원 (${esc(c.rate)})</b></div>`;
    } else pv.hidden = true;
    $('[data-save]').disabled = st.saving;
  }
  wrap.addEventListener('input', (e) => {
    if (e.target.matches('[data-money]')) {
      const digits = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      e.target.value = digits ? formatNumber(Math.min(Number(digits), e.target.name === 'value' ? MAX_VALUE : MAX_INVEST)) : '';
    }
    paint();
  });
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.kind) { st.kind = t.dataset.kind; paint(); }
    if (t.dataset.owner) { st.owner = t.dataset.owner; paint(); }
    if (t.hasAttribute('data-save')) {
      if (st.saving) return;
      const r = read();
      if (!r.name) return showError('이름을 적어 주세요.');
      if (!r.invested) return showError('넣은 돈을 적어 주세요.');
      if (r.value == null) return showError('지금 평가금액을 적어 주세요. (0원이면 0)');
      showError(''); st.saving = true; paint();
      try {
        const row = await store.saveInvestment(item ? { ...r, id: item.id } : r, item ? item.version : null);
        close(); onDone({ type: 'invest-saved', row });
      } catch (er) {
        st.saving = false; paint();
        showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '저장하지 못했어요.'));
      }
    }
    if (t.hasAttribute('data-delete')) {
      t.disabled = true;
      try { const row = await store.deleteInvestment(item.id, item.version); close(); onDone({ type: 'invest-deleted', row }); }
      catch (er) { t.disabled = false; showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '지우지 못했어요.')); }
    }
  });
  paint();
  return { close, wrap };
}

export function openProductSheet({ store, space, today, product = null, onDone }) {
  const p = people(space);
  const st = {
    kind: product ? product.kind : 'installment',
    owner: product ? product.owner : 'both',
    tax: product ? product.tax : 'normal',
    saving: false,
  };
  const terms = [6, 12, 24, 36];
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>${product ? '적금·예금 수정' : '적금·예금 추가'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="seg">${Object.entries(KINDS).map(([k, v]) => `<button type="button" data-kind="${k}">${v}</button>`).join('')}</div>
    <label class="lab">이름 <span class="muted">(은행 · 상품)</span><input class="box" name="name" maxlength="20" placeholder="예: OO은행 결혼 적금" value="${esc(product ? product.name : '')}"></label>
    <div class="lab">누구 것</div>
    <div class="segs" data-owners>${[...p.members.map((m) => [m.user_id, m.nickname]), ['both', '둘이 같이']].map(([v, l]) => `<button type="button" data-owner="${esc(v)}">${esc(l)}</button>`).join('')}</div>
    <div class="two">
      <label class="lab" data-amount-label>월 납입액<input class="box" name="amount" data-money inputmode="numeric" placeholder="500,000" value="${product ? formatNumber(product.amount) : ''}"></label>
      <label class="lab">연 이율 (%)<input class="box" name="rate" inputmode="decimal" placeholder="3.5" value="${product ? formatRate(product.rate_bp).replace('%', '') : ''}"></label>
    </div>
    <div class="two">
      <label class="lab">가입일<input class="box" type="date" name="start" value="${esc(product ? product.start_date : today)}"></label>
      <label class="lab">만기일<input class="box" type="date" name="maturity" value="${esc(product ? product.maturity_date : addMonthsToDate(today, 12))}"></label>
    </div>
    <div class="segs mt2">${terms.map((n) => `<button type="button" data-term="${n}">${n}개월</button>`).join('')}</div>
    <div class="lab">이자 세금</div>
    <div class="segs">${Object.entries(TAX).map(([k, v]) => `<button type="button" data-tax="${k}">${v.label}</button>`).join('')}</div>
    <label class="lab">메모 <span class="muted">(선택)</span><input class="box" name="memo" maxlength="60" value="${esc(product ? product.memo : '')}"></label>
    <div class="preview" data-preview aria-live="polite"></div>
    <p class="error" data-error hidden></p>
    <div class="row gap">${product ? '<button type="button" class="btn ghost danger" data-delete>지우기</button>' : ''}<button type="button" class="btn full" data-save>${product ? '수정 내용 저장' : '추가하기'}</button></div>
  `, product ? '적금·예금 수정' : '적금·예금 추가');
  const $ = (q) => wrap.querySelector(q);
  const err = $('[data-error]');
  const showError = (m) => { err.textContent = m; err.hidden = !m; };

  function read() {
    const amount = parseWon($('[name=amount]').value);
    let rate_bp = null;
    try { rate_bp = parseRate($('[name=rate]').value); } catch { /* 아직 입력 중 */ }
    return { kind: st.kind, owner: st.owner, tax: st.tax, name: $('[name=name]').value.trim(), amount, rate_bp,
      start_date: $('[name=start]').value, maturity_date: $('[name=maturity]').value, memo: $('[name=memo]').value.trim() };
  }
  function paint() {
    wrap.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === st.kind));
    wrap.querySelectorAll('[data-owner]').forEach((b) => b.classList.toggle('on', b.dataset.owner === st.owner));
    wrap.querySelectorAll('[data-tax]').forEach((b) => b.classList.toggle('on', b.dataset.tax === st.tax));
    $('[data-amount-label]').firstChild.textContent = st.kind === 'installment' ? '월 납입액' : '맡긴 금액';
    const r = read();
    const ok = r.amount > 0 && r.rate_bp && isDate(r.start_date) && isDate(r.maturity_date) && r.maturity_date > r.start_date;
    $('[data-preview]').innerHTML = ok ? (() => {
      const c = computeProduct(r, today);
      return `<div class="row"><span>만기 때 받을 돈 <span class="muted small">(세후 예상)</span></span><b class="won" data-test="preview-total">${esc(formatNumber(c.total))}원</b></div>
        <div class="muted small">원금 ${esc(formatNumber(c.principal))} + 이자 ${esc(formatNumber(c.net))}${c.tax ? ` (세전 ${esc(formatNumber(c.gross))} − 세금 ${esc(formatNumber(c.tax))})` : ' (비과세)'}
        · ${c.matured ? '이미 만기' : `만기까지 ${esc(formatNumber(c.daysLeft))}일`}</div>`;
    })() : '<span class="muted small">금액 · 이율 · 날짜를 넣으면 만기 때 받을 돈을 계산해 드려요</span>';
    $('[data-save]').disabled = st.saving;
  }
  wrap.addEventListener('input', (e) => {
    if (e.target.matches('[data-money]')) {
      const digits = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      e.target.value = digits ? formatNumber(Math.min(Number(digits), 9_999_999_999)) : '';
    }
    paint();
  });
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.kind) { st.kind = t.dataset.kind; paint(); }
    if (t.dataset.owner) { st.owner = t.dataset.owner; paint(); }
    if (t.dataset.tax) { st.tax = t.dataset.tax; paint(); }
    if (t.dataset.term) {
      const start = $('[name=start]').value;
      if (isDate(start)) { $('[name=maturity]').value = addMonthsToDate(start, Number(t.dataset.term)); paint(); }
    }
    if (t.hasAttribute('data-save')) {
      if (st.saving) return;
      const r = read();
      if (!r.name) return showError('이름(은행·상품)을 적어 주세요.');
      if (!r.amount) return showError(st.kind === 'installment' ? '월 납입액을 적어 주세요.' : '맡긴 금액을 적어 주세요.');
      try { r.rate_bp = parseRate($('[name=rate]').value); } catch (er) { return showError(er.message); }
      if (!isDate(r.start_date) || !isDate(r.maturity_date)) return showError('가입일과 만기일을 골라 주세요.');
      if (r.maturity_date <= r.start_date) return showError('만기일은 가입일보다 뒤여야 해요.');
      showError('');
      st.saving = true; paint();
      try {
        const row = await store.saveProduct(product ? { ...r, id: product.id } : r, product ? product.version : null);
        close();
        onDone({ type: 'product-saved', row });
      } catch (er) {
        st.saving = false; paint();
        showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '저장하지 못했어요.'));
      }
    }
    if (t.hasAttribute('data-delete')) {
      t.disabled = true;
      try {
        const row = await store.deleteProduct(product.id, product.version);
        close();
        onDone({ type: 'product-deleted', row });
      } catch (er) {
        t.disabled = false;
        showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '지우지 못했어요.'));
      }
    }
  });
  paint();
  return { close, wrap };
}

/** '19:00' → '20:00' (23시 이후는 23:59) */
function plusHour(t) {
  const [h, m] = String(t || '19:00').split(':').map(Number);
  return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 캘린더 일정 추가·수정 — 둘 다 고치고 지울 수 있어요 */
export function openEventSheet({ store, space, date, event = null, onDone }) {
  const p = people(space);
  const st = { who: event ? event.who : space.me, allDay: event ? !event.at_time : true, repeat: (event && event.repeat) || 'none', saving: false };
  const startT = event && event.at_time ? event.at_time : '19:00';
  const endT = event && event.end_time ? event.end_time : plusHour(startT);
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>${event ? '일정 수정' : '일정 추가'}</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <label class="lab">일정<input class="box" name="title" maxlength="40" placeholder="예: 웨딩홀 상담, 야간 근무" value="${esc(event ? event.title : '')}"></label>
    <div class="lab">누구 일정</div>
    <div class="segs">${[...p.members.map((m) => [m.user_id, m.nickname]), ['both', '같이']].map(([v, l]) => `<button type="button" data-who="${esc(v)}">${esc(l)}</button>`).join('')}</div>
    <div class="two">
      <label class="lab">시작<input class="box" type="date" name="start" value="${esc(event ? event.start_date : date)}"></label>
      <label class="lab">끝 <span class="muted">(하루면 그대로)</span><input class="box" type="date" name="end" value="${esc(event ? event.end_date : date)}"></label>
    </div>
    <div class="segs mt2"><button type="button" data-allday="1">하루 종일</button><button type="button" data-allday="0">시간 정하기</button></div>
    <div class="two" data-timewrap>
      <label class="lab">시작 시간<input class="box" type="time" name="time" value="${esc(startT)}"></label>
      <label class="lab">끝 시간<input class="box" type="time" name="endtime" value="${esc(endT)}"></label>
    </div>
    <div class="lab">반복</div>
    <div class="segs" data-test="repeat">${Object.entries(REPEATS).map(([v, l]) => `<button type="button" data-repeat="${v}">${v === 'none' ? '한 번만' : esc(l)}</button>`).join('')}</div>
    <label class="lab" data-untilwrap>반복 끝나는 날 <span class="muted">(비우면 계속 반복)</span><input class="box" type="date" name="until" value="${esc(event && event.repeat_until ? event.repeat_until : '')}"></label>
    <label class="lab">메모 <span class="muted">(선택)</span><input class="box" name="memo" maxlength="100" value="${esc(event ? event.memo : '')}"></label>
    ${event && event.repeat && event.repeat !== 'none' ? '<p class="muted small">반복 일정을 고치거나 지우면 모든 회차에 함께 적용돼요.</p>' : ''}
    <p class="error" data-error hidden></p>
    <div class="row gap">${event ? '<button type="button" class="btn ghost danger" data-delete>지우기</button>' : ''}<button type="button" class="btn full" data-save>${event ? '수정 내용 저장' : '추가하기'}</button></div>
  `, event ? '일정 수정' : '일정 추가');
  const $ = (q) => wrap.querySelector(q);
  const err = $('[data-error]');
  const showError = (m) => { err.textContent = m; err.hidden = !m; };
  function paint() {
    wrap.querySelectorAll('[data-who]').forEach((b) => b.classList.toggle('on', b.dataset.who === st.who));
    wrap.querySelectorAll('[data-allday]').forEach((b) => b.classList.toggle('on', (b.dataset.allday === '1') === st.allDay));
    wrap.querySelectorAll('[data-repeat]').forEach((b) => b.classList.toggle('on', b.dataset.repeat === st.repeat));
    $('[data-timewrap]').hidden = st.allDay;
    $('[data-untilwrap]').hidden = st.repeat === 'none';
    $('[data-save]').disabled = st.saving;
  }
  wrap.addEventListener('change', (e) => {
    if (e.target.name === 'start') { const end = $('[name=end]'); if (!end.value || end.value < e.target.value) end.value = e.target.value; }
    // 시작 시간을 바꾸면 끝 시간이 앞서지 않게 한 시간 뒤로 맞춰 줘요
    if (e.target.name === 'time') { const et = $('[name=endtime]'); if (!et.value || et.value <= e.target.value) et.value = plusHour(e.target.value); }
  });
  wrap.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.who) { st.who = t.dataset.who; paint(); }
    if (t.dataset.allday) { st.allDay = t.dataset.allday === '1'; paint(); }
    if (t.dataset.repeat) { st.repeat = t.dataset.repeat; paint(); }
    if (t.hasAttribute('data-save')) {
      if (st.saving) return;
      const r = { who: st.who, title: $('[name=title]').value.trim(), start_date: $('[name=start]').value, end_date: $('[name=end]').value || $('[name=start]').value,
        at_time: st.allDay ? null : $('[name=time]').value, end_time: st.allDay ? null : ($('[name=endtime]').value || null),
        repeat: st.repeat, repeat_until: st.repeat === 'none' ? null : ($('[name=until]').value || null), memo: $('[name=memo]').value.trim() };
      if (!r.title) return showError('일정 이름을 적어 주세요.');
      if (!isDate(r.start_date)) return showError('날짜를 골라 주세요.');
      if (r.end_date < r.start_date) return showError('끝나는 날은 시작하는 날과 같거나 뒤여야 해요.');
      if (r.at_time && r.end_time && r.end_date === r.start_date && r.end_time <= r.at_time) return showError('끝 시간은 시작 시간보다 뒤여야 해요.');
      if (r.repeat_until && r.repeat_until < r.start_date) return showError('반복 끝나는 날은 시작하는 날과 같거나 뒤여야 해요.');
      showError('');
      st.saving = true; paint();
      try {
        const row = await store.saveEvent(event ? { ...r, id: event.id } : r, event ? event.version : null, event);
        close();
        onDone({ type: 'event-saved', row });
      } catch (er) {
        st.saving = false; paint();
        showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '저장하지 못했어요.'));
      }
    }
    if (t.hasAttribute('data-delete')) {
      t.disabled = true;
      try {
        const row = await store.deleteEvent(event.id, event.version);
        close();
        onDone({ type: 'event-deleted', row });
      } catch (er) {
        t.disabled = false;
        showError(er instanceof ConflictError ? '짝꿍이 먼저 수정했어요. 닫고 다시 열어 주세요.' : (er.message || '지우지 못했어요.'));
      }
    }
  });
  paint();
  setTimeout(() => { if (!event) $('[name=title]').focus(); }, 50);
  return { close, wrap };
}

/** 가계부 분류 추가 (예: 운동) — 가계부 위 분류 줄의 "+ 추가" */
export function openCategorySheet({ store, space, onDone }) {
  const st = { kind: 'expense', saving: false };
  const PALETTE = ['#6C8EBF', '#E07A5F', '#3D9970', '#D4A017', '#8E6C8A', '#5FA8A0', '#C06C84'];
  const { wrap, close } = frame(`
    <div class="sheet-head"><b>분류 추가</b><button class="icon" data-close aria-label="닫기">×</button></div>
    <div class="seg"><button type="button" data-kind="expense">지출</button><button type="button" data-kind="income">수입</button></div>
    <input class="box mt" name="name" maxlength="12" placeholder="새 분류 이름 (예: 운동)" aria-label="새 분류 이름">
    <p class="error" data-error hidden></p>
    <button type="button" class="btn full" data-save>추가하기</button>
    <div class="section-title">분류 숨기기 · 꺼내기 <span class="muted">(기록은 그대로 남아요)</span></div>
    <div class="catman" data-have data-test="cat-manage"></div>`, '분류 추가 · 숨기기');
  const $ = (q) => wrap.querySelector(q);
  const showError = (m) => { const e = $('[data-error]'); e.textContent = m; e.hidden = !m; };
  const paint = () => {
    wrap.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === st.kind));
    $('[data-have]').innerHTML = space.categories.filter((c) => c.kind === st.kind).sort((a, b) => a.sort - b.sort).map((c) => `<div class="row ${c.hidden ? 'off' : ''}">
      <span><i class="dot" style="background:${safeColor(c.color)}"></i> ${esc(c.name)}${c.hidden ? ' <span class="muted small">숨김</span>' : ''}</span>
      <button type="button" class="btn small ${c.hidden ? '' : 'ghost'}" data-hide="${esc(c.id)}">${c.hidden ? '꺼내기' : '숨기기'}</button></div>`).join('');
    $('[data-save]').disabled = st.saving;
  };
  async function save() {
    if (st.saving) return;
    const name = $('[name=name]').value.trim();
    if (!name) return showError('새 분류 이름을 적어 주세요.');
    if (space.categories.some((c) => c.kind === st.kind && c.name === name)) return showError('이미 있는 분류예요.');
    st.saving = true; paint();
    try {
      const mine = space.categories.filter((c) => c.kind === st.kind);
      const row = await store.addCategory({ kind: st.kind, name, color: PALETTE[space.categories.length % PALETTE.length], sort: Math.max(0, ...mine.map((c) => c.sort)) + 1 });
      close();
      onDone({ type: 'category-added', row });
    } catch (e) {
      st.saving = false; paint();
      showError(e.message || '분류를 추가하지 못했어요.');
    }
  }
  wrap.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.kind) { st.kind = t.dataset.kind; paint(); }
    if (t.hasAttribute('data-save')) save();
    if (t.dataset.hide) {
      const c = space.categories.find((x) => x.id === t.dataset.hide);
      if (!c) return;
      t.disabled = true;
      store.setCategoryHidden(c.id, !c.hidden).then((row) => {
        c.hidden = row.hidden; paint();
        onDone({ type: 'category-hidden', row, quiet: true });
      }).catch((er) => { t.disabled = false; showError(er.message || '바꾸지 못했어요.'); });
    }
  });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.name === 'name') { e.preventDefault(); save(); } });
  paint();
  setTimeout(() => $('[name=name]').focus(), 50);
  return { close, wrap };
}
