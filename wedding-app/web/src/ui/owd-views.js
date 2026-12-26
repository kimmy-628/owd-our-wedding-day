// 2차 화면: 홈 카드, 전체, 게시판(목록·글), 배드민턴(목록·대회). 사용자 글자는 모두 esc().
import { esc, josa, TOGETHER_COLOR } from './html.js';
import { people } from './views.js';
import { formatWon, formatMan, formatNumber } from '../lib/money.js';
import { daysBetween, shortDate, longDate, monthOf, today as seoulToday } from '../lib/dates.js';
import { TOPICS, boardList, unreadCount } from '../lib/board.js';
import { EVENTS, RESULT, formatLabel, splitByToday, yearStats, yearsOf, entryRecord, recordText, MEDAL_EMOJI, formatScore, matchWon } from '../lib/badminton.js';
import { summarizeMonth } from '../lib/ledger.js';
import { computeSavings } from '../lib/savings.js';
import { monthGrid, itemsOn, upcomingEvents, timeLabel, REPEATS } from '../lib/calendar.js';
import { monthLabel } from '../lib/dates.js';
import { groupByMonth, thumbPath } from '../lib/photos.js';

const TOPIC_CLASS = { free: 't-free', opinion: 't-op', decide: 't-decide', info: 't-info' };

export function board_(d) { return boardList(d.posts, d.comments, d.seen, d.space.me); }
export function unreadOf(d) { return unreadCount(board_(d)); }

/** 짧은 때: 오늘 08:12 · 어제 · 12월 1일 */
export function when(iso, todayStr) {
  const day = seoulToday(new Date(iso));
  const diff = daysBetween(day, todayStr);
  if (diff === 0) return '오늘 ' + new Date(iso).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
  if (diff === 1) return '어제';
  const [, m, dd] = day.split('-').map(Number);
  return `${m}월 ${dd}일`;
}

function whoPill(p, who) {
  const id = who === 'both' ? 'together' : who;
  const c = id === 'together' ? TOGETHER_COLOR : p.color(id);
  return `<span class="pill" style="color:${c};background:${c}1f">${who === 'both' ? '둘이 같이' : esc(p.name(id))}</span>`;
}
function medal(r) { return r && r.medal ? `<span class="medal-e" aria-hidden="true">${MEDAL_EMOJI[r.medal]}</span>` : ''; }
function entryTitle(e) { return [EVENTS[e.event], e.age_group, e.grade].filter(Boolean).map(esc).join(' '); }
function dLabel(n) { return n === 0 ? '오늘' : n === 1 ? '내일' : `D-${n}`; }

// ── 홈 카드 ──
export function homeCards(d) {
  const p = people(d.space);
  const { upcoming, past } = splitByToday(d.tournaments, d.today);
  let top = '';
  const next = upcoming[0];
  if (next) {
    const n = Math.max(0, daysBetween(d.today, next.start_date));
    const e0 = next.entries[0];
    top += `<a class="card svc-card upcoming" href="#tourney-${esc(next.id)}"><span class="ico sky"><i class="shuttle"></i></span>
      <span class="t"><b>다가오는 대회 · ${esc(next.name)}</b><span>${esc(shortDate(next.start_date))}${e0 ? ` · ${entryTitle(e0)}` : ''}${next.entries.length > 1 ? ` 외 ${next.entries.length - 1}` : ''}</span></span>
      <span class="pill dpill">${dLabel(n)}</span></a>`;
  }
  const soon = upcomingEvents(d.events, d.today, 7);
  if (soon.length) {
    const e = soon[0];
    const n = Math.max(0, daysBetween(d.today, e.start_date));
    top += `<a class="card svc-card" href="#calendar" data-test="home-event"><span class="ico olive">일</span>
      <span class="t"><b>다가오는 일정 · ${esc(e.title)}</b><span>${esc(whoName(p, e.who))} · ${esc(shortDate(e.start_date))}${e.at_time ? ' ' + esc(timeLabel(e)) : ''}${soon.length > 1 ? ` 외 ${soon.length - 1}` : ''}</span></span>
      <span class="pill dpill">${dLabel(n)}</span></a>`;
  } else {
    top += `<a class="card svc-card cta" href="#calendar"><span class="ico olive">일</span><span class="t"><b>이번 주 일정이 없어요</b><span>캘린더에 서로 일정을 적어 두면 둘 다 볼 수 있어요</span></span><span class="go">›</span></a>`;
  }
  const items = board_(d);
  const unread = items.filter((i) => i.unread);
  if (unread.length) {
    const first = unread[0].post;
    top += `<a class="card svc-card" href="#board"><span class="ico purple">글</span>
      <span class="t"><b>게시판 새 글 ${unread.length}</b><span>${esc(p.name(first.author))}: "${esc(first.title || first.body.split('\n')[0])}"${unread.length > 1 ? ` 외 ${unread.length - 1}` : ''}</span></span><span class="go">›</span></a>`;
  } else if (!items.length) {
    top += `<a class="card svc-card cta" href="#board"><span class="ico purple">글</span><span class="t"><b>게시판에 첫 글을 남겨 볼까요?</b><span>의견, 정해야 할 것, 정보를 자유롭게</span></span><span class="go">›</span></a>`;
  }

  let bottom = '';
  const recent = past.filter((t) => daysBetween(t.start_date, d.today) <= 60)
    .flatMap((t) => t.entries.filter((e) => RESULT[e.result] && RESULT[e.result].medal).map((e) => ({ t, e })))[0];
  if (recent) {
    const r = RESULT[recent.e.result];
    bottom += `<a class="card row" href="#tourney-${esc(recent.t.id)}"><span class="small">${medal(r)}<b>${esc(r.label)}</b> · ${entryTitle(recent.e)}조</span><span class="muted">${esc(shortDate(recent.t.start_date))}</span></a>`;
  }
  return { top, bottom };
}

// ── 함께 보는 캘린더 ──
const whoName = (p, who) => (who === 'both' ? '같이' : p.name(who));
const whoColor = (p, who) => (who === 'both' ? TOGETHER_COLOR : p.color(who));
/** 달력 표시: 각자는 동그라미, 같이는 같은 색 하트 */
const HEART = `<svg class="heart" viewBox="0 0 10 9" aria-hidden="true"><path d="M5 8.6 1.1 4.9A2.4 2.4 0 0 1 5 1.8a2.4 2.4 0 0 1 3.9 3.1Z" fill="${TOGETHER_COLOR}"/></svg>`;
const whoMark = (p, who) => (who === 'both' ? HEART : `<i class="dot" style="background:${whoColor(p, who)}"></i>`);
export function calendar(d, st) {
  const p = people(d.space);
  const key = st.calMonth || monthOf(d.today);
  const sel = st.calDay && st.calDay.slice(0, 7) === key ? st.calDay : (key === monthOf(d.today) ? d.today : `${key}-01`);
  const head = ['일', '월', '화', '수', '목', '금', '토'];
  const grid = monthGrid(key).map((week) => week.map(({ date, inMonth }) => {
    const items = itemsOn(date, d.events, d.tournaments);
    const dots = items.slice(0, 3).map((x) => x.kind === 'tourney' ? '<i class="dot tr"></i>' : whoMark(p, x.who)).join('');
    const cls = [inMonth ? '' : 'out', date === d.today ? 'today' : '', date === sel ? 'sel' : '', new Date(date + 'T00:00:00Z').getUTCDay() === 0 ? 'sun' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="cday ${cls}" data-act="cal-day" data-v="${date}" aria-label="${esc(shortDate(date))} 일정 ${items.length}개">
      <span class="n">${Number(date.slice(8))}</span><span class="dots">${dots}${items.length > 3 ? '<b>+</b>' : ''}</span></button>`;
  }).join('')).join('');
  const list = itemsOn(sel, d.events, d.tournaments);
  const row = (x) => x.kind === 'tourney'
    ? `<a class="card ev" href="#tourney-${esc(x.id)}"><span class="bar" style="background:var(--sky)"></span><span class="t"><b>${esc(x.title)}</b><span class="muted small">배드민턴 대회 · 같이</span></span><span class="go">›</span></a>`
    : `<button type="button" class="card ev" data-act="edit-event" data-id="${esc(x.id)}"><span class="bar" style="background:${whoColor(p, x.who)}"></span>
        <span class="t"><b>${esc(x.title)}</b><span class="muted small">${esc(whoName(p, x.who))} · ${esc(timeLabel(x.row))}${x.multi ? ` · ${esc(shortDate(x.start))}~${esc(shortDate(x.end))}` : ''}${x.row.repeat && x.row.repeat !== 'none' ? ` · 🔁 ${esc(REPEATS[x.row.repeat] || '')}` : ''}${x.row.memo ? ' · ' + esc(x.row.memo) : ''}</span></span></button>`;
  const legend = [...p.members.map((m) => [m.nickname, m.user_id]), ['같이', 'both']];
  return `<div class="top"><h2>캘린더</h2><button class="btn small" data-act="add-event" data-v="${sel}">+ 일정</button></div>
    <div class="card">
      <div class="row"><button class="icon" data-act="cal-month" data-step="-1" aria-label="이전 달">‹</button><b data-test="cal-month">${esc(monthLabel(key))}</b><button class="icon" data-act="cal-month" data-step="1" aria-label="다음 달">›</button></div>
      <div class="cal" data-test="calendar">${head.map((h, i) => `<span class="ch ${i === 0 ? 'sun' : ''}">${h}</span>`).join('')}${grid}</div>
      <div class="row small wrap mt cal-legend">${legend.map(([n, who]) => `<span>${whoMark(p, who)}${esc(n)}</span>`).join('')}<span><i class="dot tr"></i>배드민턴 대회</span></div>
    </div>
    <div class="section-title">${esc(shortDate(sel))}</div>
    <div data-test="day-list">${list.length ? list.map(row).join('') : `<button type="button" class="card empty-add" data-act="add-event" data-v="${sel}">이날 일정이 없어요 · + 추가</button>`}</div>`;
}

// ── 앨범: 둘이 각자 올린 사진을 함께 ──
export function album(d, st) {
  const p = people(d.space);
  const all = d.photos || [];
  const who = st.albumWho && (st.albumWho === 'all' || p.members.some((m) => m.user_id === st.albumWho)) ? st.albumWho : 'all';
  const list = who === 'all' ? all : all.filter((x) => x.uploaded_by === who);
  const chip = (v, label, n) => `<button class="chip ${who === v ? 'on' : ''}" data-act="album-who" data-v="${esc(v)}">${esc(label)} <span class="muted">${n}</span></button>`;
  const groups = groupByMonth(list);
  return `<div class="top"><h2>앨범</h2><button class="btn small" data-act="add-photo" ${st.uploading ? 'disabled' : ''}>+ 사진</button></div>
    <div class="chips">${chip('all', '전체', all.length)}${p.members.map((m) => chip(m.user_id, m.nickname, all.filter((x) => x.uploaded_by === m.user_id).length)).join('')}</div>
    ${st.uploading ? `<div class="card small" data-test="uploading">${esc(st.uploading)}</div>` : ''}
    ${list.length ? groups.map((g) => `<div class="section-title">${esc(g.label)} <span class="muted">${g.items.length}장</span></div>
      <div class="pgrid">${g.items.map((x) => `<button class="ph" data-act="open-photo" data-id="${esc(x.id)}" aria-label="${esc(p.name(x.uploaded_by))}이 올린 사진${x.caption ? ' · ' + esc(x.caption) : ''}">
        <img data-photo="${esc(thumbPath(x.path))}" alt="" loading="lazy">
        <span class="by" style="background:${p.color(x.uploaded_by)}">${esc(p.name(x.uploaded_by).slice(0, 1))}</span></button>`).join('')}</div>`).join('')
    : `<button class="card cta full-cta" data-act="add-photo" data-test="album-empty"><b>${who === 'all' ? '첫 사진을 올려 볼까요?' : '아직 올린 사진이 없어요'}</b>
        <span class="muted">데이트·대회·준비하면서 찍은 사진을 둘이 함께 모아요. 한 번에 ${10}장까지 고를 수 있어요</span></button>`}
    <p class="muted small center">사진은 우리 둘만 볼 수 있어요</p>`;
}

// ── 전체 ──
export function all(d) {
  const s = computeSavings({ goal: d.space.goal, entries: d.savings, today: d.today, fallbackDate: d.space.couple.wedding_date });
  const m = summarizeMonth(d.txs.filter((t) => monthOf(t.spent_on) === monthOf(d.today)));
  const st = yearStats(d.tournaments, Number(d.today.slice(0, 4)));
  const unread = unreadOf(d);
  const tile = (href, ico, cls, name, sub, badge = '') => `<a class="tile" href="${href}">${badge}<span class="ico ${cls}">${ico}</span>${name}<small>${sub}</small></a>`;
  const soon = (ico, cls, name, sub) => `<div class="tile soon" aria-disabled="true"><span class="ico ${cls}">${ico}</span>${name}<small>${sub}</small></div>`;
  return `<div class="top"><h2>전체</h2></div>
    <div class="section-title">돈</div>
    <div class="grid3">
      ${tile('#ledger', '₩', 'rose', '가계부', `${Number(d.today.slice(5, 7))}월 ${esc(formatWon(m.expense))}`)}
      ${tile('#savings', '저', 'mint', '결혼 자금', s.hasGoal ? `${s.percent}%` : '목표 정하기')}
    </div>
    <div class="section-title">우리</div>
    <div class="grid3">
      ${tile('#board', '글', 'purple', '게시판', unread ? `새 글 ${unread}` : `글 ${d.posts.length}개`, unread ? `<span class="badge">${unread}</span>` : '')}
      ${tile('#album', '앨', 'brown', '앨범', `사진 ${(d.photos || []).length}장`)}
      ${tile('#calendar', '일', 'olive', '캘린더', `이번 주 ${upcomingEvents(d.events, d.today, 6).length}개`)}
    </div>
    <div class="section-title">취미</div>
    <div class="grid3">
      ${tile('#badminton', '<i class="shuttle"></i>', 'sky', '배드민턴', `올해 ${st.tournaments}회 출전`)}
    </div>
    <a class="card svc-card mt" href="#settings"><span class="ico gray">설</span><span class="t"><b>설정</b><span>이름 · 결혼 날짜 · 초대 · 체험 모드</span></span><span class="go">›</span></a>`;
}

// ── 게시판 목록 ──
export function board(d, st) {
  const p = people(d.space);
  let items = board_(d);
  const f = st.boardFilter;
  if (f === 'decided') items = items.filter((i) => i.post.decided_at);
  else if (f) items = items.filter((i) => i.post.topic === f);
  const chips = [['', '전체'], ...Object.entries(TOPICS), ['decided', '정한 것']];
  return `<div class="top"><h2>우리 게시판</h2><button class="btn small" data-act="new-post">글쓰기</button></div>
    <div class="chips">${chips.map(([k, v]) => `<button class="chip ${(f || '') === k ? 'on' : ''}" data-act="board-filter" data-id="${k}">${v}</button>`).join('')}</div>
    <div data-test="board-list">${items.length ? items.map(({ post: x, commentCount, unread }) => `
      <a class="post ${unread ? 'new' : ''}" href="#post-${esc(x.id)}" ${unread ? 'aria-label="새 글"' : ''}>
        <span class="h">${x.notice ? '<span class="pill pin">공지</span>' : ''}<span class="pill ${TOPIC_CLASS[x.topic]}">${TOPICS[x.topic]}</span>${x.decided_at ? '<span class="pill decided">정했어요</span>' : ''}</span>
        <span class="tt">${esc(x.title || x.body.split('\n')[0])}</span>
        <span class="pv">${x.decided_at && x.decision ? `→ ${esc(x.decision)}` : esc(x.title ? x.body.split('\n')[0] : x.body.split('\n')[1] || '')}</span>
        <span class="meta">${pillName(p, x.author)}<span>${esc(when(x.created_at, d.today))}</span><span>댓글 ${commentCount}</span></span>
      </a>`).join('') : `<div class="empty">${f ? '해당하는 글이 없어요.' : '아직 글이 없어요. 첫 글을 남겨 보세요!'}</div>`}</div>`;
}

function pillName(p, id) {
  const c = p.color(id);
  return `<span class="pill" style="color:${c};background:${c}1f">${esc(p.name(id))}</span>`;
}

function para(text) { return esc(text).replace(/\n/g, '<br>'); }

// ── 글 + 댓글 ──
export function post(d, id) {
  const p = people(d.space);
  const item = board_(d).find((i) => i.post.id === id);
  if (!item) return `<div class="top"><a class="link" href="#board">‹ 게시판</a></div><div class="empty">글이 지워졌거나 없어요.</div>`;
  const x = item.post;
  const mine = x.author === d.space.me;
  const decide = x.topic === 'decide' ? (x.decided_at
    ? `<div class="decision done"><b>정했어요</b> · ${esc(x.decision || '(내용 없음)')} <span class="muted">${esc(when(x.decided_at, d.today))}</span>
        <button class="link" data-act="reopen" data-id="${esc(x.id)}">다시 열기</button></div>`
    : `<form class="decision form-inline" data-form="decide" data-id="${esc(x.id)}" novalidate>
        <b>아직 안 정했어요</b><input name="decision" maxlength="80" placeholder="정한 내용을 한 줄로 (예: 발리로!)">
        <button class="btn small" type="submit">정했어요</button><p class="error" data-error hidden></p></form>`) : '';
  return `<div class="top"><a class="link" href="#board">‹ 게시판</a>
      <span class="row gap">${mine ? `<button class="link" data-act="edit-post" data-id="${esc(x.id)}">수정</button><button class="link danger" data-act="del-post" data-id="${esc(x.id)}">지우기</button>` : ''}</span></div>
    <article class="article">
      <div class="row gap">${x.notice ? '<span class="pill pin">공지</span>' : ''}<span class="pill ${TOPIC_CLASS[x.topic]}">${TOPICS[x.topic]}</span>${pillName(p, x.author)}<span class="muted">${esc(when(x.created_at, d.today))}</span></div>
      ${x.title ? `<h3>${esc(x.title)}</h3>` : ''}
      <div class="txt" data-test="post-body">${para(x.body)}</div>
      ${decide}
      <div class="acts"><button class="chip" data-act="toggle-notice" data-id="${esc(x.id)}">${x.notice ? '공지 내리기' : '공지로 올리기'}</button></div>
    </article>
    <div class="section-title">댓글 ${item.commentCount}</div>
    <div data-test="comments">${item.comments.map((c) => {
      const me = c.author === d.space.me;
      return `<div class="cmt ${me ? 'mine' : ''}"><span class="av" style="background:${p.color(c.author)}">${esc(p.name(c.author).slice(0, 1))}</span>
        <div class="bub"><span class="muted">${esc(p.name(c.author))} · ${esc(when(c.created_at, d.today))}${me ? ` <button class="link tiny" data-act="del-comment" data-id="${esc(c.id)}" aria-label="내 댓글 지우기">지우기</button>` : ''}</span>${para(c.body)}</div></div>`;
    }).join('') || '<p class="muted center">첫 댓글을 남겨 보세요.</p>'}</div>
    <form class="compose" data-form="comment" data-id="${esc(x.id)}" novalidate>
      <textarea name="body" rows="1" maxlength="500" placeholder="댓글 남기기…" aria-label="댓글"></textarea>
      <button class="btn small" type="submit">등록</button>
      <p class="error" data-error hidden></p>
    </form>`;
}

// ── 배드민턴 ──
export function badminton(d, st) {
  const p = people(d.space);
  const thisYear = Number(d.today.slice(0, 4));
  const year = st.year || thisYear;
  const years = yearsOf(d.tournaments, d.today);
  const s = yearStats(d.tournaments, year, d.today);
  const { upcoming, past } = splitByToday(d.tournaments, d.today);
  const pastYear = past.filter((t) => Number(t.start_date.slice(0, 4)) === year);
  const idx = years.indexOf(year);
  const byEv = ['XD', 'WD', 'MD'].filter((k) => s.byEvent[k]).map((k) => `${EVENTS[k]} ${s.byEvent[k].won}승 ${s.byEvent[k].lost}패`).join(' · ');

  const openTries = (d.retros || []).filter((r) => r.kind === 'try' && r.status === 'open');
  const card = (t, up) => `<a class="trn ${up ? 'upcoming' : ''}" href="#tourney-${esc(t.id)}">
      <span class="row"><span class="nm">${esc(t.name)}</span>${up ? `<span class="pill dpill">${dLabel(Math.max(0, daysBetween(d.today, t.start_date)))}</span>` : ''}</span>
      <span class="sub">${esc(shortDate(t.start_date))}${t.end_date && t.end_date !== t.start_date ? `~${esc(shortDate(t.end_date))}` : ''}${t.place ? ` · ${esc(t.place)}` : ''}</span>
      ${t.entries.map((e) => {
        const r = RESULT[e.result] || RESULT.pending;
        const rec = entryRecord(e);
        return `<span class="ent"><span class="ev">${entryTitle(e)}</span>${e.who === 'both' ? '' : whoPill(p, e.who)}${e.partner_name ? `<span class="muted">with ${esc(e.partner_name)}</span>` : ''}${formatLabel(e) ? `<span class="muted">${esc(formatLabel(e))}</span>` : ''}
          <span class="res ${r.medal || ''}">${e.result === 'pending' ? (e.fee ? `참가비 ${esc(formatNumber(e.fee))}` : '') : `${medal(r)}${esc(r.label)}`}${recordText(e) ? ` <span class="muted" data-test="record">· ${recordText(e)}</span>` : ''}</span></span>`;
      }).join('')}
      ${up && openTries.length ? `<span class="remember">기억할 것 · ${esc(openTries[openTries.length - 1].body)}${openTries.length > 1 ? ` 외 ${openTries.length - 1}개` : ''}</span>` : ''}</a>`;

  return `<div class="top"><h2>배드민턴</h2><button class="btn small sky" data-act="new-tourney">+ 대회</button></div>
    <div class="court">
      <div class="lines" aria-hidden="true"></div>
      <div class="row rel"><span class="small o9">${year === thisYear ? '올해' : `${year}년`} 우리 기록</span>
        <span class="yearnav"><button class="icon light" data-act="year" data-step="1" ${idx <= 0 ? 'disabled' : ''} aria-label="다음 해">‹</button>
        <b data-test="year">${year}</b><button class="icon light" data-act="year" data-step="-1" ${idx >= years.length - 1 ? 'disabled' : ''} aria-label="이전 해">›</button></span></div>
      <div class="medals rel" data-test="medals">🥇 ${s.medals.g} · 🥈 ${s.medals.s} · 🥉 ${s.medals.b}</div>
      <div class="stats3 rel">
        <div><span>출전${s.planned ? ` · 예정 ${s.planned} 포함` : ''}</span><b data-test="trn-count">${s.tournaments}회</b></div>
        <div><span>입상</span><b>${s.podium}번</b></div>
        <div><span>참가비</span><b data-test="fee-sum">${esc(formatMan(s.fee))}</b></div>
      </div>
      <div class="small o9 rel mt" data-test="record">${s.won + s.lost ? `경기 전적 ${s.won}승 ${s.lost}패 · 승률 ${s.winRate}%${byEv ? ` · ${byEv}` : ''}` : '아직 경기 기록이 없어요'}</div>
    </div>
    ${practice(d, p)}
    ${upcoming.length ? `<div class="section-title">다가오는 대회</div>${upcoming.map((t) => card(t, true)).join('')}` : ''}
    <div class="section-title">${year === thisYear ? '지난 대회' : `${year}년 대회`}</div>
    <div data-test="past">${pastYear.length ? pastYear.map((t) => card(t, false)).join('') : '<div class="empty">기록한 대회가 없어요. + 대회 로 남겨 보세요.</div>'}</div>`;
}

// ── 우리의 연습 과제: 회고의 '개선할 점' 을 모아 계속 보여 줌 ──
function practice(d, p) {
  const tries = (d.retros || []).filter((r) => r.kind === 'try');
  if (!tries.length) return `<div class="card practice"><b>우리의 연습 과제</b><p class="muted small">대회가 끝나면 회고에 '개선할 점'을 남겨 보세요. 여기에 모아서 다음 대회 전까지 계속 보여 드릴게요.</p></div>`;
  const tName = (id) => (d.tournaments.find((t) => t.id === id) || { name: '지운 대회' }).name;
  const open = tries.filter((r) => r.status === 'open').sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const done = tries.filter((r) => r.status === 'done');
  return `<div class="card practice" data-test="practice">
    <div class="row"><b>우리의 연습 과제 <span class="muted">${open.length}개</span></b><span class="muted small">좋아진 것 ${done.length}개</span></div>
    <p class="muted tiny-line">짝꿍이 '좋아졌어요'를 3번 눌러 주면 목록에서 빠져요</p>
    ${open.length ? `<div class="pt-list ${open.length > 4 ? 'scroll' : ''}" data-test="practice-list">${open.map((r) => `<div class="pt">
        <span class="t"><span>${esc(r.body)}</span><span class="muted small">${esc(tName(r.tournament_id))} · ${esc(p.name(r.author))}</span></span>
        ${cheerButton(d, p, r)}</div>`).join('')}</div>`
      : '<p class="muted small">연습 과제를 다 해냈어요! 다음 대회 회고에서 새 과제를 남겨 보세요.</p>'}
  </div>`;
}

/** '좋아졌어요' 버튼: 쓴 사람이 아닌 짝꿍만 누를 수 있고, 1·2번 누를 때마다 글자 색이 바뀌어요 */
function cheerButton(d, p, r) {
  const n = r.cheers || 0;
  if (r.status === 'done') return '<span class="cheer c3">좋아졌어요 ✓</span>';
  if (r.author === d.space.me) {
    return `<span class="cheer c${n} mine" title="짝꿍이 눌러 줄 수 있어요" data-test="cheer-wait">짝꿍 확인 ${n}/3</span>`;
  }
  return `<button class="chip cheer c${n}" data-act="cheer" data-id="${esc(r.id)}" data-test="cheer">좋아졌어요 ${n}/3</button>`;
}

const RETRO_KINDS = [['good', '잘한 점'], ['bad', '부족한 점'], ['try', '개선할 점']];
function retroSection(d, p, t) {
  const items = (d.retros || []).filter((r) => r.tournament_id === t.id).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  return `<div class="section-title">회고 · 둘이 함께 돌아보기</div>
    <div class="retro" data-test="retro">${RETRO_KINDS.map(([k, label]) => {
      const list = items.filter((r) => r.kind === k);
      return `<div class="rg r-${k}"><b>${label}</b>${list.length ? list.map((r) => `<div class="ri">
          <span class="pill" style="color:${p.color(r.author)};background:${p.color(r.author)}1f">${esc(p.name(r.author))}</span>
          <span class="t ${r.status === 'done' ? 'done' : ''}">${para(r.body)}</span>
          ${k === 'try' ? cheerButton(d, p, r) : ''}
          ${r.author === d.space.me ? `<button class="link tiny" data-act="del-retro" data-id="${esc(r.id)}" aria-label="내 회고 지우기">지우기</button>` : ''}
        </div>`).join('') : '<p class="muted small">아직 없어요</p>'}</div>`;
    }).join('')}</div>
    <form class="card form retro-form" data-form="retro" data-id="${esc(t.id)}" novalidate>
      <div class="kinds">${RETRO_KINDS.map(([k, label], i) => `<label><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}> ${label}</label>`).join('')}</div>
      <textarea class="box" name="body" rows="2" maxlength="200" placeholder="이번 대회에서 느낀 점을 적어 주세요" aria-label="회고"></textarea>
      <p class="error" data-error hidden></p>
      <button class="btn small" type="submit">남기기</button>
    </form>`;
}

// ── 대회 하나 ──
export function tourney(d, id) {
  const p = people(d.space);
  const t = d.tournaments.find((x) => x.id === id);
  if (!t) return `<div class="top"><a class="link" href="#badminton">‹ 배드민턴</a></div><div class="empty">대회가 지워졌거나 없어요.</div>`;
  return `<div class="top"><a class="link" href="#badminton">‹ 배드민턴</a>
      <span class="row gap"><button class="link" data-act="edit-tourney" data-id="${esc(t.id)}">수정</button><button class="link danger" data-act="del-tourney" data-id="${esc(t.id)}">지우기</button></span></div>
    <div class="card">
      <h3 class="tname" data-test="tourney-name">${esc(t.name)}</h3>
      <div class="muted">${esc(longDate(t.start_date))}${t.end_date && t.end_date !== t.start_date ? ` ~ ${esc(longDate(t.end_date))}` : ''}</div>
      ${t.place || t.host ? `<div class="small mt2">${[t.place, t.host && `주최 ${t.host}`].filter(Boolean).map(esc).join(' · ')}</div>` : ''}
      ${t.link ? `<a class="link" href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">대회 요강 열기 ↗</a>` : ''}
      ${t.memo ? `<p class="small">${para(t.memo)}</p>` : ''}
    </div>
    ${t.entries.map((e) => {
      const r = RESULT[e.result] || RESULT.pending;
      const rec = entryRecord(e);
      const ledger = e.fee > 0 ? (e.link_ledger ? '가계부에 기록돼요' : '가계부 연동 꺼짐') : '';
      return `<div class="card entry-view">
        <div class="row"><b>${entryTitle(e)}</b><span class="res ${r.medal || ''}">${medal(r)}${esc(r.label)}</span></div>
        <div class="row gap small mt2">${whoPill(p, e.who)}${formatLabel(e) ? `<span class="pill t-decide" data-test="format">${esc(formatLabel(e))}</span>` : ''}${e.partner_name ? `<span class="muted">with ${esc(e.partner_name)}</span>` : ''}
          ${recordText(e) ? `<span class="muted">${recordText(e)}</span>` : ''}</div>
        ${e.matches.length ? `<table class="matches"><thead><tr><th>경기</th><th>상대</th><th>점수</th><th></th></tr></thead><tbody>
          ${e.matches.map((m) => `<tr><td>${esc(m.round || '')}</td><td>${esc(m.club)}${m.names ? `<br><span class="muted">${esc(m.names)}</span>` : ''}</td>
            <td class="num">${esc(formatScore(m))}</td><td class="${matchWon(m) ? 'win' : 'lose'}">${matchWon(m) ? '승' : '패'}</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">경기 기록이 아직 없어요. 수정에서 점수를 남겨 주세요.</p>'}
        <div class="row small mt"><span>참가비 <b>${esc(formatWon(e.fee || 0))}</b></span><span class="muted">${ledger}</span></div>
        ${e.prize ? `<div class="small mt2">기타 · 상품: ${esc(e.prize)}</div>` : ''}
        ${e.memo ? `<div class="small muted mt2">${esc(e.memo)}</div>` : ''}
      </div>`;
    }).join('')}
    ${retroSection(d, p, t)}`;
}

export { josa };
