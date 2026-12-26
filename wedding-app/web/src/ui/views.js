// 화면 그리기 — 데이터를 받아 HTML 문자열을 돌려준다. 사용자 글자는 모두 esc().
import { esc, josa, PAYER_COLORS, TOGETHER_COLOR, safeColor } from './html.js';
import { formatWon, formatBaek, formatNumber, splitPercent } from '../lib/money.js';
import { dday, daysTogether, longDate, shortDate, monthLabel, monthOf, today as seoulToday } from '../lib/dates.js';
import { summarizeMonth, weeklyCounts, TOGETHER, recentlyEditedBy, dailyTotals, shortWon } from '../lib/ledger.js';
import { monthGrid } from '../lib/calendar.js';
import { computeSavings } from '../lib/savings.js';
import { homeCards } from './owd-views.js';
import { KINDS, formatRate, computeProduct, summarizeProducts } from '../lib/deposits.js';
import { INVEST_KINDS, summarizeInvestments } from '../lib/invest.js';

// ── 공통 ──
export function people(space) {
  const members = space.members;
  const me = members.find((m) => m.user_id === space.me) || members[0];
  const partner = members.find((m) => m.user_id !== me.user_id) || null;
  const name = (id) => (id === TOGETHER ? '같이' : (members.find((m) => m.user_id === id) || { nickname: '알 수 없음' }).nickname);
  const color = (id) => (id === TOGETHER ? TOGETHER_COLOR : PAYER_COLORS[Math.max(0, members.findIndex((m) => m.user_id === id))] || '#A39A9E');
  return { me, partner, members, name, color };
}

function pill(p, id, extra = '') {
  const c = p.color(id);
  return `<span class="pill" style="color:${c};background:${c}1f">${esc(p.name(id))}${extra}</span>`;
}

function monthText(key) {
  const [y, m] = key.split('-').map(Number);
  return `${y}년 ${m}월`;
}

export function savingsLine(s) {
  if (s.done) return '목표 금액을 다 모았어요!';
  if (!s.projectedMonth) return s.recentMonths === 0 ? '저축 기록이 한 달 쌓이면 도착 시기를 알려 드릴게요' : '';
  const when = monthText(s.projectedMonth);
  if (s.monthsEarly == null) return `지금 속도면 ${when} 도착`;
  if (s.monthsEarly > 0) return `지금 속도면 ${when} 도착 · ${s.monthsEarly}달 여유`;
  if (s.monthsEarly === 0) return `지금 속도면 목표한 달에 딱 도착해요`;
  return `지금 속도면 ${when} 도착 · ${-s.monthsEarly}달 더 필요해요`;
}

function savingsOf(d) {
  return computeSavings({ goal: d.space.goal, entries: d.savings, today: d.today, fallbackDate: d.space.couple.wedding_date });
}

// ── 맨 위 띠 ──
export function banners({ demo, offline, space, persistent = true }) {
  let out = '';
  if (demo && !persistent) out += `<div class="banner warn" role="status">이 브라우저는 저장을 막아 두어서, 창을 닫으면 체험 기록이 사라져요.</div>`;
  if (offline) out += `<div class="banner warn" role="status">인터넷이 끊겼어요. 다시 연결되면 자동으로 불러올게요.</div>`;
  if (demo && space) {
    const p = people(space);
    out += `<div class="banner demo">체험 모드 · 이 기기에만 저장돼요 · 지금: <b>${esc(p.me.nickname)}</b>
      <button class="link" data-act="switch-user">${esc(p.partner ? p.partner.nickname : '')}${p.partner ? josa(p.partner.nickname, '으로', '로') : ''} 바꾸기</button></div>`;
  }
  return out;
}

// ── 초대 카드 ──
function inviteCard(d) {
  const inv = d.invite;
  if (!inv) {
    return `<div class="card invite"><b>짝꿍을 초대해 주세요</b>
      <p class="muted">초대 코드를 만들어 보내면, 짝꿍이 가입한 뒤 코드를 넣어 연결돼요.</p>
      <button class="btn small" data-act="new-invite">초대 코드 만들기</button></div>`;
  }
  const exp = new Date(inv.expires_at);
  const hh = exp.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `<div class="card invite"><b>짝꿍 초대 코드</b>
    <div class="code" data-test="invite-code">${esc(inv.code)}</div>
    <p class="muted">${esc(hh)}까지 · 한 번만 쓸 수 있어요</p>
    <div class="row gap"><button class="btn small" data-act="share-code" data-code="${esc(inv.code)}">보내기</button>
    <button class="btn small ghost" data-act="new-invite">새 코드</button></div></div>`;
}

// ── ① 홈 ──
export function home(d) {
  const p = people(d.space);
  const c = d.space.couple;
  const s = savingsOf(d);
  const month = monthOf(d.today);
  const m = summarizeMonth(d.txs.filter((t) => monthOf(t.spent_on) === month));
  const cats = d.space.categories;
  const catOf = (id) => cats.find((x) => x.id === id) || { name: '분류 없음', color: '#A39A9E' };

  let ddayCard;
  if (c.wedding_date) {
    const dd = dday(c.wedding_date, d.today);
    const together = c.anniversary ? daysTogether(c.anniversary, d.today) : null;
    ddayCard = `<div class="dday">
      ${together ? `<div class="tag">만난 지 +${formatNumber(together)}일</div>` : ''}
      <div class="small">${dd.n >= 0 ? '결혼식까지' : '결혼한 지'}</div>
      <div class="n" data-test="dday">${esc(dd.label)}</div>
      <div class="d">${esc(longDate(c.wedding_date))}</div><div class="ring"></div></div>`;
  } else if (c.wedding_target) {
    ddayCard = `<div class="dday"><div class="small">결혼 목표 시기</div><div class="n target">${esc(c.wedding_target)}</div>
      <div class="d">날짜가 정해지면 설정에서 넣어 주세요</div><div class="ring"></div></div>`;
  } else {
    ddayCard = `<a class="card cta" href="#settings"><b>결혼 날짜나 목표 시기를 정해 볼까요?</b><span class="muted">설정에서 넣으면 D-DAY 가 보여요 ›</span></a>`;
  }

  const savingsCard = s.hasGoal ? `<a class="card" href="#savings">
      <div class="row"><b>결혼 자금</b><span class="muted">${s.percent}%</span></div>
      <div class="big-line"><span class="won" data-test="saved">${esc(formatBaek(s.saved))}</span> <span class="muted">/ ${esc(formatBaek(s.target))}</span></div>
      <div class="bar"><i style="width:${Math.min(100, s.percent)}%;background:var(--mint)"></i></div>
      ${s.perMonth ? `<div class="small mt">매달 <b>${esc(formatBaek(s.perMonth))}</b>씩 모으면 딱 맞아요</div>` : ''}
      <div class="muted mt2">${esc(savingsLine(s))}</div></a>`
    : `<a class="card cta" href="#savings"><b>결혼 자금 목표를 정해 볼까요?</b><span class="muted">목표를 넣으면 매달 얼마씩 모으면 되는지 알려 드려요 ›</span></a>`;

  const top = m.byCategory.slice(0, 3);
  const monthCard = m.expense > 0 ? `<a class="card" href="#ledger">
      <div class="row"><b>${Number(month.slice(5))}월 지출</b><span class="won" data-test="month-expense">${esc(formatWon(m.expense))}</span></div>
      <div class="mt">${top.map((x) => {
        const cat = catOf(x.category_id);
        return `<div class="row small"><span>${esc(cat.name)}</span><span class="won">${esc(formatWon(x.amount))}</span></div>
          <div class="bar thin"><i style="width:${Math.max(2, Math.floor((x.amount * 100) / m.expense))}%;background:${safeColor(cat.color)}"></i></div>`;
      }).join('')}</div></a>`
    : `<div class="card"><b>${Number(month.slice(5))}월 지출</b><p class="muted">이번 달 기록이 아직 없어요. 가운데 + 로 첫 기록을 남겨 보세요.</p></div>`;

  const counts = weeklyCounts(d.txs, d.today);
  // 카피라이터 원칙: 칭찬만, 누가 덜 했는지 비교하지 않기 (0번인 사람 이름은 내보이지 않음)
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const active = p.members.filter((x) => counts[x.user_id]);
  const nudge = !total ? '이번 주 첫 기록을 남겨 볼까요?'
    : active.length > 1 ? `이번 주 기록 · ${active.map((x) => `${esc(x.nickname)} ${counts[x.user_id]}번`).join(' · ')} — 같이 쓰는 중!`
      : `이번 주 기록 ${total}번 — 꾸준히 쓰고 있어요!`;

  const cards = homeCards(d);
  return `<div class="hello">
      <div><div class="muted">Our Wedding Day</div><h2>${p.partner ? `${esc(p.members[0].nickname)} ♥ ${esc(p.members[1].nickname)}` : esc(p.me.nickname)}</h2></div>
      <div class="avatars">${p.members.map((x) => `<div class="av" style="background:${p.color(x.user_id)}">${esc(x.nickname.slice(0, 1))}</div>`).join('')}</div>
    </div>
    ${p.partner ? '' : inviteCard(d)}
    ${ddayCard}${cards.top}${savingsCard}${monthCard}${cards.bottom}
    <div class="nudge">${nudge}</div>`;
}

// ── ② 가계부 ──
export function ledger(d, st) {
  const p = people(d.space);
  const rows = d.txs.filter((t) => monthOf(t.spent_on) === st.month);
  const m = summarizeMonth(rows, st.filter);
  const cats = d.space.categories;
  const catOf = (id) => cats.find((x) => x.id === id) || { name: '분류 없음', color: '#A39A9E' };
  const payers = [...p.members.map((x) => x.user_id), TOGETHER];
  // 이번 달에 쓴 분류 먼저, 안 쓴 분류는 뒤에 흐리게 (직접 추가한 분류도 바로 보이게)
  const used = (c) => rows.some((t) => t.category_id === c.id);
  const shown = cats.filter((c) => !c.hidden || st.filter === c.id);
  const hiddenN = cats.filter((c) => c.hidden).length;
  const usedCats = [...shown.filter(used), ...shown.filter((c) => !used(c))];
  const isThisMonth = st.month === monthOf(d.today);

  // 어느 분류에 많이 썼나: 막대 또는 원형 (설정에서 고름). 많이 쓴 5개 + 그 밖
  let parts = m.byCategory.map((x) => ({ label: catOf(x.category_id).name, color: safeColor(catOf(x.category_id).color), amount: x.amount }));
  if (parts.length > 6) parts = [...parts.slice(0, 5), { label: '그 밖', color: '#B9AFB4', amount: parts.slice(5).reduce((a, x) => a + x.amount, 0) }];
  const pct = splitPercent(parts.map((x) => x.amount));
  const legend = `<ul class="catlegend">${parts.map((x, i) => `<li><span class="sw" style="background:${x.color}"></span>${esc(x.label)}<b class="won">${esc(formatNumber(x.amount))}</b><span class="muted">${pct[i]}%</span></li>`).join('')}</ul>`;
  const payLine = `<div class="row small wrap payline">${payers.map((id) => `<span>${pill(p, id)} ${esc(formatNumber(m.byPayer[id] || 0))}</span>`).join('')}</div>`;
  const split = m.expense <= 0 ? '' : (st.chartStyle === 'pie'
    ? donut(parts, m.expense, pct)
    : `<div class="catbar" data-test="split-bar">${parts.map((x) => `<i style="flex:${x.amount};background:${x.color}"></i>`).join('')}</div>${legend}`) + payLine;

  const now = Date.now();
  const itemRow = (t) => {
    const cat = catOf(t.category_id);
    const by = recentlyEditedBy(t, now);   // 고친 뒤 하루가 지나면 "○○이 고침"은 안 보여요
    const editedBy = by ? ` · ${esc(p.name(by))}${josa(p.name(by), '이', '가')} 고침` : '';
    return `<button class="item" data-act="edit-tx" data-id="${esc(t.id)}">
        <span class="cat" style="background:${safeColor(cat.color)}">${esc(cat.name.slice(0, 1))}</span>
        <span class="t"><span class="title">${esc(t.memo || cat.name)}</span><span class="sub">${esc(cat.name)}${editedBy}</span></span>
        ${pill(p, t.paid_by)}
        <span class="won ${t.kind === 'income' ? 'plus' : ''}">${t.kind === 'income' ? '+' : ''}${esc(formatNumber(t.amount))}</span>
      </button>`;
  };
  const emptyText = st.filter ? '이 분류의 기록이 없어요.' : '이 달에는 기록이 없어요.';
  let list;
  if (st.ledgerView === 'calendar') {
    // 달력으로 보기: 칸마다 그날 쓴 돈, 날짜를 누르면 그날 기록과 합계
    const totals = dailyTotals(m.days);
    const sel = st.ledgerDay && st.ledgerDay.slice(0, 7) === st.month ? st.ledgerDay
      : (isThisMonth ? d.today : (m.days[0] ? m.days[0].date : `${st.month}-01`));
    const head = ['일', '월', '화', '수', '목', '금', '토'];
    const grid = monthGrid(st.month).map((week) => week.map(({ date, inMonth }) => {
      const tt = inMonth ? totals[date] : null;
      const cls = [inMonth ? '' : 'out', date === d.today ? 'today' : '', date === sel ? 'sel' : '', new Date(date + 'T00:00:00Z').getUTCDay() === 0 ? 'sun' : ''].filter(Boolean).join(' ');
      return `<button type="button" class="cday lday ${cls}" ${inMonth ? `data-act="ledger-day" data-v="${date}"` : 'disabled'} aria-label="${esc(shortDate(date))}${tt ? ` 지출 ${tt.expense}원` : ''}">
        <span class="n">${Number(date.slice(8))}</span>${tt && tt.expense ? `<span class="amt">${esc(shortWon(tt.expense))}</span>` : ''}${tt && tt.income ? `<span class="amt plus">+${esc(shortWon(tt.income))}</span>` : ''}</button>`;
    }).join('')).join('');
    const day = m.days.find((x) => x.date === sel);
    const tt = totals[sel] || { expense: 0, income: 0 };
    list = `<div class="card" data-test="ledger-calendar"><div class="cal">${head.map((h, i) => `<span class="ch ${i === 0 ? 'sun' : ''}">${h}</span>`).join('')}${grid}</div></div>
      <div class="day" data-test="ledger-day-total"><span>${esc(shortDate(sel))}</span><span>지출 ${esc(formatWon(tt.expense))}${tt.income ? ` · <span class="plus">수입 +${esc(formatWon(tt.income))}</span>` : ''}</span></div>
      ${day ? day.items.map(itemRow).join('') : `<div class="empty">${st.filter ? '이날은 이 분류의 기록이 없어요.' : '이날은 기록이 없어요.'}</div>`}`;
  } else {
    list = m.days.length ? m.days.map((day) => `
    <div class="day"><span>${esc(shortDate(day.date))}</span><span>${day.net > 0 ? '+' : ''}${esc(formatWon(day.net))}</span></div>
    ${day.items.map(itemRow).join('')}`).join('')
      : `<div class="empty">${emptyText}</div>`;
  }
  const viewToggle = `<div class="row view-row"><span class="muted small">보기</span><span class="segs" data-test="ledger-view">${[['list', '목록'], ['calendar', '달력']].map(([v, l]) => `<button type="button" class="${(st.ledgerView || 'list') === v ? 'on' : ''}" data-act="ledger-view" data-v="${v}">${l}</button>`).join('')}</span></div>`;

  return `<div class="top"><h2>가계부</h2>
      <div class="month"><button class="icon" data-act="month" data-step="-1" aria-label="이전 달">‹</button>
      <span data-test="month-label">${esc(monthLabel(st.month))}</span>
      <button class="icon" data-act="month" data-step="1" aria-label="다음 달" ${isThisMonth ? 'disabled' : ''}>›</button></div></div>
    <div class="card">
      <div class="row"><span class="muted">${isThisMonth ? '이번 달' : `${Number(st.month.slice(5))}월`} 지출</span><span class="won lg" data-test="ledger-expense">${esc(formatWon(m.expense))}</span></div>
      ${m.income ? `<div class="row small mt2"><span class="muted">수입</span><span class="won plus">+${esc(formatWon(m.income))}</span></div>` : ''}
      ${split}
    </div>
    <div class="chips" role="tablist">
      <button class="chip ${st.filter ? '' : 'on'}" data-act="filter" data-id="">전체</button>
      ${usedCats.map((c) => `<button class="chip ${st.filter === c.id ? 'on' : ''} ${used(c) ? '' : 'unused'}" data-act="filter" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('')}
      <button class="chip add" data-act="add-category" aria-label="분류 추가 · 숨기기">+ 추가${hiddenN ? ` · 숨김 ${hiddenN}` : ''}</button>
    </div>
    ${viewToggle}
    <div data-test="ledger-list">${list}</div>`;
}

/** 원형(도넛) 그래프: 조각 크기는 실제 비율, 옆 숫자는 합이 100% 가 되게 */
function donut(parts, total, pct) {
  let at = 0;
  const rings = parts.map((x) => {
    const share = (x.amount * 100) / total;
    const seg = share > 0 ? `<circle r="15.9155" cx="21" cy="21" fill="none" stroke="${x.color}" stroke-width="6"
      stroke-dasharray="${share.toFixed(3)} ${(100 - share).toFixed(3)}" stroke-dashoffset="${(25 - at).toFixed(3)}"></circle>` : '';
    at += share;
    return seg;
  }).join('');
  return `<div class="donut" data-test="split-pie">
      <svg viewBox="0 0 42 42" role="img" aria-label="분류별 지출 원형 그래프">
        <circle r="15.9155" cx="21" cy="21" fill="none" stroke="var(--line)" stroke-width="6"></circle>${rings}
      </svg>
      <ul>${parts.map((x, i) => `<li><span class="sw" style="background:${x.color}"></span>${esc(x.label)}
        <b class="won">${esc(formatNumber(x.amount))}</b><span class="muted">${pct[i]}%</span></li>`).join('')}</ul>
    </div>`;
}

// ── ④ 저축 ──
export function savings(d, st) {
  const p = people(d.space);
  const goal = d.space.goal;
  if (!goal || st.goalEditing) return goalForm(d, goal);
  const s = savingsOf(d);
  const max = Math.max(1, ...s.monthly.map((x) => x.amount), s.perMonth || 0);
  const line = savingsLine(s);
  const shares = splitPercent(p.members.map((x) => s.contributions[x.user_id] || 0));
  const contrib = d.space.couple.show_contribution && p.partner && s.contributed > 0
    ? `<div class="row small pad" data-test="contribution"><span>함께 모은 비율 ${p.members.map((x, i) => pill(p, x.user_id, ` ${shares[i]}%`)).join(' ')}</span></div>`
    : '';
  const recent = d.savings.slice().sort((a, b) => (a.saved_on < b.saved_on ? 1 : -1)).slice(0, 10);

  return `<div class="top"><h2>결혼 자금 모으기</h2><button class="link" data-act="goal-edit">목표 수정</button></div>
    <div class="card">
      <div class="muted">지금까지 모은 돈</div>
      <div class="big" data-test="saved-big">${esc(formatBaek(s.saved))}</div>
      <div class="muted mb">목표 ${esc(formatBaek(s.target))}${s.targetDate ? ` · ${esc(longDate(s.targetDate))}까지` : ''}</div>
      <div class="bar fat"><i style="width:${Math.min(100, s.percent)}%;background:var(--mint)"></i></div>
      <div class="row small mt"><span data-test="percent">${s.percent}% 왔어요</span><span class="muted">${s.done ? '목표 달성!' : `${esc(formatBaek(s.remaining))} 남음`}</span></div>
    </div>
    <div class="grid4">
      <div><span class="muted">남은 기간</span><b>${s.monthsLeft == null ? '날짜 미정' : `${s.monthsLeft}개월`}</b></div>
      <div><span class="muted">매달 필요</span><b data-test="per-month">${s.perMonth == null ? '-' : esc(formatBaek(s.perMonth))}</b></div>
      <div><span class="muted">최근 ${s.recentMonths || 3}개월 평균</span><b>${s.recentAvg == null ? '-' : esc(formatBaek(s.recentAvg))}</b></div>
      <div><span class="muted">예상 도착</span><b>${s.projectedMonth ? esc(monthText(s.projectedMonth)) : '-'}</b></div>
    </div>
    ${line ? `<div class="${s.monthsEarly != null && s.monthsEarly < 0 ? 'info' : 'good'}">${esc(line)}</div>` : ''}
    <div class="card">
      <div class="row"><b>달마다 모은 돈</b><span class="muted">단위: 만 원</span></div>
      <div class="chart">
        ${s.perMonth ? `<div class="target" style="bottom:${(s.perMonth / max) * 100}%"><span>매달 필요 ${esc(formatNumber(Math.floor(s.perMonth / 10000)))}</span></div>` : ''}
        ${s.monthly.map((x) => `<div class="col ${x.current ? 'now' : ''}"><i style="height:${(x.amount / max) * 100}%" title="${esc(formatWon(x.amount))}"></i></div>`).join('')}
      </div>
      <div class="chart-labels">${s.monthly.map((x) => `<span>${Number(x.month.slice(5))}월</span>`).join('')}</div>
    </div>
    ${contrib}
    <button class="btn full" data-act="add-saving">+ 저축 기록하기</button>
    ${productsSection(d, p)}
    ${investSection(d, p)}
    <div class="section-title">최근 저축</div>
    ${recent.length ? recent.map((e) => `<div class="item static">
        <span class="t"><span class="title">${esc(formatWon(e.amount))}</span><span class="sub">${esc(shortDate(e.saved_on))}${e.memo ? ` · ${esc(e.memo)}` : ''}</span></span>
        ${pill(p, e.saved_by)}
        <button class="icon del" data-act="del-saving" data-id="${esc(e.id)}" aria-label="이 저축 기록 지우기">×</button></div>`).join('')
      : '<div class="empty">아직 저축 기록이 없어요.</div>'}`;
}

// 정기적금 · 예금: 만기 때 받을 돈(세후 예상)과 남은 날
function productsSection(d, p) {
  const sum = summarizeProducts(d.products || [], d.today);
  const ownerName = (o) => (o === 'both' ? '둘이 같이' : p.name(o));
  return `<div class="row section-row"><span class="section-title">적금 · 예금</span><button class="link" data-act="add-product">+ 추가</button></div>
    ${sum.rows.length ? `<div class="card prod-sum">
        <div class="row"><span class="muted">만기 때 받을 돈 <span class="small">(세후 예상)</span></span><b class="won" data-test="prod-total">${esc(formatWon(sum.total))}</b></div>
        <div class="row small mt2"><span class="muted">지금까지 넣은 돈</span><span class="won">${esc(formatWon(sum.paid))}</span></div>
        ${sum.next ? `<div class="row small mt2"><span class="muted">가장 가까운 만기</span><span>${esc(sum.next.p.name)} · <b>D-${formatNumber(sum.next.c.daysLeft)}</b></span></div>` : ''}
      </div>
      ${sum.rows.map(({ p: x, c }) => `<button class="product" data-act="edit-product" data-id="${esc(x.id)}">
        <span class="row"><b>${esc(x.name)}</b><span class="pill ${c.matured ? 'decided' : 'dpill'}" data-test="prod-dday">${c.matured ? '만기 지남' : `D-${formatNumber(c.daysLeft)}`}</span></span>
        <span class="sub">${KINDS[x.kind]} · ${x.kind === 'installment' ? `월 ${esc(formatBaek(x.amount))}` : esc(formatBaek(x.amount))} · 연 ${formatRate(x.rate_bp)}${c.months ? ` · ${c.months}개월` : ''} · ${esc(ownerName(x.owner))}</span>
        <span class="bar thin"><i style="width:${c.progress}%;background:var(--mint)"></i></span>
        <span class="row small"><span>만기 ${esc(longDate(x.maturity_date))}</span><span class="muted">${c.matured ? '찾아가세요!' : `${formatNumber(c.daysLeft)}일 남음`}</span></span>
        <span class="row mt2"><span class="muted small">만기 때 받을 돈 (세후 예상)</span><b class="won">${esc(formatWon(c.total))}</b></span>
        <span class="muted tiny-line">원금 ${esc(formatNumber(c.principal))} + 이자 ${esc(formatNumber(c.net))} (세전 ${esc(formatNumber(c.gross))}${c.tax ? ` − 세금 ${esc(formatNumber(c.tax))}` : ' · 비과세'})</span>
      </button>`).join('')}`
    : `<button class="card cta full-cta" data-act="add-product"><b>정기적금·예금을 넣어 볼까요?</b><span class="muted">만기 때 이자가 얼마인지, 만기까지 며칠 남았는지 알려 드려요</span></button>`}`;
}

// 투자: 넣은 돈 · 지금 평가금액 · 수익률
function investSection(d, p) {
  const s = summarizeInvestments(d.investments || []);
  const ownerName = (o) => (o === 'both' ? '둘이 같이' : p.name(o));
  const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  return `<div class="row section-row"><span class="section-title">투자 <span class="muted small">주식 · 코인 · 펀드</span></span><button class="link" data-act="add-invest">+ 추가</button></div>
    ${s.rows.length ? `<div class="card prod-sum" data-test="invest-sum">
        <div class="row"><span class="muted">지금 평가금액</span><b class="won">${esc(formatWon(s.value))}</b></div>
        <div class="row small mt2"><span class="muted">넣은 돈</span><span class="won">${esc(formatWon(s.invested))}</span></div>
        <div class="row small mt2"><span class="muted">손익</span><b class="won pl ${tone(s.profit)}">${s.profit > 0 ? '+' : ''}${esc(formatNumber(s.profit))}원 (${esc(s.rate)})</b></div>
      </div>
      ${s.rows.map(({ x, c }) => `<button class="product" data-act="edit-invest" data-id="${esc(x.id)}">
        <span class="row"><b>${esc(x.name)}</b><span class="pl ${tone(c.profit)}" data-test="invest-rate">${esc(c.rate)}</span></span>
        <span class="sub">${INVEST_KINDS[x.kind]} · ${esc(ownerName(x.owner))} · ${esc(shortDate(x.valued_on))} 기준</span>
        <span class="row mt2"><span class="muted small">넣은 돈 ${esc(formatNumber(x.invested))}</span><b class="won">${esc(formatWon(x.value))}</b></span>
        <span class="muted tiny-line">손익 <span class="pl ${tone(c.profit)}">${c.profit > 0 ? '+' : ''}${esc(formatNumber(c.profit))}원</span> · 눌러서 평가금액 업데이트</span>
      </button>`).join('')}
      <p class="muted small">투자는 값이 계속 바뀌어서 결혼 자금 목표에는 자동으로 더하지 않아요.</p>`
    : `<button class="card cta full-cta" data-act="add-invest"><b>주식·코인도 같이 볼까요?</b><span class="muted">넣은 돈과 지금 평가금액만 적으면 수익률을 계산해 드려요</span></button>`}`;
}

function goalForm(d, goal) {
  const wd = d.space.couple.wedding_date;
  return `<div class="top"><h2>결혼 자금 목표</h2></div>
    <form class="card form" data-form="goal" novalidate>
      <label>목표 금액<input name="target" inputmode="numeric" autocomplete="off" placeholder="예: 70,000,000" value="${goal ? esc(formatNumber(goal.target_amount)) : ''}" data-money></label>
      <label>지금까지 모은 돈 <span class="muted">(둘이 합쳐서)</span><input name="start" inputmode="numeric" autocomplete="off" placeholder="예: 24,000,000" value="${goal ? esc(formatNumber(goal.start_amount)) : ''}" data-money></label>
      <label>목표 날짜 <span class="muted">${wd ? '(비우면 결혼 날짜)' : '(선택)'}</span><input name="date" type="date" value="${goal && goal.target_date ? esc(goal.target_date) : ''}"></label>
      <p class="error" data-error hidden></p>
      <div class="row gap"><button class="btn" type="submit">저장하기</button>${goal ? '<button class="btn ghost" type="button" data-act="goal-cancel">취소</button>' : ''}</div>
    </form>`;
}

// 디자인 선택지 (키, 이름, 미리보기 색 3개)
export const THEMES = [
  ['rose', '로즈 (기본)', '#E2657A', '#4FAE92', '#FFF8F2'],
  ['pastel', '파스텔', '#B79CF2', '#F4A8C8', '#FBF8FF'],
  ['sky', '하늘', '#3F83CF', '#6FC3E8', '#F4F9FE'],
  ['lemon', '레몬', '#E0A100', '#5FA36A', '#FFFBEC'],
  ['bright', '밝은 톤', '#FF6A4D', '#2F80ED', '#FFFFFF'],
  ['dark', '어두운 톤', '#211E28', '#F07C91', '#0C0B0F'],
];
export const FONTS = [
  ['system', '기본 고딕', '-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif', '폰 기본 글꼴'],
  ['gowun', '고운돋움', '"Gowun Dodum",sans-serif', '부드러운 고딕'],
  ['jua', '주아', '"Jua",sans-serif', '둥글고 귀여운'],
  ['myeongjo', '나눔명조', '"Nanum Myeongjo",serif', '단정한 명조'],
];

// ── 설정 ──
/** 앱 버전 — web/sw.js 의 VERSION 과 같아야 해요 (검사로 확인) */
export const APP_VERSION = '2.9.0';

export function settings(d, st, { demo, email }) {
  const p = people(d.space);
  const c = d.space.couple;
  return `<div class="top"><h2>설정</h2></div>
    <div class="section-title">우리 정보</div>
    <form class="card form" data-form="rename" novalidate>
      <label>내 이름<input name="nickname" maxlength="12" value="${esc(p.me.nickname)}"></label>
      <p class="muted">짝꿍: ${p.partner ? esc(p.partner.nickname) : '아직 연결 전이에요'}</p>
      <p class="error" data-error hidden></p>
      <button class="btn small" type="submit">이름 저장</button>
    </form>
    ${p.partner ? '' : inviteCard(d)}
    <div class="section-title">결혼</div>
    <form class="card form" data-form="wedding" novalidate>
      <label>결혼 날짜<input name="wedding_date" type="date" value="${esc(c.wedding_date || '')}"></label>
      <label>목표 시기 <span class="muted">(날짜가 아직 없으면, 예: 2028년 가을)</span><input name="wedding_target" maxlength="40" value="${esc(c.wedding_target || '')}"></label>
      <label>만난 날 <span class="muted">(선택)</span><input name="anniversary" type="date" value="${esc(c.anniversary || '')}"></label>
      <p class="error" data-error hidden></p>
      <button class="btn small" type="submit">저장하기</button>
    </form>
    <div class="section-title">디자인 <span class="muted">(이 폰에만 적용)</span></div>
    <div class="card">
      <b class="small">색</b>
      <div class="themes mt">${THEMES.map(([k, label, a, b, c]) => `<button type="button" class="${(st.theme || 'rose') === k ? 'on' : ''}" data-act="theme" data-v="${k}">
        <span class="sw3"><i style="background:${a}"></i><i style="background:${b}"></i><i style="background:${c}"></i></span>${label}</button>`).join('')}</div>
      <b class="small" style="display:block;margin-top:14px">글꼴</b>
      <div class="fonts mt">${FONTS.map(([k, label, fam, note]) => `<button type="button" class="${(st.font || 'system') === k ? 'on' : ''}" data-act="font" data-v="${k}" style="font-family:${fam}">${label}<small>${note}</small></button>`).join('')}</div>
    </div>
    <div class="section-title">보기</div>
    <div class="card row"><span>가계부 분류별 그래프</span>
      <span class="segs">${[['bar', '막대'], ['pie', '원형']].map(([v, l]) => `<button type="button" class="${(st.chartStyle || 'bar') === v ? 'on' : ''}" data-act="chart-style" data-v="${v}">${l}</button>`).join('')}</span></div>
    <div class="card row"><span>가계부 기본 보기</span>
      <span class="segs">${[['list', '목록'], ['calendar', '달력']].map(([v, l]) => `<button type="button" class="${(st.ledgerView || 'list') === v ? 'on' : ''}" data-act="ledger-view" data-v="${v}">${l}</button>`).join('')}</span></div>
    <label class="card toggle"><span>저축 화면에 '함께 모은 비율' 보이기</span>
      <input type="checkbox" data-act="toggle-contribution" ${c.show_contribution ? 'checked' : ''}></label>
    ${demo ? `<div class="section-title">체험 모드</div>
      <div class="card"><p>탭(창)을 두 개 열면 폰 두 대처럼 써 볼 수 있어요. 한쪽에서 사람을 바꿔 보세요.</p>
      <div class="row gap"><button class="btn small" data-act="switch-user">${esc(p.partner ? p.partner.nickname : '')}${p.partner ? josa(p.partner.nickname, '으로', '로') : ''} 바꾸기</button>
      <button class="btn small ghost danger" data-act="reset-demo">${st.confirmReset ? '정말 지울까요? 한 번 더 누르세요' : '체험 데이터 지우기'}</button></div></div>`
    : `<div class="section-title">계정</div>
      <div class="card"><p class="muted">${esc(email || '')}</p><button class="btn small ghost" data-act="logout">로그아웃</button></div>`}
    <p class="muted small center" data-test="app-version">OWD 앱 버전 ${APP_VERSION}</p>
    <div class="section-title">폰에 앱으로 설치하기</div>
    <div class="card small">
      <p><b>아이폰</b> · Safari 로 열고 아래 공유 버튼 → '홈 화면에 추가'</p>
      <p><b>안드로이드</b> · Chrome 으로 열고 오른쪽 위 ⋮ → '앱 설치' 또는 '홈 화면에 추가'</p>
    </div>
    <p class="muted center small">OWD · Our Wedding Day 2차 · ${demo ? '체험 모드' : '우리 공간'}</p>`;
}

// ── 시작 화면들 ──
export function welcome() {
  return `<div class="onboard">
    <div class="logo" aria-hidden="true"><i></i><i></i></div>
    <h1>OWD</h1>
    <p class="muted"><b>Our Wedding Day</b> · 같이 쓰는 가계부 · 결혼 D-DAY · 결혼 자금 · 배드민턴 · 우리 게시판</p>
    <div class="banner demo">지금은 <b>체험 모드</b>예요. 이 기기에만 저장되고, 둘이 함께 쓰려면 Supabase 를 연결해야 해요 (README 참고).</div>
    <button class="btn full" data-act="start-demo" data-sample="1">예시 데이터로 체험하기</button>
    <button class="btn full ghost" data-act="start-demo" data-sample="0">빈 공간으로 시작하기</button>
  </div>`;
}

export function login(st) {
  const signup = st.authMode === 'signup';
  return `<div class="onboard">
    <div class="logo" aria-hidden="true"><i></i><i></i></div>
    <h1>OWD</h1>
    <p class="muted">Our Wedding Day</p>
    <form class="card form" data-form="auth" novalidate>
      <label>이메일<input name="email" type="email" autocomplete="email" required></label>
      <label>비밀번호 <span class="muted">${signup ? '(6자 이상)' : ''}</span><input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="6"></label>
      <p class="error" data-error ${st.authError ? '' : 'hidden'}>${esc(st.authError || '')}</p>
      ${st.authInfo ? `<p class="good">${esc(st.authInfo)}</p>` : ''}
      <button class="btn full" type="submit">${signup ? '가입하기' : '로그인'}</button>
    </form>
    <button class="link" data-act="auth-mode">${signup ? '이미 가입했어요 → 로그인' : '처음이에요 → 가입하기'}</button>
  </div>`;
}

export function noSpace(st) {
  return `<div class="onboard">
    <h1>우리 공간 만들기</h1>
    <p class="muted">먼저 만든 사람이 초대 코드를 받아 짝꿍에게 보내요.</p>
    <form class="card form" data-form="create" novalidate>
      <b>처음 만드는 사람</b>
      <label>내 이름<input name="nickname" maxlength="12" placeholder="예: 지민" required></label>
      <p class="error" data-error hidden></p>
      <button class="btn full" type="submit">우리 공간 만들기</button>
    </form>
    <form class="card form" data-form="join" novalidate>
      <b>초대 코드를 받은 사람</b>
      <label>초대 코드<input name="code" maxlength="10" autocapitalize="characters" autocomplete="off" placeholder="예: M49E6W" required></label>
      <label>내 이름<input name="nickname" maxlength="12" placeholder="예: 도윤" required></label>
      <p class="error" data-error hidden></p>
      <button class="btn full" type="submit">들어가기</button>
    </form>
    <button class="link" data-act="logout">다른 계정으로 로그인</button>
  </div>`;
}

export function invited(code, expiresAt) {
  const exp = new Date(expiresAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `<div class="onboard">
    <h1>우리 공간이 생겼어요</h1>
    <p class="muted">이 코드를 짝꿍에게 보내 주세요. 짝꿍이 가입하고 코드를 넣으면 연결돼요.</p>
    <div class="code big" data-test="invite-code">${esc(code)}</div>
    <p class="muted">${esc(exp)}까지 · 한 번만 쓸 수 있어요</p>
    <button class="btn full" data-act="share-code" data-code="${esc(code)}">짝꿍에게 보내기</button>
    <button class="btn full ghost" data-act="go-app">먼저 둘러보기</button>
  </div>`;
}

const TAB_OF = { home: 'home', ledger: 'ledger', board: 'all', post: 'all', all: 'all', savings: 'all', badminton: 'badminton', tourney: 'badminton', settings: 'all', calendar: 'calendar', album: 'all' };
export function tabbar(route, unread = 0) {
  const cur = TAB_OF[route] || 'home';
  const ICON = { home: '🏠', ledger: '💰', calendar: '📅', badminton: '🏸' };
  const tab = (r, label, extra = '') => `<a href="#${r}" class="${cur === r ? 'on' : ''} ${extra}" ${cur === r ? 'aria-current="page"' : ''}><span class="ic ic-${r}" aria-hidden="true">${ICON[r] || ''}</span>${label}</a>`;
  return `<nav class="tabbar six">${tab('home', '홈')}${tab('ledger', '가계부')}
    <button class="plus" data-act="add" aria-label="기록하기">+</button>
    ${tab('calendar', '캘린더')}${tab('badminton', '배드민턴')}</nav>`;
}
/** 화면 맨 위 얇은 줄: 오른쪽 [···] = 전체 메뉴 (게시판 · 결혼 자금 · 설정 …) */
export function appbar(route, unread = 0) {
  const on = (TAB_OF[route] || '') === 'all';
  return `<header class="appbar"><a href="#home" class="brand">OWD</a>
    <a href="#all" class="more ${on ? 'on' : ''} ${unread ? 'dot-new' : ''}" aria-label="전체 메뉴${unread ? ` · 새 글 ${unread}개` : ''}" data-test="more">···</a></header>`;
}

export { seoulToday };
