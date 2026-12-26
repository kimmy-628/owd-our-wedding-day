-- OWD 2.9.0 업데이트: 이미 설치한 Supabase 에 이 파일 하나만 SQL Editor 에서 Run (0010)
-- 처음 설치라면 이 파일 말고 setup_all.sql 을 쓰세요.

-- ===== 0010_event_repeat.sql =====
-- OWD · 캘린더 일정에 끝 시간과 반복(매일·매주·2주마다·매달) 넣기
-- 0001~0009 다음에 SQL Editor 에서 Run.
-- 반복 일정은 한 줄로 저장하고, 화면에서 회차를 펼쳐 보여 줘요. 고치거나 지우면 모든 회차에 적용돼요.

alter table public.events
  add column end_time     text check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column repeat       text not null default 'none' check (repeat in ('none', 'daily', 'weekly', 'biweekly', 'monthly')),
  add column repeat_until date;

alter table public.events
  add constraint events_end_time_needs_start check (end_time is null or at_time is not null),
  add constraint events_end_time_after check (end_time is null or end_date > start_date or end_time > at_time),
  add constraint events_repeat_until_after check (repeat_until is null or repeat_until >= start_date);
