-- 캘린더 일정 검사
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
insert into auth.users (id, email) values ('cccccccc-0000-0000-0000-000000000001', 'e1@owd'), ('cccccccc-0000-0000-0000-000000000002', 'e2@owd'), ('cccccccc-0000-0000-0000-000000000003', 'e3@owd');
create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'TEST FAIL: %', what; end if; raise notice 'OK   %', what; end $$;
create function pg_temp.must_fail(stmt text, what text, expect text) returns void language plpgsql as $$
begin execute stmt; raise exception 'TEST FAIL: 실패해야 하는데 통과함 — %', what;
exception when others then
  if sqlerrm like 'TEST FAIL%' then raise; end if;
  if position(expect in sqlerrm) = 0 then raise exception 'TEST FAIL: % — 엉뚱한 이유: %', what, sqlerrm; end if;
  raise notice 'OK   % (거절: %)', what, sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000001', false);
set role authenticated;
select public.create_couple('민')->>'code' as code \gset
select id as cid from public.couples \gset
insert into public.events (couple_id, created_by, who, title, start_date, end_date, at_time)
  values (:'cid', 'cccccccc-0000-0000-0000-000000000009', 'cccccccc-0000-0000-0000-000000000001', '회식', '2026-12-08', '2026-12-08', '19:00') returning id as eid \gset
select pg_temp.check((select created_by = 'cccccccc-0000-0000-0000-000000000001' and version = 1 from public.events where id = :'eid'), '일정 저장 · 만든 사람은 서버가');
select pg_temp.must_fail(format($q$insert into public.events (couple_id, created_by, who, title, start_date, end_date) values (%L, auth.uid(), 'both', 'x', '2026-12-09', '2026-12-08')$q$, :'cid'), '끝이 시작보다 앞이면 거절', 'events_check');
select pg_temp.must_fail(format($q$insert into public.events (couple_id, created_by, who, title, start_date, end_date) values (%L, auth.uid(), 'both', 'x', '2026-12-01', '2027-01-05')$q$, :'cid'), '32일 넘는 일정 거절', 'events_check');
select pg_temp.must_fail(format($q$insert into public.events (couple_id, created_by, who, title, start_date, end_date, at_time) values (%L, auth.uid(), 'both', 'x', '2026-12-01', '2026-12-01', '25:00')$q$, :'cid'), '없는 시간 거절', 'at_time_check');
select pg_temp.must_fail(format($q$insert into public.events (couple_id, created_by, who, title, start_date, end_date) values (%L, auth.uid(), 'cccccccc-0000-0000-0000-000000000003', 'x', '2026-12-01', '2026-12-01')$q$, :'cid'), '멤버 아닌 사람 일정 거절', '멤버가 아니에요');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000002', false);
set role authenticated;
select public.join_couple(:'code', '재민') \gset
with u as (update public.events set title = '회식 (늦게 끝남)', who = 'both' where id = :'eid' and version = 1 returning version) select pg_temp.check((select version = 2 from u), '짝꿍도 일정 고칠 수 있음 · 버전 올라감');
with u as (update public.events set title = '옛 버전' where id = :'eid' and version = 1 returning 1) select pg_temp.check((select count(*) = 0 from u), '옛 버전으로 고치면 0줄 (충돌)');
select pg_temp.must_fail(format($q$update public.events set created_by = auth.uid() where id = %L$q$, :'eid'), '만든 사람은 못 바꿈', '바꿀 수 없어요');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', false);
set role authenticated;
select public.create_couple('남') \gset
select id as other from public.couples \gset
select pg_temp.check((select count(*) = 0 from public.events where couple_id = :'cid'), '다른 커플은 우리 일정을 못 봄');
with u as (update public.events set title = '해킹' where id = :'eid' returning 1) select pg_temp.check((select count(*) = 0 from u), '다른 커플은 우리 일정을 못 고침');
select pg_temp.must_fail(format($q$insert into public.events (couple_id, created_by, who, title, start_date, end_date) values (%L, auth.uid(), 'both', '우회', '2026-12-01', '2026-12-01')$q$, :'cid'), '남의 공간에 일정 넣기 불가', 'row-level security');
reset role;

-- 0006: 분류 숨기기 · 본선 진출 방식
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000001', false);
set role authenticated;
with u as (update public.categories set hidden = true where couple_id = :'cid' and name = '교통' returning hidden) select pg_temp.check((select bool_and(hidden) from u), '분류 숨기기 저장');
select public.save_tournament('{"name":"진출 방식 대회","start_date":"2026-12-12","entries":[{"who":"both","event":"XD","format":"groups","group_no":"2","group_rank":"2","advance":"wildcard"}]}'::jsonb)->>'id' as atid \gset
select pg_temp.check((select advance = 'wildcard' from public.entries where tournament_id = :'atid'), '본선 진출 방식(와일드카드) 저장');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-12","entries":[{"who":"both","event":"XD","advance":"magic"}]}'::jsonb)$q$, '없는 진출 방식 거절', 'advance_check');
reset role;

-- 0007: 투자
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000001', false);
set role authenticated;
insert into public.investments (couple_id, created_by, kind, name, owner, invested, value, valued_on)
  values (:'cid', auth.uid(), 'coin', '비트코인', 'both', 1000000, 1315000, '2026-12-05') returning id as iid \gset
select pg_temp.check((select version = 1 from public.investments where id = :'iid'), '투자 저장');
select pg_temp.must_fail(format($q$insert into public.investments (couple_id, created_by, kind, name, owner, invested, value, valued_on) values (%L, auth.uid(), 'gold', 'x', 'both', 1, 1, '2026-12-05')$q$, :'cid'), '없는 투자 종류 거절', 'investments_kind_check');
select pg_temp.must_fail(format($q$insert into public.investments (couple_id, created_by, kind, name, owner, invested, value, valued_on) values (%L, auth.uid(), 'stock', 'x', 'cccccccc-0000-0000-0000-000000000003', 1, 1, '2026-12-05')$q$, :'cid'), '멤버 아닌 사람 투자 거절', '멤버가 아니에요');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000002', false);
set role authenticated;
with u as (update public.investments set value = 1400000 where id = :'iid' and version = 1 returning version) select pg_temp.check((select version = 2 from u), '짝꿍도 평가금액 수정 가능');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.investments where couple_id = :'cid'), '다른 커플은 우리 투자를 못 봄');
reset role;

-- 0008: 연습 과제 '좋아졌어요'는 짝꿍만, 한 칸씩, 3번이면 끝
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000001', false);
set role authenticated;
insert into public.retro_items (couple_id, tournament_id, author, kind, body) values (:'cid', :'atid', auth.uid(), 'try', '헤어핀 낮게') returning id as rid \gset
select pg_temp.must_fail(format($q$update public.retro_items set cheers = 1 where id = %L$q$, :'rid'), '내가 쓴 과제는 내가 못 누름', '짝꿍이 눌러');
select pg_temp.must_fail(format($q$update public.retro_items set status = 'done' where id = %L$q$, :'rid'), '상태를 바로 끝낼 수 없음', '좋아졌어요를 눌러서만');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000002', false);
set role authenticated;
select pg_temp.must_fail(format($q$update public.retro_items set cheers = 2 where id = %L$q$, :'rid'), '한 번에 두 칸은 안 됨', '하나씩만');
update public.retro_items set cheers = 1 where id = :'rid';
update public.retro_items set cheers = 2 where id = :'rid';
select pg_temp.check((select status = 'open' and cheers = 2 from public.retro_items where id = :'rid'), '짝꿍이 2번 → 아직 연습 중');
update public.retro_items set cheers = 3 where id = :'rid';
select pg_temp.check((select status = 'done' and done_at is not null from public.retro_items where id = :'rid'), '3번 → 좋아졌어요(끝)');
update public.retro_items set cheers = 2 where id = :'rid';
select pg_temp.check((select status = 'open' and done_at is null from public.retro_items where id = :'rid'), '되돌리기 → 다시 연습 중');
reset role;

-- 0009: 앨범 사진
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000001', false);
set role authenticated;
insert into storage.objects (bucket_id, name) values ('photos', :'cid' || '/p1.jpg');
select pg_temp.check((select count(*) = 1 from storage.objects where name = :'cid' || '/p1.jpg'), '내 공간 폴더에 사진 파일 올리기');
select pg_temp.must_fail($q$insert into storage.objects (bucket_id, name) values ('photos', 'not-a-uuid/x.jpg')$q$, '이상한 폴더엔 못 올림', 'row-level security');
insert into public.photos (couple_id, uploaded_by, path, caption) values (:'cid', auth.uid(), :'cid' || '/p1.jpg', '첫 사진') returning id as pid \gset
select pg_temp.must_fail(format($q$insert into public.photos (couple_id, uploaded_by, path) values (%L, auth.uid(), 'other/p2.jpg')$q$, :'cid'), '다른 폴더 경로는 거절', 'photos_check');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000002', false);
set role authenticated;
select pg_temp.check((select count(*) = 1 from public.photos where id = :'pid') and (select count(*) = 1 from storage.objects where name = :'cid' || '/p1.jpg'), '짝꿍도 사진을 봄');
select pg_temp.must_fail(format($q$update public.photos set caption = '몰래' where id = %L$q$, :'pid'), '짝꿍 사진 설명은 못 고침', '내가 올린 사진만');
select pg_temp.must_fail(format($q$update public.photos set deleted_at = now() where id = %L$q$, :'pid'), '짝꿍 사진은 못 지움', '내가 올린 사진만');
with d as (delete from storage.objects where name = :'cid' || '/p1.jpg' returning 1) select pg_temp.check((select count(*) = 0 from d), '짝꿍 사진 파일도 못 지움');
reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.photos) and (select count(*) = 0 from storage.objects where bucket_id = 'photos'), '다른 커플은 우리 사진을 못 봄 (정보 · 파일 둘 다)');
select pg_temp.must_fail(format($q$insert into storage.objects (bucket_id, name) values ('photos', %L)$q$, :'cid' || '/hack.jpg'), '다른 커플은 우리 폴더에 못 올림', 'row-level security');
with d as (delete from storage.objects where name = :'cid' || '/p1.jpg' returning 1) select pg_temp.check((select count(*) = 0 from d), '다른 커플은 우리 사진 파일을 못 지움');
reset role;
