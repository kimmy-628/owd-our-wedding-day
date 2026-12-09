// 체험 모드 저장소 — 이 기기(브라우저)에만 저장한다.
// 탭마다 "지금 사람"을 따로 기억해서, 탭 두 개를 열면 폰 두 대처럼 지민·도윤을 각각 해 볼 수 있다.
// 규칙(금액 범위, 분류·결제자 검사, version 충돌, 지우기=표시만)은 Supabase DB 와 똑같이 맞춘다.
import { ConflictError, ValidationError } from './errors.js';
import { checkEvent } from '../lib/calendar.js';
import { checkInvestment } from '../lib/invest.js';
import { blobStore } from './blob-store.js';
import { thumbPath } from '../lib/photos.js';
import { MAX_AMOUNT, MAX_GOAL } from '../lib/money.js';
import { today as seoulToday, addDays, monthOf, addMonths, isDate } from '../lib/dates.js';
import { TOPICS } from '../lib/board.js';
import { EVENTS, RESULT, checkMatch, MAX_FEE, ADVANCE } from '../lib/badminton.js';

const KEY = 'wedding-demo-v1';
const WHO = 'wedding-demo-user';
const TX_FIELDS = ['kind', 'amount', 'category_id', 'spent_on', 'paid_by', 'memo', 'deleted_at'];
const SV_FIELDS = ['amount', 'saved_on', 'saved_by', 'memo', 'deleted_at'];
const COUPLE_FIELDS = ['wedding_date', 'wedding_target', 'anniversary', 'show_contribution'];

export const DEMO_USERS = [
  { user_id: 'demo-jimin', nickname: '민' },
  { user_id: 'demo-doyun', nickname: '재민' },
];

const CATEGORIES = [
  ['expense', '식비', '#E2657A'], ['expense', '카페·간식', '#C98A5B'], ['expense', '데이트·문화', '#F2B45A'],
  ['expense', '여행', '#9C8CE0'], ['expense', '교통', '#7FA7C9'], ['expense', '선물', '#B57BC9'],
  ['expense', '생활', '#8FA37A'], ['expense', '결혼 준비', '#4FAE92'], ['expense', '기타', '#A39A9E'],
  ['expense', '배드민턴', '#4C8FD6'],
  ['income', '월급', '#4FAE92'], ['income', '기타 수입', '#7FA7C9'],
];

export class LocalStore {
  constructor({ storage = globalThis.localStorage, tabStorage = globalThis.sessionStorage,
    now = () => new Date(), uuid = () => globalThis.crypto.randomUUID(), win = globalThis.window } = {}) {
    this.mode = 'demo';
    this.storage = storage;
    this.tab = tabStorage;
    this.now = now;
    this.uuid = uuid;
    this.listeners = new Set();
    if (win && win.addEventListener) {
      // 다른 탭(=다른 폰)에서 바뀌면 바로 알림
      win.addEventListener('storage', (e) => { if (e.key === KEY) this._emit(); });
    }
  }

  // ── 내부 ──
  _read() {
    const raw = this.storage.getItem(KEY);
    if (!raw) return null;
    let db;
    try { db = JSON.parse(raw); } catch { throw new Error('체험 데이터가 손상됐어요. 체험 데이터를 지우고 다시 시작해 주세요.'); }
    if (this._upgrade(db)) this.storage.setItem(KEY, JSON.stringify(db));   // 1차 체험 데이터를 2차 모양으로 (한 번만)
    return db;
  }
  _upgrade(db) {
    let changed = false;
    for (const k of ['posts', 'comments', 'seen', 'tournaments', 'entries', 'products', 'retros', 'events', 'investments', 'photos']) if (!Array.isArray(db[k])) { db[k] = []; changed = true; }
    for (const r of db.retros) if (r.cheers == null) { r.cheers = r.status === 'done' ? 3 : 0; changed = true; }
    // 체험 모드 이름: 지민·도윤 → 민·재민 (예전 체험 데이터도)
    const rename = { '지민': '민', '도윤': '재민' };
    for (const m of db.members) if (m.user_id.startsWith('demo-') && rename[m.nickname]) { m.nickname = rename[m.nickname]; changed = true; }
    if (!db.categories.some((c) => c.kind === 'expense' && c.name === '배드민턴')) {
      db.categories.push({ id: this.uuid(), couple_id: db.couple.id, kind: 'expense', name: '배드민턴', color: '#4C8FD6', sort: 10 });
      changed = true;
    }
    return changed;
  }
  _write(db) {
    this.storage.setItem(KEY, JSON.stringify(db));
    this._emit();
  }
  _emit() { for (const fn of this.listeners) fn(); }
  _db() {
    const db = this._read();
    if (!db) throw new ValidationError('체험 공간이 없어요. 처음 화면에서 시작해 주세요.');
    return db;
  }
  _me(db) {
    const id = this.tab.getItem(WHO);
    return db.members.some((m) => m.user_id === id) ? id : db.members[0].user_id;
  }
  _stamp() { return this.now().toISOString(); }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  // ── 로그인 대신 ──
  async session() {
    const db = this._read();
    return db ? { userId: this._me(db), demo: true } : null;
  }
  async startDemo({ sample = true } = {}) {
    const t = seoulToday(this.now());
    const cid = this.uuid();
    const db = {
      couple: { id: cid, wedding_date: null, wedding_target: null, anniversary: null, show_contribution: true, version: 1 },
      members: DEMO_USERS.map((u) => ({ ...u, couple_id: cid })),
      categories: CATEGORIES.map(([kind, name, color], i) => ({ id: this.uuid(), couple_id: cid, kind, name, color, sort: i })),
      transactions: [], savings: [], goal: null,
      posts: [], comments: [], seen: [], tournaments: [], entries: [], products: [], retros: [], events: [], investments: [], photos: [],
    };
    this.tab.setItem(WHO, DEMO_USERS[0].user_id);
    if (sample) this._fillSample(db, t);
    this._write(db);
  }
  async reset() {
    await blobStore.clear().catch(() => {});
    this.storage.removeItem(KEY);
    this.tab.removeItem(WHO);
    this._emit();
  }
  async switchUser() {
    const db = this._db();
    const other = db.members.find((m) => m.user_id !== this._me(db));
    this.tab.setItem(WHO, other.user_id);
    this._emit();
    return other;
  }
  async signOut() { /* 체험 모드에는 로그아웃이 없음 */ }

  // ── 공간 ──
  async loadSpace() {
    const db = this._read();
    if (!db) return null;
    return {
      couple: { ...db.couple }, members: db.members.map((m) => ({ ...m })),
      categories: db.categories.map((c) => ({ ...c })), goal: db.goal ? { ...db.goal } : null, me: this._me(db),
    };
  }
  async currentInvite() { return null; }
  async newInvite() { throw new ValidationError('체험 모드에서는 두 사람이 이미 연결돼 있어요.'); }

  async updateCouple(patch, version) {
    const db = this._db();
    if (db.couple.version !== version) throw new ConflictError({ ...db.couple });
    for (const k of Object.keys(patch)) if (!COUPLE_FIELDS.includes(k)) throw new ValidationError(`바꿀 수 없는 항목: ${k}`);
    if (patch.wedding_date && !isDate(patch.wedding_date)) throw new ValidationError('결혼 날짜가 올바르지 않아요.');
    if (patch.anniversary && !isDate(patch.anniversary)) throw new ValidationError('만난 날이 올바르지 않아요.');
    if (patch.wedding_target && patch.wedding_target.length > 40) throw new ValidationError('목표 시기는 40자까지 적을 수 있어요.');
    Object.assign(db.couple, patch, { version: version + 1 });
    this._write(db);
    return { ...db.couple };
  }
  async renameMe(nickname) {
    const db = this._db();
    const n = String(nickname || '').trim();
    if (n.length < 1 || n.length > 12) throw new ValidationError('이름은 1~12글자로 적어 주세요');
    db.members.find((m) => m.user_id === this._me(db)).nickname = n;
    this._write(db);
  }

  // ── 분류 추가 (예: 운동) ──
  async addCategory({ kind, name, color }) {
    const db = this._db();
    const n = String(name || '').trim();
    if (!['expense', 'income'].includes(kind)) throw new ValidationError('지출/수입 종류가 올바르지 않아요');
    if (n.length < 1 || n.length > 12) throw new ValidationError('분류 이름은 1~12글자로 적어 주세요');
    if (db.categories.some((c) => c.kind === kind && c.name === n)) throw new ValidationError('이미 있는 분류예요');
    const sort = Math.max(0, ...db.categories.filter((c) => c.kind === kind).map((c) => c.sort)) + 1;
    const row = { id: this.uuid(), couple_id: db.couple.id, kind, name: n, color: /^#[0-9A-Fa-f]{6}$/.test(color || '') ? color : '#6C8EBF', sort };
    db.categories.push(row);
    this._write(db);
    return { ...row };
  }

  /** 분류 숨기기 · 꺼내기 (기록은 그대로) */
  async setCategoryHidden(id, hidden) {
    const db = this._db();
    const c = db.categories.find((x) => x.id === id);
    if (!c) throw new ValidationError('분류를 찾지 못했어요');
    c.hidden = Boolean(hidden);
    this._write(db);
    return { ...c };
  }

  // ── 가계부 ──
  async listTransactions(from, to) {
    const db = this._db();
    return db.transactions.filter((t) => !t.deleted_at && t.spent_on >= from && t.spent_on <= to).map((t) => ({ ...t }));
  }
  _checkTx(db, row) {
    if (!['expense', 'income'].includes(row.kind)) throw new ValidationError('지출/수입 종류가 올바르지 않아요');
    if (!Number.isSafeInteger(row.amount) || row.amount < 1 || row.amount > MAX_AMOUNT) throw new ValidationError('금액은 1원부터 99억 9999만 9999원까지예요');
    if (!isDate(row.spent_on)) throw new ValidationError('날짜가 올바르지 않아요');
    if ((row.memo || '').length > 60) throw new ValidationError('메모는 60자까지 적을 수 있어요');
    const cat = db.categories.find((c) => c.id === row.category_id);
    if (!cat || cat.kind !== row.kind) throw new ValidationError('분류가 이 공간의 것이 아니거나 지출/수입 종류가 맞지 않아요');
    if (row.paid_by !== 'together' && !db.members.some((m) => m.user_id === row.paid_by)) throw new ValidationError('누가 냈는지가 이 공간의 멤버가 아니에요');
  }
  async addTransaction(data) {
    const db = this._db();
    const me = this._me(db);
    const row = {
      id: this.uuid(), couple_id: db.couple.id, kind: data.kind, amount: data.amount, category_id: data.category_id,
      spent_on: data.spent_on, paid_by: data.paid_by, memo: (data.memo || '').trim(),
      created_by: me, updated_by: null, created_at: this._stamp(), updated_at: this._stamp(), version: 1, deleted_at: null,
    };
    this._checkTx(db, row);
    db.transactions.push(row);
    this._write(db);
    return { ...row };
  }
  async updateTransaction(id, version, patch) {
    return this._update('transactions', TX_FIELDS, id, version, patch, (db, row) => this._checkTx(db, row));
  }
  async deleteTransaction(id, version) { return this.updateTransaction(id, version, { deleted_at: this._stamp() }); }
  async restoreTransaction(id, version) { return this.updateTransaction(id, version, { deleted_at: null }); }
  async getTransaction(id) {
    const t = this._db().transactions.find((x) => x.id === id);
    return t ? { ...t } : null;
  }

  _update(table, fields, id, version, patch, check) {
    const db = this._db();
    const list = db[table];
    const i = list.findIndex((x) => x.id === id);
    if (i < 0 || list[i].version !== version) throw new ConflictError(i < 0 ? null : { ...list[i] });
    for (const k of Object.keys(patch)) if (!fields.includes(k)) throw new ValidationError(`바꿀 수 없는 항목: ${k}`);
    const next = { ...list[i], ...patch, version: version + 1, updated_at: this._stamp(), updated_by: this._me(db) };
    if (typeof next.memo === 'string') next.memo = next.memo.trim();
    check(db, next);
    list[i] = next;
    this._write(db);
    return { ...next };
  }

  // ── 저축 ──
  async listSavings() { return this._db().savings.filter((s) => !s.deleted_at).map((s) => ({ ...s })); }
  _checkSaving(db, row) {
    if (!Number.isSafeInteger(row.amount) || row.amount < 1 || row.amount > MAX_AMOUNT) throw new ValidationError('금액은 1원부터 99억 9999만 9999원까지예요');
    if (!isDate(row.saved_on)) throw new ValidationError('날짜가 올바르지 않아요');
    if ((row.memo || '').length > 60) throw new ValidationError('메모는 60자까지 적을 수 있어요');
    if (!db.members.some((m) => m.user_id === row.saved_by)) throw new ValidationError('저축한 사람이 이 공간의 멤버가 아니에요');
  }
  async addSaving(data) {
    const db = this._db();
    const row = {
      id: this.uuid(), couple_id: db.couple.id, amount: data.amount, saved_on: data.saved_on, saved_by: data.saved_by,
      memo: (data.memo || '').trim(), created_by: this._me(db), updated_by: null,
      created_at: this._stamp(), updated_at: this._stamp(), version: 1, deleted_at: null,
    };
    this._checkSaving(db, row);
    db.savings.push(row);
    this._write(db);
    return { ...row };
  }
  async deleteSaving(id, version) {
    return this._update('savings', SV_FIELDS, id, version, { deleted_at: this._stamp() }, (db, r) => this._checkSaving(db, r));
  }
  async restoreSaving(id, version) {
    return this._update('savings', SV_FIELDS, id, version, { deleted_at: null }, (db, r) => this._checkSaving(db, r));
  }
  async saveGoal(goal, version) {
    const db = this._db();
    if ((db.goal ? db.goal.version : null) !== (version ?? null)) throw new ConflictError(db.goal ? { ...db.goal } : null);
    const { target_amount, target_date = null, start_amount = 0 } = goal;
    if (!Number.isSafeInteger(target_amount) || target_amount < 1 || target_amount > MAX_GOAL) throw new ValidationError('목표 금액을 확인해 주세요');
    if (!Number.isSafeInteger(start_amount) || start_amount < 0 || start_amount > MAX_GOAL) throw new ValidationError('지금까지 모은 금액을 확인해 주세요');
    if (target_date && !isDate(target_date)) throw new ValidationError('목표 날짜가 올바르지 않아요');
    db.goal = { couple_id: db.couple.id, target_amount, target_date, start_amount, version: (version ?? 0) + 1 };
    this._write(db);
    return { ...db.goal };
  }

  // ── 게시판 ──
  async listPosts() { return this._db().posts.filter((p) => !p.deleted_at).map((p) => ({ ...p })); }
  async listComments() { return this._db().comments.filter((c) => !c.deleted_at).map((c) => ({ ...c })); }
  async listSeen() {
    const db = this._db();
    const me = this._me(db);
    return Object.fromEntries(db.seen.filter((x) => x.user_id === me).map((x) => [x.post_id, x.seen_at]));
  }
  _checkPost(p) {
    if (!TOPICS[p.topic]) throw new ValidationError('말머리를 골라 주세요');
    if ((p.title || '').length > 40) throw new ValidationError('제목은 40자까지예요');
    const body = (p.body || '').trim();
    if (body.length < 1 || body.length > 2000) throw new ValidationError('내용을 1~2,000자로 적어 주세요');
    if ((p.decision || '').length > 80) throw new ValidationError('정한 내용은 80자까지예요');
  }
  _newPost(db, author, data, at) {
    const row = { id: this.uuid(), couple_id: db.couple.id, author, topic: data.topic || 'free', title: (data.title || '').trim(),
      body: (data.body || '').trim(), notice: Boolean(data.notice), decided_at: null, decision: '',
      created_at: at, updated_at: at, version: 1, deleted_at: null };
    this._checkPost(row);
    db.posts.push(row);
    return row;
  }
  async addPost(data) {
    const db = this._db();
    const row = this._newPost(db, this._me(db), data, this._stamp());
    this._write(db);
    return { ...row };
  }
  _mine(db, list, id, version, what) {
    const row = db[list].find((x) => x.id === id);
    if (!row || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    if ((row.author ?? row.uploaded_by) !== this._me(db)) throw new ValidationError(list === 'photos' ? '내가 올린 사진만 수정하거나 지울 수 있어요' : `내가 쓴 ${what}만 수정하거나 지울 수 있어요`);
    return row;
  }
  async updatePost(id, version, patch) {
    const db = this._db();
    const row = this._mine(db, 'posts', id, version, '글');
    if (row.deleted_at) throw new ConflictError(null);
    const next = { ...row, topic: patch.topic ?? row.topic, title: (patch.title ?? row.title).trim(), body: (patch.body ?? row.body).trim(),
      notice: patch.notice ?? row.notice };
    this._checkPost(next);
    Object.assign(row, next, { version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async deletePost(id, version) {
    const db = this._db();
    const row = this._mine(db, 'posts', id, version, '글');
    Object.assign(row, { deleted_at: this._stamp(), version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async restorePost(id, version) {
    const db = this._db();
    const row = this._mine(db, 'posts', id, version, '글');
    Object.assign(row, { deleted_at: null, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  /** 공지 · 정했어요 — 둘 다 바꿀 수 있음 */
  async setPostFlags(id, version, { notice = null, decided = null, decision = null } = {}) {
    const db = this._db();
    const row = db.posts.find((x) => x.id === id);
    if (!row || row.deleted_at || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    const next = { ...row };
    if (notice !== null) next.notice = Boolean(notice);
    if (decided === true) { next.decided_at = row.decided_at || this._stamp(); if (decision !== null) next.decision = String(decision).trim(); }
    if (decided === false) { next.decided_at = null; next.decision = ''; }
    this._checkPost(next);
    Object.assign(row, next, { version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  _newComment(db, author, post_id, body, at) {
    const post = db.posts.find((p) => p.id === post_id && !p.deleted_at);
    if (!post) throw new ValidationError('이 글에는 댓글을 달 수 없어요 (지워졌거나 다른 공간의 글)');
    const b = String(body || '').trim();
    if (b.length < 1 || b.length > 500) throw new ValidationError('댓글을 1~500자로 적어 주세요');
    const row = { id: this.uuid(), post_id, couple_id: db.couple.id, author, body: b, created_at: at, updated_at: at, version: 1, deleted_at: null };
    db.comments.push(row);
    return row;
  }
  async addComment({ post_id, body }) {
    const db = this._db();
    const row = this._newComment(db, this._me(db), post_id, body, this._stamp());
    this._write(db);
    return { ...row };
  }
  async deleteComment(id, version) {
    const db = this._db();
    const row = this._mine(db, 'comments', id, version, '댓글');
    Object.assign(row, { deleted_at: this._stamp(), version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async restoreComment(id, version) {
    const db = this._db();
    const row = this._mine(db, 'comments', id, version, '댓글');
    Object.assign(row, { deleted_at: null, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async markPostSeen(post_id) {
    const db = this._db();
    const me = this._me(db);
    const at = this._stamp();
    const row = db.seen.find((x) => x.user_id === me && x.post_id === post_id);
    if (row) row.seen_at = at; else db.seen.push({ couple_id: db.couple.id, user_id: me, post_id, seen_at: at });
    this.storage.setItem(KEY, JSON.stringify(db));   // 본 표시는 다른 탭을 깨우지 않음
  }

  // ── 배드민턴 ──
  async listTournaments() {
    const db = this._db();
    return db.tournaments.filter((t) => !t.deleted_at).map((t) => ({
      ...t,
      entries: db.entries.filter((e) => e.tournament_id === t.id && !e.deleted_at).sort((a, b) => a.sort - b.sort)
        .map((e) => JSON.parse(JSON.stringify(e))),
    }));
  }
  async saveTournament(p) {
    const db = this._db();
    const out = this._saveTournament(db, p, this._me(db), this._stamp());
    this._write(db);
    return out;
  }
  /** DB 함수 save_tournament 와 같은 규칙. 먼저 전부 검사하고, 통과하면 그때 바꾼다 (중간에 실패해도 반쯤 저장되지 않게) */
  _saveTournament(db, p, me, ts) {
    const name = String(p.name || '').trim();
    if (name.length < 1 || name.length > 40) throw new ValidationError('대회명을 적어 주세요 (40자까지)');
    if (!isDate(p.start_date)) throw new ValidationError('대회 날짜를 골라 주세요');
    if (p.end_date && (!isDate(p.end_date) || p.end_date < p.start_date)) throw new ValidationError('끝나는 날이 시작하는 날보다 앞이에요');
    const place = String(p.place || '').trim(); const host = String(p.host || '').trim();
    const link = String(p.link || '').trim(); const memo = String(p.memo || '').trim();
    if (place.length > 40 || host.length > 40) throw new ValidationError('장소·주최는 40자까지예요');
    if (link && (!/^https?:\/\//.test(link) || link.length > 300)) throw new ValidationError('링크는 http 로 시작하는 주소로 적어 주세요');
    if (memo.length > 200) throw new ValidationError('메모는 200자까지예요');
    if (!Array.isArray(p.entries) || !p.entries.length) throw new ValidationError('출전 종목을 하나 이상 적어 주세요');
    if (p.entries.length > 10) throw new ValidationError('출전 종목은 10개까지예요');

    let t = null;
    if (p.id) {
      t = db.tournaments.find((x) => x.id === p.id);
      if (!t || t.deleted_at || t.version !== p.version) throw new ConflictError(t ? { ...t } : null);
    }
    const clean = p.entries.map((e) => {
      if (e.who !== 'both' && !db.members.some((m) => m.user_id === e.who)) throw new ValidationError('출전한 사람이 이 공간의 멤버가 아니에요');
      if (!EVENTS[e.event]) throw new ValidationError('종목(남복·여복·혼복)을 골라 주세요');
      const fee = e.fee == null || e.fee === '' ? 0 : e.fee;
      if (!Number.isSafeInteger(fee) || fee < 0 || fee > MAX_FEE) throw new ValidationError('참가비를 확인해 주세요');
      const result = e.result || 'pending';
      if (!RESULT[result]) throw new ValidationError('결과를 골라 주세요');
      const c = {
        id: e.id || null, who: e.who, event: e.event, age_group: String(e.age_group || '').trim(), grade: String(e.grade || '').trim(),
        partner_name: String(e.partner_name || '').trim(), fee, result, prize: String(e.prize || '').trim(), memo: String(e.memo || '').trim(),
        matches: (e.matches || []).map((m) => ({ round: String(m.round || ''), club: String(m.club || '').trim(), names: String(m.names || '').trim(), us: [...m.us], them: [...m.them] })),
        link_ledger: e.link_ledger !== false,
        format: e.format === 'league' ? 'league' : 'groups',
        group_no: e.group_no == null || e.group_no === '' ? null : Number(e.group_no),
        group_rank: e.group_rank == null || e.group_rank === '' ? null : Number(e.group_rank),
        advance: e.format === 'league' || !e.advance ? null : e.advance,
      };
      if (c.advance && !ADVANCE[c.advance]) throw new ValidationError('본선 진출 방식을 확인해 주세요');
      if (c.group_no != null && (!Number.isInteger(c.group_no) || c.group_no < 1 || c.group_no > 99)) throw new ValidationError('예선 조 번호는 1~99 로 적어 주세요');
      if (c.group_rank != null && (!Number.isInteger(c.group_rank) || c.group_rank < 1 || c.group_rank > 10)) throw new ValidationError('조 순위를 확인해 주세요');
      if (c.age_group.length > 20 || c.grade.length > 10) throw new ValidationError('연령대는 20자, 급수는 10자까지예요');
      if (c.partner_name.length > 12) throw new ValidationError('파트너 이름은 12자까지예요');
      if (c.prize.length > 40) throw new ValidationError('상품은 40자까지예요');
      if (c.memo.length > 60) throw new ValidationError('종목 메모는 60자까지예요');
      if (c.matches.length > 20) throw new ValidationError('경기는 20개까지예요');
      for (const m of c.matches) { try { checkMatch(m); } catch (err) { throw new ValidationError(err.message); } }
      if (c.id) {
        const cur = db.entries.find((x) => x.id === c.id);
        if (!cur || cur.deleted_at || !t || cur.tournament_id !== t.id) throw new ConflictError(null);
      }
      return c;
    });

    // ── 여기부터 바꾸기 ──
    const fields = { name, start_date: p.start_date, end_date: p.end_date || null, place, host, link, memo };
    if (t) Object.assign(t, fields, { version: t.version + 1, updated_at: ts });
    else {
      t = { id: this.uuid(), couple_id: db.couple.id, ...fields, created_by: me, created_at: ts, updated_at: ts, version: 1, deleted_at: null };
      db.tournaments.push(t);
    }
    let cat = db.categories.find((c) => c.kind === 'expense' && c.name === '배드민턴');
    if (!cat) { cat = { id: this.uuid(), couple_id: db.couple.id, kind: 'expense', name: '배드민턴', color: '#4C8FD6', sort: 10 }; db.categories.push(cat); }
    const keep = new Set();
    const killTx = (txid) => {
      const tx = db.transactions.find((x) => x.id === txid);
      if (tx && !tx.deleted_at) Object.assign(tx, { deleted_at: ts, version: tx.version + 1, updated_at: ts, updated_by: me });
    };
    clean.forEach((c, i) => {
      let e;
      if (c.id) {
        e = db.entries.find((x) => x.id === c.id);
        Object.assign(e, { ...c, id: e.id, sort: i + 1, updated_at: ts });
      } else {
        e = { ...c, id: this.uuid(), tournament_id: t.id, couple_id: db.couple.id, transaction_id: null, sort: i + 1, created_at: ts, updated_at: ts, deleted_at: null };
        db.entries.push(e);
      }
      keep.add(e.id);
      const payer = e.who === 'both' ? 'together' : e.who;
      const note = `${t.name} · ${EVENTS[e.event]} 참가비`.slice(0, 60);
      if (e.link_ledger && e.fee > 0) {
        if (!e.transaction_id) {
          const tx = { id: this.uuid(), couple_id: db.couple.id, kind: 'expense', amount: e.fee, category_id: cat.id, spent_on: t.start_date,
            paid_by: payer, memo: note, created_by: me, updated_by: null, created_at: ts, updated_at: ts, version: 1, deleted_at: null };
          db.transactions.push(tx);
          e.transaction_id = tx.id;
        } else {
          const tx = db.transactions.find((x) => x.id === e.transaction_id);
          if (tx && !tx.deleted_at && (tx.amount !== e.fee || tx.spent_on !== t.start_date || tx.paid_by !== payer || tx.memo !== note || tx.category_id !== cat.id)) {
            Object.assign(tx, { amount: e.fee, spent_on: t.start_date, paid_by: payer, memo: note, category_id: cat.id, version: tx.version + 1, updated_at: ts, updated_by: me });
          }
        }
      } else if (e.transaction_id) {
        killTx(e.transaction_id);
        e.transaction_id = null;
      }
    });
    for (const e of db.entries) {
      if (e.tournament_id === t.id && !e.deleted_at && !keep.has(e.id)) {
        if (e.transaction_id) killTx(e.transaction_id);
        e.deleted_at = ts;
      }
    }
    return { id: t.id, version: t.version };
  }
  async deleteTournament(id, version) {
    const db = this._db();
    const t = db.tournaments.find((x) => x.id === id);
    if (!t || t.deleted_at || t.version !== version) throw new ConflictError(t ? { ...t } : null);
    const ts = this._stamp();
    const me = this._me(db);
    Object.assign(t, { deleted_at: ts, version: version + 1, updated_at: ts });
    for (const e of db.entries) {
      if (e.tournament_id !== id || e.deleted_at) continue;
      e.deleted_at = ts;
      const tx = e.transaction_id && db.transactions.find((x) => x.id === e.transaction_id);
      if (tx && !tx.deleted_at) Object.assign(tx, { deleted_at: ts, version: tx.version + 1, updated_at: ts, updated_by: me });
    }
    this._write(db);
    return { id, version: t.version };
  }
  async restoreTournament(id, version) {
    const db = this._db();
    const t = db.tournaments.find((x) => x.id === id);
    if (!t || !t.deleted_at || t.version !== version) throw new ConflictError(t ? { ...t } : null);
    const ts = t.deleted_at;
    const me = this._me(db);
    Object.assign(t, { deleted_at: null, version: version + 1, updated_at: this._stamp() });
    for (const e of db.entries) {
      if (e.tournament_id !== id || e.deleted_at !== ts) continue;
      e.deleted_at = null;
      const tx = e.transaction_id && db.transactions.find((x) => x.id === e.transaction_id);
      if (tx && tx.deleted_at === ts) Object.assign(tx, { deleted_at: null, version: tx.version + 1, updated_at: this._stamp(), updated_by: me });
    }
    this._write(db);
    return { id, version: t.version };
  }

  // ── 대회 회고 (잘한 점 · 부족한 점 · 개선할 점) ──
  async listRetros() { return this._db().retros.filter((r) => !r.deleted_at).map((r) => ({ ...r })); }
  _newRetro(db, author, { tournament_id, kind, body }, at) {
    if (!['good', 'bad', 'try'].includes(kind)) throw new ValidationError('잘한 점 · 부족한 점 · 개선할 점 중에 골라 주세요');
    const b = String(body || '').trim();
    if (b.length < 1 || b.length > 200) throw new ValidationError('회고는 1~200자로 적어 주세요');
    if (!db.tournaments.some((t) => t.id === tournament_id && !t.deleted_at)) throw new ValidationError('이 대회에는 회고를 남길 수 없어요 (지워졌거나 다른 공간의 대회)');
    const row = { id: this.uuid(), couple_id: db.couple.id, tournament_id, author, kind, body: b, status: 'open', done_at: null, cheers: 0,
      created_at: at, updated_at: at, version: 1, deleted_at: null };
    db.retros.push(row);
    return row;
  }
  async addRetro(data) {
    const db = this._db();
    const row = this._newRetro(db, this._me(db), data, this._stamp());
    this._write(db);
    return { ...row };
  }
  /** 개선할 점 '좋아졌어요': 쓴 사람이 아닌 짝꿍만 한 번에 ±1, 3번이면 연습 과제에서 빠짐(done) */
  async cheerRetro(id, version, delta = 1) {
    const db = this._db();
    const row = db.retros.find((x) => x.id === id);
    if (!row || row.deleted_at || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    if (row.kind !== 'try') throw new ValidationError('좋아졌어요는 개선할 점에만 누를 수 있어요');
    if (row.author === this._me(db)) throw new ValidationError('내가 쓴 과제는 짝꿍이 눌러 줘야 해요');
    const cheers = (row.cheers || 0) + (delta < 0 ? -1 : 1);
    if (cheers < 0 || cheers > 3) throw new ValidationError('좋아졌어요는 0~3번이에요');
    const status = cheers >= 3 ? 'done' : 'open';
    Object.assign(row, { cheers, status, done_at: status === 'done' ? (row.done_at || this._stamp()) : null, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async deleteRetro(id, version) { return this._flipRetro(id, version, this._stamp()); }
  async restoreRetro(id, version) { return this._flipRetro(id, version, null); }
  _flipRetro(id, version, deleted_at) {
    const db = this._db();
    const row = this._mine(db, 'retros', id, version, '회고');
    Object.assign(row, { deleted_at, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }

  // ── 함께 보는 캘린더 (둘 다 고치고 지울 수 있음) ──
  async listEvents() { return this._db().events.filter((e) => !e.deleted_at).map((e) => ({ ...e })); }
  _newEvent(db, by, data, at) {
    let f;
    try { f = checkEvent(data, db.members.map((m) => m.user_id)); } catch (er) { throw new ValidationError(er.message); }
    const row = { id: this.uuid(), couple_id: db.couple.id, created_by: by, ...f, created_at: at, updated_at: at, version: 1, deleted_at: null };
    db.events.push(row);
    return row;
  }
  async saveEvent(data, version = null) {
    const db = this._db();
    if (!data.id) { const row = this._newEvent(db, this._me(db), data, this._stamp()); this._write(db); return { ...row }; }
    const row = db.events.find((x) => x.id === data.id);
    if (!row || row.deleted_at || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    let f;
    try { f = checkEvent(data, db.members.map((m) => m.user_id)); } catch (er) { throw new ValidationError(er.message); }
    Object.assign(row, f, { version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async deleteEvent(id, version) { return this._flipEvent(id, version, this._stamp()); }
  async restoreEvent(id, version) { return this._flipEvent(id, version, null); }
  _flipEvent(id, version, deleted_at) {
    const db = this._db();
    const row = db.events.find((x) => x.id === id);
    if (!row || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    Object.assign(row, { deleted_at, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }

  // ── 정기적금 · 예금 ──
  async listProducts() { return this._db().products.filter((p) => !p.deleted_at).map((p) => ({ ...p })); }
  _checkProduct(db, r) {
    if (!['installment', 'deposit'].includes(r.kind)) throw new ValidationError('적금인지 예금인지 골라 주세요');
    if (r.name.length < 1 || r.name.length > 20) throw new ValidationError('이름(은행·상품)을 1~20자로 적어 주세요');
    if (r.owner !== 'both' && !db.members.some((m) => m.user_id === r.owner)) throw new ValidationError('누구 것인지가 이 공간의 멤버가 아니에요');
    if (!Number.isSafeInteger(r.amount) || r.amount < 1 || r.amount > MAX_AMOUNT) throw new ValidationError('금액을 확인해 주세요');
    if (!Number.isInteger(r.rate_bp) || r.rate_bp < 1 || r.rate_bp > 2000) throw new ValidationError('연 이율은 0.01% ~ 20% 사이로 적어 주세요');
    if (!isDate(r.start_date) || !isDate(r.maturity_date)) throw new ValidationError('가입일과 만기일을 골라 주세요');
    if (r.maturity_date <= r.start_date) throw new ValidationError('만기일은 가입일보다 뒤여야 해요');
    if (!['normal', 'free'].includes(r.tax)) throw new ValidationError('과세 방식을 골라 주세요');
    if ((r.memo || '').length > 60) throw new ValidationError('메모는 60자까지예요');
  }
  async saveProduct(data, version = null) {
    const db = this._db();
    const ts = this._stamp();
    const fields = { kind: data.kind, name: String(data.name || '').trim(), owner: data.owner, amount: data.amount, rate_bp: data.rate_bp,
      start_date: data.start_date, maturity_date: data.maturity_date, tax: data.tax || 'normal', memo: String(data.memo || '').trim() };
    this._checkProduct(db, fields);
    if (data.id) {
      const row = db.products.find((x) => x.id === data.id);
      if (!row || row.deleted_at || row.version !== version) throw new ConflictError(row ? { ...row } : null);
      Object.assign(row, fields, { version: version + 1, updated_at: ts });
      this._write(db);
      return { ...row };
    }
    const row = { id: this.uuid(), couple_id: db.couple.id, ...fields, created_by: this._me(db), created_at: ts, updated_at: ts, version: 1, deleted_at: null };
    db.products.push(row);
    this._write(db);
    return { ...row };
  }
  async deleteProduct(id, version) { return this._flipProduct(id, version, this._stamp()); }
  async restoreProduct(id, version) { return this._flipProduct(id, version, null); }
  _flipProduct(id, version, deleted_at) {
    const db = this._db();
    const row = db.products.find((x) => x.id === id);
    if (!row || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    Object.assign(row, { deleted_at, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }

  // ── 앨범 (체험: 사진 파일은 이 브라우저 IndexedDB) ──
  async listPhotos() { return this._db().photos.filter((x) => !x.deleted_at).map((x) => ({ ...x })); }
  async addPhoto({ full, thumb, caption = '', taken_on = null, width = null, height = null }) {
    const db = this._db();
    const cap = String(caption || '').trim();
    if (cap.length > 100) throw new ValidationError('설명은 100자까지예요');
    if (!full || !thumb) throw new ValidationError('사진을 골라 주세요');
    const id = this.uuid();
    const path = `${db.couple.id}/${id}.jpg`;
    await blobStore.put(path, full);
    await blobStore.put(thumbPath(path), thumb);
    const ts = this._stamp();
    const row = { id, couple_id: db.couple.id, uploaded_by: this._me(db), path, caption: cap, taken_on: isDate(taken_on) ? taken_on : null,
      width, height, created_at: ts, updated_at: ts, version: 1, deleted_at: null };
    const fresh = this._db();   // 사진 넣는 사이 짝꿍 탭이 바꿨을 수 있어 다시 읽기
    fresh.photos.push(row);
    this._write(fresh);
    return { ...row };
  }
  /** 경로들 → 보여 줄 주소 (이 탭에서만 쓰는 blob: 주소) */
  async photoUrls(paths) {
    this._urls = this._urls || new Map();
    const out = {};
    for (const p of paths) {
      if (!this._urls.has(p)) {
        const b = await blobStore.get(p).catch(() => null);
        if (b) this._urls.set(p, URL.createObjectURL(b));
      }
      if (this._urls.has(p)) out[p] = this._urls.get(p);
    }
    return out;
  }
  async updatePhoto(id, version, { caption }) {
    const db = this._db();
    const row = this._mine(db, 'photos', id, version, '사진');
    const cap = String(caption || '').trim();
    if (cap.length > 100) throw new ValidationError('설명은 100자까지예요');
    Object.assign(row, { caption: cap, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }
  async deletePhoto(id, version) {
    const db = this._db();
    const row = this._mine(db, 'photos', id, version, '사진');
    Object.assign(row, { deleted_at: this._stamp(), version: version + 1, updated_at: this._stamp() });
    this._write(db);
    await blobStore.del(row.path).catch(() => {});
    await blobStore.del(thumbPath(row.path)).catch(() => {});
    return { ...row };
  }

  // ── 투자 (주식 · 코인 · 펀드) ──
  async listInvestments() { return this._db().investments.filter((x) => !x.deleted_at).map((x) => ({ ...x })); }
  _invFields(db, data) {
    try { return checkInvestment(data, db.members.map((m) => m.user_id), isDate); } catch (er) { throw new ValidationError(er.message); }
  }
  async saveInvestment(data, version = null) {
    const db = this._db();
    const ts = this._stamp();
    const f = this._invFields(db, data);
    if (data.id) {
      const row = db.investments.find((x) => x.id === data.id);
      if (!row || row.deleted_at || row.version !== version) throw new ConflictError(row ? { ...row } : null);
      Object.assign(row, f, { version: version + 1, updated_at: ts });
      this._write(db);
      return { ...row };
    }
    const row = { id: this.uuid(), couple_id: db.couple.id, ...f, created_by: this._me(db), created_at: ts, updated_at: ts, version: 1, deleted_at: null };
    db.investments.push(row);
    this._write(db);
    return { ...row };
  }
  async deleteInvestment(id, version) { return this._flipInv(id, version, this._stamp()); }
  async restoreInvestment(id, version) { return this._flipInv(id, version, null); }
  _flipInv(id, version, deleted_at) {
    const db = this._db();
    const row = db.investments.find((x) => x.id === id);
    if (!row || row.version !== version) throw new ConflictError(row ? { ...row } : null);
    Object.assign(row, { deleted_at, version: version + 1, updated_at: this._stamp() });
    this._write(db);
    return { ...row };
  }

  // ── 체험용 예시 데이터 (오늘 날짜 기준으로 만든다) ──
  _fillSample(db, t) {
    const [A, B] = DEMO_USERS.map((u) => u.user_id);
    const cat = (name) => db.categories.find((c) => c.name === name).id;
    const month = monthOf(t);
    const first = `${month}-01`;
    const clamp = (d) => (d < first ? first : d);
    const thisWedding = `${addMonths(month, 23)}-11`;
    db.couple.wedding_date = thisWedding;
    db.couple.anniversary = addDays(t, -1023);
    const tx = (daysAgo, name, amount, paid_by, memo, by, kind = 'expense', keepMonth = true) => {
      const spent = keepMonth ? clamp(addDays(t, -daysAgo)) : addDays(t, -daysAgo);
      db.transactions.push({
        id: this.uuid(), couple_id: db.couple.id, kind, amount, category_id: cat(name), spent_on: spent, paid_by, memo,
        created_by: by, updated_by: null, created_at: `${spent}T03:00:00.000Z`, updated_at: `${spent}T03:00:00.000Z`, version: 1, deleted_at: null,
      });
    };
    tx(0, '식비', 9000, A, '을지로 국밥', A);
    tx(1, '식비', 48000, 'together', '성수 파스타', B);
    tx(1, '카페·간식', 12500, B, '디저트', B);
    tx(1, '데이트·문화', 28000, A, '영화 2매', A);
    tx(2, '교통', 14200, B, '택시', B);
    tx(2, '선물', 55000, 'together', '어머님 생신 꽃', A);
    tx(4, '결혼 준비', 6000, A, '웨딩박람회 주차', A);
    tx(5, '여행', 250000, 'together', '강릉 1박', B);
    tx(35, '식비', 62000, 'together', '기념일 저녁', A, 'expense', false);
    tx(40, '생활', 33000, B, '세제·휴지', B, 'expense', false);

    const amounts = [1_800_000, 2_050_000, 1_900_000, 2_300_000, 2_100_000];
    amounts.forEach((amount, i) => {
      const m = addMonths(month, i - 5);
      db.savings.push({ id: this.uuid(), couple_id: db.couple.id, amount, saved_on: `${m}-25`, saved_by: i % 2 ? B : A, memo: '월 저축',
        created_by: A, updated_by: null, created_at: `${m}-25T03:00:00.000Z`, updated_at: `${m}-25T03:00:00.000Z`, version: 1, deleted_at: null });
    });
    db.goal = { couple_id: db.couple.id, target_amount: 70_000_000, target_date: null, start_amount: 13_850_000, version: 1 };

    // 적금 · 예금 예시
    db.products.push(
      { id: this.uuid(), couple_id: db.couple.id, kind: 'installment', name: '결혼 자금 적금', owner: 'both', amount: 500_000, rate_bp: 350,
        start_date: `${addMonths(month, -3)}-10`, maturity_date: `${addMonths(month, 9)}-10`, tax: 'normal', memo: '둘이 반씩',
        created_by: A, created_at: `${addMonths(month, -3)}-10T03:00:00.000Z`, updated_at: `${addMonths(month, -3)}-10T03:00:00.000Z`, version: 1, deleted_at: null },
      { id: this.uuid(), couple_id: db.couple.id, kind: 'deposit', name: '전세 자금 예금', owner: A, amount: 10_000_000, rate_bp: 320,
        start_date: `${addMonths(month, -8)}-02`, maturity_date: `${addMonths(month, 4)}-02`, tax: 'normal', memo: '',
        created_by: A, created_at: `${addMonths(month, -8)}-02T03:00:00.000Z`, updated_at: `${addMonths(month, -8)}-02T03:00:00.000Z`, version: 1, deleted_at: null },
    );

    // 2차: 게시판
    const at = (daysAgo, hh = '03') => `${addDays(t, -daysAgo)}T${hh}:00:00.000Z`;
    const p1 = this._newPost(db, A, { topic: 'info', title: '대회 나갈 때 챙길 것', body: '라켓 2개, 여분 그립, 셔틀콕 한 통, 무릎 보호대, 바나나, 물 2병', notice: true }, at(17));
    this._newComment(db, B, p1.id, '여분 양말도!', at(16));
    const p2 = this._newPost(db, B, { topic: 'decide', title: '신혼여행 어디로 갈까?', body: '후보: 발리, 하와이, 스위스.\n각자 가고 싶은 이유랑 걱정되는 점 적어 보자!' }, at(0, '00'));
    this._newComment(db, A, p2.id, '난 발리! 대회 끝나고 바로 가도 덜 피곤할 것 같아.', at(0, '01'));
    const p3 = this._newPost(db, A, { topic: 'decide', title: '웨딩박람회 언제 갈까', body: '1월 중에 한 번 가 보자. 주말 대회 없는 날로!' }, at(6));
    Object.assign(p3, { decided_at: at(5), decision: '1월 둘째 주 일요일' });
    this._newPost(db, B, { topic: 'opinion', title: '대회 매주 나가는 거 괜찮을까', body: '참가비가 꽤 나와서, 한 달에 두세 번으로 줄이면 어떨까 해서.' }, at(1));
    db.seen.push({ couple_id: db.couple.id, user_id: B, post_id: p3.id, seen_at: at(5) }, { couple_id: db.couple.id, user_id: A, post_id: p1.id, seen_at: at(16) });

    // 2차: 배드민턴 (참가비는 가계부에도 자동으로)
    const m = (round, club, us, them, names = '') => ({ round, club, names, us, them });
    const save = (p, daysAgo) => this._saveTournament(db, p, A, at(daysAgo));
    save({ name: '가을 클럽 대항전', start_date: addDays(t, -70), place: '시민체육관', entries: [
      { who: 'both', event: 'XD', age_group: '30대', grade: 'D', fee: 40000, result: 'win', prize: '라켓 가방', format: 'groups', group_no: 2, group_rank: 1,
        matches: [m('예선', '스매시클럽', [25], [18]), m('예선', '한강A', [25], [22]), m('8강', '드롭샷', [25], [20]), m('4강', '콕콕', [25], [21]), m('결승', '셔틀러스', [25], [23])] },
    ] }, 70);
    save({ name: '한강 클럽 오픈', start_date: addDays(t, -9), place: '한강체육관', entries: [
      { who: 'both', event: 'XD', age_group: '30대', grade: 'C', fee: 40000, result: 'runner_up', format: 'groups', group_no: 5, group_rank: 1, advance: 'top1',
        matches: [m('예선', '스매시클럽', [25], [21]), m('예선', '라이트닝', [22], [25]), m('4강', '한강A', [25], [19]), m('결승', '드롭샷', [21], [25])] },
    ] }, 9);
    save({ name: '구청장배 생활체육 대회', start_date: addDays(t, -2), place: '구민체육센터', entries: [
      { who: 'both', event: 'XD', age_group: '30대', grade: 'C', fee: 40000, result: 'third', format: 'groups', group_no: 3, group_rank: 2, advance: 'top2',
        matches: [m('예선', '스매시클럽', [25], [21]), m('예선', '드롭샷', [25], [17]), m('8강', '콕콕', [25], [22]), m('4강', '한강A', [21, 21, 18], [23, 19, 21])] },
    ] }, 2);
    save({ name: '동네 클럽 풀리그', start_date: addDays(t, -30), place: '구민체육센터', entries: [
      { who: 'both', event: 'XD', age_group: '30대', grade: 'C', fee: 30000, result: 'fourth', format: 'league',
        matches: [m('풀리그', '스매시클럽', [25], [20]), m('풀리그', '라이트닝', [19], [25]), m('풀리그', '콕콕', [23], [25]), m('풀리그', '드롭샷', [25], [24])] },
    ] }, 30);
    const tid = (name) => db.tournaments.find((x) => x.name === name).id;
    const r = (name, who, kind, body, daysAgo, done = false, cheers = 0) => {
      const row = this._newRetro(db, who, { tournament_id: tid(name), kind, body }, at(daysAgo));
      if (done) Object.assign(row, { status: 'done', cheers: 3, done_at: at(Math.max(0, daysAgo - 3)) });
      else if (cheers) row.cheers = cheers;
    };
    r('가을 클럽 대항전', A, 'try', '서브 리시브를 낮게 — 띄우면 바로 스매시 맞음', 69, true);
    r('한강 클럽 오픈', A, 'good', '네트 앞 푸시가 잘 들어갔어', 8);
    r('한강 클럽 오픈', B, 'bad', '결승 후반에 체력이 떨어져서 뒤 커버가 늦었음', 8);
    r('한강 클럽 오픈', B, 'try', '주 2회 인터벌 줄넘기로 체력 올리기', 8);
    r('구청장배 생활체육 대회', A, 'bad', '4강 3세트에서 실수가 연달아 나옴', 1);
    r('구청장배 생활체육 대회', B, 'good', '로테이션 콜이 확실히 좋아졌어', 1);
    r('구청장배 생활체육 대회', A, 'try', '듀스 상황에서는 무리한 스매시 대신 클리어로 길게', 1);
    r('구청장배 생활체육 대회', B, 'try', '리시브 후 바로 앞으로 — 네트 앞 자리 비우지 않기', 1, false, 1);
    r('동네 클럽 풀리그', A, 'try', '헤어핀은 낮게, 라켓 면을 세워서', 29, false, 2);
    r('동네 클럽 풀리그', B, 'try', '서브 전에 사인 맞추기', 29);

    // 투자 예시
    for (const [kind, name, owner, invested, value] of [['stock', 'ETF 적립 (S&P500)', 'both', 6_000_000, 6_870_000], ['stock', '삼성전자', A, 2_400_000, 2_172_000], ['coin', '비트코인', B, 1_000_000, 1_315_000]]) {
      db.investments.push({ id: this.uuid(), couple_id: db.couple.id, kind, name, owner, invested, value, valued_on: addDays(t, -2), memo: '',
        created_by: A, created_at: at(0), updated_at: at(0), version: 1, deleted_at: null });
    }
    // 캘린더: 서로의 일정
    const ev = (who, title, from, to = from, at_time = null, memo = '') => this._newEvent(db, who === B ? B : A, { who, title, start_date: addDays(t, from), end_date: addDays(t, to), at_time, memo }, at(0));
    ev(A, '회사 회식', 1, 1, '19:00');
    ev(B, '야간 근무', 2, 3);
    ev('both', '웨딩홀 상담', 3, 3, '14:00', '보증 인원 물어보기');
    ev(A, '친구 결혼식', 12, 12, '12:30', '축의금 챙기기');
    ev('both', '부모님 식사', 19, 19, '18:00');
    ev(B, '출장 (부산)', 8, 10);

    save({ name: '겨울 혼복 리그', start_date: addDays(t, 5), place: '시민체육관', entries: [
      { who: 'both', event: 'XD', age_group: '30대', grade: 'C', fee: 40000, result: 'pending', format: 'groups', matches: [] },
    ] }, 0);
  }
}
