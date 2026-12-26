import test from 'node:test';
import assert from 'node:assert/strict';
import { monthGrid, checkEvent, itemsOn, upcomingEvents, occurrenceOn, timeLabel } from '../../web/src/lib/calendar.js';

test('달력 칸: 2026년 12월은 화요일 시작, 5주, 일요일부터', () => {
  const g = monthGrid('2026-12');
  assert.equal(g.length, 5);
  assert.equal(g[0][0].date, '2026-11-29');
  assert.equal(g[0][2].date, '2026-12-01');
  assert.equal(g[0][0].inMonth, false);
  assert.equal(g[4][6].date, '2027-01-02');
  assert.equal(g.flat().filter((c) => c.inMonth).length, 31);
});
test('달력 칸: 2026년 2월은 일요일 시작 4주', () => {
  const g = monthGrid('2026-02');
  assert.equal(g.length, 4);
  assert.equal(g[0][0].date, '2026-02-01');
});
test('일정 확인', () => {
  const m = ['a', 'b'];
  const ok = checkEvent({ who: 'a', title: '  회식 ', start_date: '2026-12-08', at_time: '19:00' }, m);
  assert.deepEqual(ok, { title: '회식', who: 'a', start_date: '2026-12-08', end_date: '2026-12-08', at_time: '19:00', end_time: null, repeat: 'none', repeat_until: null, memo: '' });
  assert.throws(() => checkEvent({ who: 'x', title: 'a', start_date: '2026-12-08' }, m), /누구/);
  assert.throws(() => checkEvent({ who: 'both', title: '', start_date: '2026-12-08' }, m), /1~40/);
  assert.throws(() => checkEvent({ who: 'both', title: 'a', start_date: '2026-12-08', end_date: '2026-12-07' }, m), /끝나는/);
  assert.throws(() => checkEvent({ who: 'both', title: 'a', start_date: '2026-12-01', end_date: '2027-01-02' }, m), /최대/);
  assert.throws(() => checkEvent({ who: 'both', title: 'a', start_date: '2026-12-08', at_time: '24:00' }, m), /시간/);
});
test('그날 일정: 여러 날 일정과 대회, 시간순', () => {
  const ev = [
    { id: 1, who: 'a', title: '출장', start_date: '2026-12-08', end_date: '2026-12-10', at_time: null },
    { id: 2, who: 'b', title: '회식', start_date: '2026-12-09', end_date: '2026-12-09', at_time: '19:00' },
    { id: 3, who: 'b', title: '병원', start_date: '2026-12-09', end_date: '2026-12-09', at_time: '09:30' },
  ];
  const tr = [{ id: 't', name: '대회', start_date: '2026-12-09', end_date: null }];
  assert.deepEqual(itemsOn('2026-12-09', ev, tr).map((x) => x.title), ['대회', '출장', '병원', '회식']);
  assert.equal(itemsOn('2026-12-11', ev, tr).length, 0);
  assert.equal(itemsOn('2026-12-10', ev, tr)[0].multi, true);
});
test('다가오는 일정: 진행 중 포함, n일 안만', () => {
  const ev = [
    { title: '진행중', start_date: '2026-12-05', end_date: '2026-12-08' },
    { title: '먼 일', start_date: '2026-12-30', end_date: '2026-12-30' },
    { title: '지난 일', start_date: '2026-12-01', end_date: '2026-12-02' },
    { title: '내일', start_date: '2026-12-08', end_date: '2026-12-08', at_time: '10:00' },
  ];
  assert.deepEqual(upcomingEvents(ev, '2026-12-07', 7).map((x) => x.title), ['진행중', '내일']);
});

test('일정 확인: 끝 시간과 반복', () => {
  const m = ['a'];
  const ok = checkEvent({ who: 'a', title: '학원', start_date: '2027-01-02', at_time: '10:00', end_time: '12:00', repeat: 'weekly', repeat_until: '2027-03-27' }, m);
  assert.equal(ok.end_time, '12:00');
  assert.equal(ok.repeat, 'weekly');
  assert.equal(timeLabel(ok), '10:00~12:00');
  assert.throws(() => checkEvent({ who: 'a', title: 'a', start_date: '2027-01-02', at_time: '10:00', end_time: '09:00' }, m), /끝나는 시간/);
  assert.throws(() => checkEvent({ who: 'a', title: 'a', start_date: '2027-01-02', repeat: 'yearly' }, m), /반복/);
  assert.throws(() => checkEvent({ who: 'a', title: 'a', start_date: '2027-01-02', repeat: 'weekly', repeat_until: '2027-01-01' }, m), /반복이 끝나는/);
  // 하루 종일이면 끝 시간은 버리고, 반복 안 함이면 반복 끝날도 버림
  const allDay = checkEvent({ who: 'a', title: 'a', start_date: '2027-01-02', end_time: '12:00', repeat_until: '2027-02-01' }, m);
  assert.equal(allDay.end_time, null);
  assert.equal(allDay.repeat_until, null);
  assert.equal(timeLabel(allDay), '하루 종일');
});
test('반복 일정: 매주 토요일 학원', () => {
  const e = { start_date: '2027-01-02', end_date: '2027-01-02', repeat: 'weekly', repeat_until: '2027-01-23' };
  assert.ok(occurrenceOn(e, '2027-01-02'));
  assert.ok(occurrenceOn(e, '2027-01-16'));
  assert.equal(occurrenceOn(e, '2027-01-17'), null);
  assert.equal(occurrenceOn(e, '2027-01-30'), null);              // 반복 끝난 뒤
  assert.equal(occurrenceOn(e, '2026-12-26'), null);              // 시작 전
  const ev = [{ id: 1, who: 'a', title: '학원', at_time: '10:00', ...e }];
  assert.deepEqual(itemsOn('2027-01-09', ev).map((x) => x.title), ['학원']);
  assert.deepEqual(upcomingEvents(ev, '2027-01-04', 7).map((x) => x.start_date), ['2027-01-09']);
});
test('반복 일정: 2주마다 · 매일 · 매달 · 여러 날', () => {
  const bi = { start_date: '2027-01-01', end_date: '2027-01-01', repeat: 'biweekly' };
  assert.ok(occurrenceOn(bi, '2027-01-15'));
  assert.equal(occurrenceOn(bi, '2027-01-08'), null);
  const daily = { start_date: '2027-01-01', end_date: '2027-01-01', repeat: 'daily', repeat_until: '2027-01-03' };
  assert.ok(occurrenceOn(daily, '2027-01-03'));
  assert.equal(occurrenceOn(daily, '2027-01-04'), null);
  const monthly = { start_date: '2027-01-31', end_date: '2027-01-31', repeat: 'monthly' };
  assert.equal(occurrenceOn(monthly, '2027-02-28'), null);        // 2월엔 31일이 없어 건너뜀
  assert.ok(occurrenceOn(monthly, '2027-03-31'));
  const trip = { start_date: '2027-01-01', end_date: '2027-01-02', repeat: 'weekly' };
  assert.deepEqual(occurrenceOn(trip, '2027-01-09'), { start: '2027-01-08', end: '2027-01-09' });
});
