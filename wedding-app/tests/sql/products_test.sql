-- 적금·예금 표 검사
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned
insert into auth.users (id, email) values ('99999999-9999-9999-9999-999999999991', 'p1@owd'), ('99999999-9999-9999-9999-999999999992', 'p2@owd');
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

select set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999991', false);
set role authenticated;
select public.create_couple('민') \gset
select id as cid from public.couples \gset
insert into public.savings_products (couple_id, kind, name, owner, amount, rate_bp, start_date, maturity_date, created_by)
  values (:'cid', 'installment', '결혼 적금', 'both', 500000, 350, '2026-12-07', '2027-12-07', '99999999-9999-9999-9999-999999999992')
  returning id as pid \gset
select pg_temp.check((select created_by = '99999999-9999-9999-9999-999999999991' from public.savings_products where id = :'pid'), '적금 저장 · 만든 사람은 서버가 채움');
select pg_temp.must_fail(format($q$insert into public.savings_products (couple_id, kind, name, owner, amount, rate_bp, start_date, maturity_date) values (%L,'deposit','x','both',1000,2001,'2026-01-01','2027-01-01')$q$, :'cid'), '이율 20% 초과 거절', 'rate_bp_check');
select pg_temp.must_fail(format($q$insert into public.savings_products (couple_id, kind, name, owner, amount, rate_bp, start_date, maturity_date) values (%L,'deposit','x','both',1000,300,'2027-01-01','2027-01-01')$q$, :'cid'), '만기일이 가입일 이후가 아니면 거절', 'check');
select pg_temp.must_fail(format($q$insert into public.savings_products (couple_id, kind, name, owner, amount, rate_bp, start_date, maturity_date) values (%L,'deposit','x','99999999-9999-9999-9999-999999999992',1000,300,'2026-01-01','2027-01-01')$q$, :'cid'), '공간 밖 사람을 주인으로 못 씀', '멤버가 아니에요');
with u as (update public.savings_products set amount = 600000 where id = :'pid' and version = 1 returning version) select pg_temp.check((select version = 2 from u), '고치면 version 2');
reset role;
select set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999992', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.savings_products), '다른 사람은 우리 적금을 못 봄');
select pg_temp.must_fail('delete from public.savings_products', '진짜 삭제는 막힘', 'permission denied');
reset role;
\echo 'ALL PRODUCT SQL TESTS PASSED'
