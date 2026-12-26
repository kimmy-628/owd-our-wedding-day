// 실제 모드 저장소 — Supabase 와 HTTP 로 직접 이야기한다 (따로 설치할 라이브러리 없음).
// 권한·검사는 DB(supabase/migrations/0001_init.sql)가 하고, 여기서는 실패를 정확히 구분해서 알린다.
import { ConflictError, AuthError, NetworkError, ValidationError } from './errors.js';
import { thumbPath } from '../lib/photos.js';

const SESSION_KEY = 'wedding-session-v1';
const POLL_MS = 5000;

export class SupabaseStore {
  constructor({ url, anonKey, fetchImpl = globalThis.fetch.bind(globalThis), storage = globalThis.localStorage,
    doc = globalThis.document, now = () => Date.now() }) {
    if (!url || !anonKey) throw new Error('Supabase 주소와 공개 키(anon key)가 필요해요 (src/config.js)');
    this.mode = 'cloud';
    this.url = url.replace(/\/+$/, '');
    this.key = anonKey;
    this.fetch = fetchImpl;
    this.storage = storage;
    this.doc = doc;
    this.now = now;
    this.listeners = new Set();
    this.timer = null;
    this.refreshing = null;
    this.coupleId = null;
    this.me = null;
  }

  // ── 세션 ──
  _session() {
    try { return JSON.parse(this.storage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
  }
  _saveSession(s) {
    if (!s) { this.storage.removeItem(SESSION_KEY); return null; }
    const session = {
      access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: s.expires_at ? s.expires_at * 1000 : this.now() + (s.expires_in || 3600) * 1000,
      user: { id: s.user.id, email: s.user.email },
    };
    this.storage.setItem(SESSION_KEY, JSON.stringify(session));
    return session;
  }

  async _raw(path, { method = 'GET', body, token, headers = {} } = {}) {
    let res;
    try {
      res = await this.fetch(this.url + path, {
        method,
        headers: {
          apikey: this.key,
          // 로그인했으면 그 사람 토큰. 아니면 예전 anon 키(eyJ…)만 Bearer 로, 새 공개 키(sb_publishable_…)는 apikey 하나로 충분
          ...(token ? { Authorization: `Bearer ${token}` } : /^eyJ/.test(this.key) ? { Authorization: `Bearer ${this.key}` } : {}),
          'Content-Type': 'application/json',
          ...headers,
        },
        body: body === undefined ? undefined : (typeof Blob !== 'undefined' && body instanceof Blob) ? body : JSON.stringify(body),
      });
    } catch {
      throw new NetworkError();
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
    return { status: res.status, ok: res.ok, data };
  }

  _message(data, fallback) {
    const m = data && (data.message || data.msg || data.error_description || data.error);
    return m ? String(m) : fallback;
  }

  async _refresh() {
    if (this.refreshing) return this.refreshing;
    const s = this._session();
    if (!s) throw new AuthError('로그인이 필요해요.');
    this.refreshing = (async () => {
      const r = await this._raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } });
      if (!r.ok) { this._saveSession(null); throw new AuthError(); }
      return this._saveSession(r.data);
    })();
    try { return await this.refreshing; } finally { this.refreshing = null; }
  }

  async _token() {
    let s = this._session();
    if (!s) throw new AuthError('로그인이 필요해요.');
    if (s.expires_at - 60_000 < this.now()) s = await this._refresh();
    return s.access_token;
  }

  /** 로그인한 상태로 REST 요청. 401 이면 한 번만 토큰을 새로 받아 다시 시도 */
  async _api(path, opts = {}) {
    let r = await this._raw(path, { ...opts, token: await this._token() });
    if (r.status === 401) r = await this._raw(path, { ...opts, token: (await this._refresh()).access_token });
    if (r.status === 401 || r.status === 403 && /JWT/i.test(this._message(r.data, ''))) throw new AuthError();
    if (!r.ok) throw new ValidationError(this._message(r.data, `저장하지 못했어요 (오류 ${r.status})`));
    return r.data;
  }

  /** 대회 결과 스크린샷 읽기 — 서버 함수(read-screenshot)가 AI 로 글자를 읽어 JSON 글자로 돌려줘요 */
  async readScreenshots(images) {
    const r = await this._api('/functions/v1/read-screenshot', { method: 'POST', body: { couple_id: this._need(), images } });
    return r.text;
  }

  async session() {
    const s = this._session();
    return s ? { userId: s.user.id, email: s.user.email } : null;
  }
  async signIn(email, password) {
    const r = await this._raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    if (!r.ok) throw new ValidationError(r.status === 400 ? '이메일 또는 비밀번호가 맞지 않아요.' : this._message(r.data, '로그인하지 못했어요.'));
    this._saveSession(r.data);
    return this.session();
  }
  async signUp(email, password) {
    const r = await this._raw('/auth/v1/signup', { method: 'POST', body: { email, password } });
    if (!r.ok) throw new ValidationError(this._message(r.data, '가입하지 못했어요.'));
    if (!r.data.access_token) return { needsConfirm: true };   // 이메일 확인이 켜져 있는 경우
    this._saveSession(r.data);
    return this.session();
  }
  async signOut() {
    const s = this._session();
    this._saveSession(null);
    this.coupleId = null;
    if (s) { try { await this._raw('/auth/v1/logout', { method: 'POST', token: s.access_token }); } catch { /* 이미 기기에서는 로그아웃됨 */ } }
  }

  // ── 실시간 대신 5초마다 확인 (화면이 보일 때만) ──
  subscribe(fn) {
    this.listeners.add(fn);
    if (!this.timer) {
      const tick = () => { if (!this.doc || this.doc.visibilityState === 'visible') for (const l of this.listeners) l(); };
      this.timer = setInterval(tick, POLL_MS);
      this._onVisible = () => { if (this.doc.visibilityState === 'visible') tick(); };
      if (this.doc) this.doc.addEventListener('visibilitychange', this._onVisible);
    }
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size && this.timer) {
        clearInterval(this.timer); this.timer = null;
        if (this.doc) this.doc.removeEventListener('visibilitychange', this._onVisible);
      }
    };
  }

  // ── 공간 ──
  async loadSpace() {
    const [couples, members, categories, goals] = await Promise.all([
      this._api('/rest/v1/couples?select=*'),
      this._api('/rest/v1/couple_members?select=couple_id,user_id,nickname&order=joined_at'),
      this._api('/rest/v1/categories?select=*&order=kind,sort'),
      this._api('/rest/v1/savings_goal?select=*'),
    ]);
    if (!couples.length) { this.coupleId = null; return null; }
    this.coupleId = couples[0].id;
    this.me = (await this.session()).userId;
    return { couple: couples[0], members, categories, goal: goals[0] || null, me: this.me };
  }
  async createSpace(nickname) { return this._api('/rest/v1/rpc/create_couple', { method: 'POST', body: { p_nickname: nickname } }); }
  async joinSpace(code, nickname) { return this._api('/rest/v1/rpc/join_couple', { method: 'POST', body: { p_code: code, p_nickname: nickname } }); }
  async newInvite() { return this._api('/rest/v1/rpc/new_invite', { method: 'POST', body: {} }); }
  async currentInvite() {
    const nowIso = new Date(this.now()).toISOString();
    const rows = await this._api(`/rest/v1/invites?select=code,expires_at&used_by=is.null&expires_at=gt.${encodeURIComponent(nowIso)}&order=expires_at.desc&limit=1`);
    return rows[0] || null;
  }
  _need() { if (!this.coupleId) throw new ValidationError('우리 공간을 먼저 불러와 주세요.'); return this.coupleId; }

  /** version 이 맞을 때만 고친다. 0건이면 짝꿍이 먼저 고친 것 → 최신 값을 담아 ConflictError */
  async _patch(table, id, version, patch) {
    const rows = await this._api(`/rest/v1/${table}?id=eq.${encodeURIComponent(id)}&version=eq.${Number(version)}`,
      { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } });
    if (rows.length === 1) return rows[0];
    const latest = await this._api(`/rest/v1/${table}?id=eq.${encodeURIComponent(id)}&select=*`);
    throw new ConflictError(latest[0] || null);
  }

  async updateCouple(patch, version) {
    const rows = await this._api(`/rest/v1/couples?id=eq.${this._need()}&version=eq.${Number(version)}`,
      { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } });
    if (rows.length !== 1) throw new ConflictError(null);
    return rows[0];
  }
  async renameMe(nickname) {
    await this._api(`/rest/v1/couple_members?user_id=eq.${encodeURIComponent(this.me)}`, { method: 'PATCH', body: { nickname: String(nickname).trim() } });
  }

  // ── 분류 추가 (예: 운동) — DB 에도 같은 이름 금지(unique)·길이 검사가 있음 ──
  async setCategoryHidden(id, hidden) {
    const rows = await this._api(`/rest/v1/categories?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { hidden: Boolean(hidden) }, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async addCategory({ kind, name, color, sort }) {
    const n = String(name || '').trim();
    if (n.length < 1 || n.length > 12) throw new ValidationError('분류 이름은 1~12글자로 적어 주세요');
    try {
      const rows = await this._api('/rest/v1/categories', { method: 'POST',
        body: { couple_id: this._need(), kind, name: n, color: /^#[0-9A-Fa-f]{6}$/.test(color || '') ? color : '#6C8EBF', sort: sort || 50 },
        headers: { Prefer: 'return=representation' } });
      return rows[0];
    } catch (e) {
      if (e instanceof ValidationError && /duplicate|23505|unique/i.test(e.message)) throw new ValidationError('이미 있는 분류예요');
      throw e;
    }
  }

  // ── 가계부 ──
  async listTransactions(from, to) {
    return this._api(`/rest/v1/transactions?select=*&deleted_at=is.null&spent_on=gte.${from}&spent_on=lte.${to}&order=spent_on.desc,created_at.desc`);
  }
  async getTransaction(id) {
    const rows = await this._api(`/rest/v1/transactions?id=eq.${encodeURIComponent(id)}&select=*`);
    return rows[0] || null;
  }
  async addTransaction(data) {
    const body = { couple_id: this._need(), kind: data.kind, amount: data.amount, category_id: data.category_id,
      spent_on: data.spent_on, paid_by: data.paid_by, memo: (data.memo || '').trim() };
    const rows = await this._api('/rest/v1/transactions', { method: 'POST', body, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async updateTransaction(id, version, patch) { return this._patch('transactions', id, version, patch); }
  async deleteTransaction(id, version) { return this._patch('transactions', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreTransaction(id, version) { return this._patch('transactions', id, version, { deleted_at: null }); }

  // ── 저축 ──
  async listSavings() { return this._api('/rest/v1/savings_entries?select=*&deleted_at=is.null&order=saved_on.desc,created_at.desc'); }
  async addSaving(data) {
    const body = { couple_id: this._need(), amount: data.amount, saved_on: data.saved_on, saved_by: data.saved_by, memo: (data.memo || '').trim() };
    const rows = await this._api('/rest/v1/savings_entries', { method: 'POST', body, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async deleteSaving(id, version) { return this._patch('savings_entries', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreSaving(id, version) { return this._patch('savings_entries', id, version, { deleted_at: null }); }
  /** RPC 호출. DB 가 'CONFLICT ...' 로 거절하면 ConflictError 로 */
  async _rpc(name, body) {
    try {
      return await this._api(`/rest/v1/rpc/${name}`, { method: 'POST', body });
    } catch (e) {
      if (e instanceof ValidationError && /^CONFLICT/.test(e.message)) throw new ConflictError(null);
      throw e;
    }
  }

  // ── 게시판 ──
  async listPosts() { return this._api('/rest/v1/posts?select=*&deleted_at=is.null&order=created_at.desc'); }
  async listComments() { return this._api('/rest/v1/comments?select=*&deleted_at=is.null&order=created_at'); }
  async listSeen() {
    const rows = await this._api(`/rest/v1/post_seen?select=post_id,seen_at&user_id=eq.${encodeURIComponent(this.me)}`);
    return Object.fromEntries(rows.map((r) => [r.post_id, r.seen_at]));
  }
  async addPost(data) {
    const body = { couple_id: this._need(), topic: data.topic || 'free', title: (data.title || '').trim(), body: (data.body || '').trim(), notice: Boolean(data.notice) };
    const rows = await this._api('/rest/v1/posts', { method: 'POST', body, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async updatePost(id, version, patch) {
    const body = {};
    for (const k of ['topic', 'title', 'body', 'notice']) if (patch[k] !== undefined) body[k] = typeof patch[k] === 'string' ? patch[k].trim() : patch[k];
    return this._patch('posts', id, version, body);
  }
  async deletePost(id, version) { return this._patch('posts', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restorePost(id, version) { return this._patch('posts', id, version, { deleted_at: null }); }
  async setPostFlags(id, version, { notice = null, decided = null, decision = null } = {}) {
    return this._rpc('set_post_flags', { p_id: id, p_version: version, p_notice: notice, p_decided: decided, p_decision: decision });
  }
  async addComment({ post_id, body }) {
    const rows = await this._api('/rest/v1/comments', { method: 'POST', body: { post_id, couple_id: this._need(), body: String(body || '').trim() }, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async deleteComment(id, version) { return this._patch('comments', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreComment(id, version) { return this._patch('comments', id, version, { deleted_at: null }); }
  async markPostSeen(post_id) { await this._rpc('mark_post_seen', { p_post: post_id }); }

  // ── 배드민턴 (쓰기는 DB 함수로만: 대회·종목·가계부 지출을 한 번에) ──
  async listTournaments() {
    const rows = await this._api('/rest/v1/tournaments?select=*,entries(*)&deleted_at=is.null&order=start_date.desc');
    return rows.map((t) => ({ ...t, entries: (t.entries || []).filter((e) => !e.deleted_at).sort((a, b) => a.sort - b.sort) }));
  }
  async saveTournament(p) { return this._rpc('save_tournament', { p }); }
  async deleteTournament(id, version) { return this._rpc('delete_tournament', { p_id: id, p_version: version }); }
  async restoreTournament(id, version) { return this._rpc('restore_tournament', { p_id: id, p_version: version }); }

  // ── 대회 회고 ──
  async listRetros() { return this._api('/rest/v1/retro_items?select=*&deleted_at=is.null&order=created_at'); }
  async addRetro({ tournament_id, kind, body }) {
    const rows = await this._api('/rest/v1/retro_items', { method: 'POST', body: { couple_id: this._need(), tournament_id, kind, body: String(body || '').trim() }, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  /** 짝꿍만 ±1 (서버 guard_retro 가 쓴 사람·한 칸씩·3번이면 끝을 확인) */
  async cheerRetro(id, version, delta = 1) {
    const [cur] = await this._api(`/rest/v1/retro_items?select=cheers&id=eq.${encodeURIComponent(id)}`);
    if (!cur) throw new ConflictError(null);
    return this._patch('retro_items', id, version, { cheers: cur.cheers + (delta < 0 ? -1 : 1) });
  }
  async deleteRetro(id, version) { return this._patch('retro_items', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreRetro(id, version) { return this._patch('retro_items', id, version, { deleted_at: null }); }

  // ── 함께 보는 캘린더 ──
  async listEvents() { return this._api('/rest/v1/events?select=*&deleted_at=is.null&order=start_date'); }
  /** 끝 시간·반복 칸은 Supabase 에 update_2.9.0.sql 을 돌린 뒤에 생겨요.
   *  그 전에도 예전 일정은 그대로 저장되게, 새 칸은 쓸 때(또는 이미 있는 일정일 때)만 보내요. */
  async saveEvent(data, version = null, prev = null) {
    const body = { who: data.who, title: String(data.title || '').trim(), start_date: data.start_date, end_date: data.end_date || data.start_date,
      at_time: data.at_time || null, memo: String(data.memo || '').trim() };
    const extra = { end_time: data.at_time ? (data.end_time || null) : null, repeat: data.repeat || 'none', repeat_until: data.repeat && data.repeat !== 'none' ? (data.repeat_until || null) : null };
    const hasCols = prev && 'repeat' in prev;
    if (hasCols || extra.end_time || extra.repeat !== 'none') Object.assign(body, extra);
    try {
      if (data.id) return await this._patch('events', data.id, version, body);
      const rows = await this._api('/rest/v1/events', { method: 'POST', body: { ...body, couple_id: this._need() }, headers: { Prefer: 'return=representation' } });
      return rows[0];
    } catch (er) {
      if (er instanceof ValidationError && /end_time|repeat/.test(er.message)) {
        throw new ValidationError('끝 시간·반복을 쓰려면 Supabase SQL Editor 에서 update_2.9.0.sql 을 한 번 실행해 주세요.');
      }
      throw er;
    }
  }
  async deleteEvent(id, version) { return this._patch('events', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreEvent(id, version) { return this._patch('events', id, version, { deleted_at: null }); }

  // ── 정기적금 · 예금 ──
  // ── 앨범: 사진 파일은 비공개 Storage 'photos/커플id/…', 정보는 photos 표 ──
  async listPhotos() { return this._api('/rest/v1/photos?select=*&deleted_at=is.null&order=created_at.desc'); }
  async addPhoto({ full, thumb, caption = '', taken_on = null, width = null, height = null }) {
    const cid = this._need();
    const id = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : this._uuid();
    const path = `${cid}/${id}.jpg`;
    const up = (p, blob) => this._api(`/storage/v1/object/photos/${p}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' } });
    await up(path, full);
    try {
      await up(thumbPath(path), thumb);
      const rows = await this._api('/rest/v1/photos', { method: 'POST', headers: { Prefer: 'return=representation' },
        body: { id, couple_id: cid, path, caption: String(caption || '').trim(), taken_on, width, height } });
      return rows[0];
    } catch (er) {
      await this._removeFiles([path, thumbPath(path)]).catch(() => {});   // 반쯤 올라간 파일 치우기
      throw er;
    }
  }
  /** 경로들 → 1시간짜리 서명 주소 (비공개 사진이라 이 주소로만 보여요) */
  async photoUrls(paths) {
    this._urls = this._urls || new Map();
    const now = Date.now();
    const need = paths.filter((p) => !(this._urls.get(p) && this._urls.get(p).until > now));
    for (let i = 0; i < need.length; i += 100) {
      const r = await this._api('/storage/v1/object/sign/photos', { method: 'POST', body: { expiresIn: 3600, paths: need.slice(i, i + 100) } });
      for (const x of r || []) if (x && x.signedURL && !x.error) this._urls.set(x.path, { url: `${this.url}/storage/v1${x.signedURL}`, until: now + 50 * 60 * 1000 });
    }
    const out = {};
    for (const p of paths) if (this._urls.has(p)) out[p] = this._urls.get(p).url;
    return out;
  }
  async updatePhoto(id, version, { caption }) { return this._patch('photos', id, version, { caption: String(caption || '').trim() }); }
  async deletePhoto(id, version) {
    const row = await this._patch('photos', id, version, { deleted_at: new Date(this.now()).toISOString() });
    await this._removeFiles([row.path, thumbPath(row.path)]).catch(() => {});
    return row;
  }
  _removeFiles(paths) { return this._api('/storage/v1/object/photos', { method: 'DELETE', body: { prefixes: paths } }); }
  _uuid() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }

  async listInvestments() { return this._api('/rest/v1/investments?select=*&deleted_at=is.null&order=value.desc'); }
  async saveInvestment(data, version = null) {
    const body = { kind: data.kind, name: String(data.name || '').trim(), owner: data.owner, invested: data.invested, value: data.value, valued_on: data.valued_on, memo: String(data.memo || '').trim() };
    if (data.id) return this._patch('investments', data.id, version, body);
    const rows = await this._api('/rest/v1/investments', { method: 'POST', body: { ...body, couple_id: this._need() }, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async deleteInvestment(id, version) { return this._patch('investments', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreInvestment(id, version) { return this._patch('investments', id, version, { deleted_at: null }); }
  async listProducts() { return this._api('/rest/v1/savings_products?select=*&deleted_at=is.null&order=maturity_date'); }
  async saveProduct(data, version = null) {
    const body = { kind: data.kind, name: String(data.name || '').trim(), owner: data.owner, amount: data.amount, rate_bp: data.rate_bp,
      start_date: data.start_date, maturity_date: data.maturity_date, tax: data.tax || 'normal', memo: String(data.memo || '').trim() };
    if (data.id) return this._patch('savings_products', data.id, version, body);
    const rows = await this._api('/rest/v1/savings_products', { method: 'POST', body: { couple_id: this._need(), ...body }, headers: { Prefer: 'return=representation' } });
    return rows[0];
  }
  async deleteProduct(id, version) { return this._patch('savings_products', id, version, { deleted_at: new Date(this.now()).toISOString() }); }
  async restoreProduct(id, version) { return this._patch('savings_products', id, version, { deleted_at: null }); }

  async saveGoal(goal, version) {
    const body = { target_amount: goal.target_amount, target_date: goal.target_date || null, start_amount: goal.start_amount || 0 };
    if (version == null) {
      try {
        const rows = await this._api('/rest/v1/savings_goal', { method: 'POST', body: { couple_id: this._need(), ...body }, headers: { Prefer: 'return=representation' } });
        return rows[0];
      } catch (e) {
        if (e instanceof ValidationError && /duplicate|중복|23505/i.test(e.message)) throw new ConflictError(null);
        throw e;
      }
    }
    const rows = await this._api(`/rest/v1/savings_goal?couple_id=eq.${this._need()}&version=eq.${Number(version)}`,
      { method: 'PATCH', body, headers: { Prefer: 'return=representation' } });
    if (rows.length !== 1) throw new ConflictError(null);
    return rows[0];
  }
}
