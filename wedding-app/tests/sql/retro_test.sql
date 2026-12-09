-- 회고 검사
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000001', 'r1@owd'), ('aaaaaaaa-0000-0000-0000-000000000002', 'r2@owd'), ('aaaaaaaa-0000-0000-0000-000000000003', 'r3@owd');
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

select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
set role authenticated;
select public.create_couple('민')->>'code' as code \gset
select id as cid from public.couples \gset
select public.save_tournament('{"name":"회고 대회","start_date":"2026-12-05","entries":[{"who":"both","event":"XD"}]}'::jsonb)->>'id' as tid \gset
insert into public.retro_items (couple_id, tournament_id, kind, body, status) values (:'cid', :'tid', 'try', '서브 리시브 낮게', 'done') returning id as rid \gset
select pg_temp.check((select author = 'aaaaaaaa-0000-0000-0000-000000000001' and status = 'open' from public.retro_items where id = :'rid'), '회고 저장 · 쓴 사람은 서버가 · 처음은 연습 중');
select pg_temp.must_fail(format($q$insert into public.retro_items (couple_id, tournament_id, kind, body) values (%L, %L, 'good', '  ')$q$, :'cid', :'tid'), '빈 회고 거절', 'body_check');
select pg_temp.must_fail(format($q$insert into public.retro_items (couple_id, tournament_id, kind, body) values (%L, %L, 'meh', 'x')$q$, :'cid', :'tid'), '없는 종류 거절', 'kind_check');
reset role;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000002', false);
set role authenticated;
select public.join_couple(:'code', '재민') \gset
with u as (update public.retro_items set cheers = 1 where id = :'rid' and version = 1 returning cheers, status) select pg_temp.check((select cheers = 1 and status = 'open' from u), '짝꿍이 "좋아졌어요" 1번 (아직 연습 중)');
select pg_temp.must_fail(format($q$update public.retro_items set body = '몰래' where id = %L$q$, :'rid'), '짝꿍 회고 내용은 못 고침', '내가 쓴 회고만');
select pg_temp.must_fail(format($q$update public.retro_items set deleted_at = now() where id = %L$q$, :'rid'), '짝꿍 회고는 못 지움', '내가 쓴 회고만');
reset role;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000003', false);
set role authenticated;
select public.create_couple('남') \gset
select id as other from public.couples \gset
select pg_temp.check((select count(*) = 0 from public.retro_items), '다른 커플은 우리 회고를 못 봄');
select pg_temp.must_fail(format($q$insert into public.retro_items (couple_id, tournament_id, kind, body) values (%L, %L, 'good', '우회')$q$, :'other', :'tid'), '남의 대회에 회고 우회 불가', '남길 수 없어요');
reset role;
\echo 'ALL RETRO SQL TESTS PASSED'
