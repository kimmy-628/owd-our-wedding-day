-- 백엔드 · 에러헌터 공동 검사: 권한(RLS), 2인 제한, 초대 코드, 동시 수정, 소프트 삭제
-- 실행: tests/sql/run.sh  (실패하면 'TEST FAIL' 과 함께 멈춤)
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'jimin@test'),
  ('22222222-2222-2222-2222-222222222222', 'doyun@test'),
  ('33333333-3333-3333-3333-333333333333', 'third@test'),
  ('44444444-4444-4444-4444-444444444444', 'other@test'),
  ('55555555-5555-5555-5555-555555555555', 'late@test');

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'TEST FAIL: %', what; end if;
  raise notice 'OK   %', what;
end $$;
-- 실패해야 하는 문장을 돌려 보고, 정말 실패하는지 확인
create function pg_temp.must_fail(stmt text, what text, expect text default null) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'TEST FAIL: 실패해야 하는데 통과함 — %', what;
exception when others then
  if sqlerrm like 'TEST FAIL%' then raise; end if;
  if expect is not null and position(expect in sqlerrm) = 0 then
    raise exception 'TEST FAIL: % — 엉뚱한 이유로 거절됨: %', what, sqlerrm;
  end if;
  raise notice 'OK   % (거절: %)', what, sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- 1. 로그인 안 한 사람
set role anon;
select pg_temp.must_fail('select count(*) from public.couples', '로그인 안 하면 표를 못 읽음');
select pg_temp.must_fail($q$select public.create_couple('누구')$q$, '로그인 안 하면 공간을 못 만듦');
reset role;

-- 2. 지민이 공간을 만든다
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
select public.create_couple(' 지민 ')->>'code' as code \gset
select pg_temp.check(:'code' ~ '^[A-HJ-NP-Z2-9]{6}$', '초대 코드 6자리, 헷갈리는 글자(0 O 1 I) 없음: ' || :'code');
select pg_temp.check((select count(*) = 1 from public.couples), '지민에게 공간 1개가 보임');
select pg_temp.check((select nickname = '지민' from public.couple_members), '이름 앞뒤 공백은 지워짐');
select pg_temp.check((select count(*) = 12 from public.categories), '기본 분류 12개가 생김 (2차 배드민턴 포함)');
select pg_temp.must_fail($q$select public.create_couple('지민2')$q$, '한 사람이 공간을 두 개 만들 수 없음', '이미 우리 공간');
select id as cid from public.couples \gset
reset role;

-- 3. 도윤이 소문자·띄어쓰기·하이픈 섞인 코드로 들어온다
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
set role authenticated;
select public.join_couple(lower(substr(:'code', 1, 3) || ' - ' || substr(:'code', 4)), '도윤') \gset
select pg_temp.check((select count(*) = 2 from public.couple_members), '도윤이 들어오고 멤버 2명이 보임');
reset role;

-- 4. 세 번째 사람은 못 들어옴
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
set role authenticated;
select pg_temp.must_fail($q$select public.create_couple('열세글자가넘는긴이름입니다')$q$, '이름 12글자 넘으면 거절', '1~12글자');
select pg_temp.must_fail($q$select public.create_couple('   ')$q$, '빈 이름은 거절', '1~12글자');
select pg_temp.must_fail(format('select public.join_couple(%L, %L)', :'code', '셋째'), '한 번 쓴 초대 코드는 다시 못 씀', '만료');
select pg_temp.check((select count(*) = 0 from public.couples), '셋째에게는 아무 공간도 안 보임');
reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
select pg_temp.must_fail('select public.new_invite()', '둘 다 들어온 뒤에는 새 초대 코드를 못 만듦', '두 사람');
reset role;
select pg_temp.must_fail(format($q$insert into public.couple_members (couple_id, user_id, nickname) values (%L, '33333333-3333-3333-3333-333333333333', '셋째')$q$, :'cid'),
                         '관리자 권한으로 직접 넣어도 3번째 멤버는 막힘', '두 사람');

-- 5. 다른 커플(D)은 지민·도윤 공간을 못 봄
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
set role authenticated;
select public.create_couple('다른사람')->>'code' as dcode \gset
select id as dcid from public.couples \gset
select id as dcat from public.categories where kind = 'expense' limit 1 \gset
select pg_temp.check((select count(*) = 1 from public.couples), 'D에게는 자기 공간만 보임');
select pg_temp.check((select count(*) = 0 from public.invites where couple_id = :'cid'), 'D는 남의 초대 코드를 못 봄');
reset role;

-- 6. 지민이 가계부를 쓴다
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
select id as food from public.categories where name = '식비' \gset
select id as salary from public.categories where name = '월급' \gset
insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by, memo, created_by)
  values (:'cid', 'expense', 48000, :'food', '2026-12-06', 'together', '성수 파스타', '22222222-2222-2222-2222-222222222222')
  returning id as tx \gset
select pg_temp.check((select created_by = '11111111-1111-1111-1111-111111111111' from public.transactions where id = :'tx'),
                     '작성자는 서버가 채움 (남의 이름으로 기록 못 함)');
insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by)
  values (:'cid', 'expense', 12500, :'food', '2026-12-06', '22222222-2222-2222-2222-222222222222');
select pg_temp.check(true, '결제자를 짝꿍(도윤)으로 기록 가능');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',1000,%L,'2026-12-06','44444444-4444-4444-4444-444444444444')$q$, :'cid', :'food'), '다른 공간 사람을 결제자로 못 씀', '멤버가 아니에요');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',1000,%L,'2026-12-06','together')$q$, :'cid', :'dcat'), '다른 공간의 분류를 못 씀', '분류가');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',1000,%L,'2026-12-06','together')$q$, :'cid', :'salary'), '지출에 수입 분류를 못 씀', '분류가');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',0,%L,'2026-12-06','together')$q$, :'cid', :'food'), '0원은 거절', 'amount_check');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',-500,%L,'2026-12-06','together')$q$, :'cid', :'food'), '음수 금액은 거절', 'amount_check');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',10000000000,%L,'2026-12-06','together')$q$, :'cid', :'food'), '100억 원 이상은 거절', 'amount_check');
insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by)
  values (:'cid', 'expense', 9999999999, :'food', '2026-12-06', 'together');
select pg_temp.check(true, '99억 9999만 9999원까지는 저장됨');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by, memo) values (%L,'expense',1000,%L,'2026-12-06','together', repeat('가', 61))$q$, :'cid', :'food'), '메모 60자 넘으면 거절', 'memo_check');
select pg_temp.must_fail(format($q$update public.transactions set couple_id = %L where id = %L$q$, :'dcid', :'tx'), '기록을 남의 공간으로 옮길 수 없음', '옮길 수 없어요');
select pg_temp.must_fail('delete from public.transactions', '진짜 삭제(DELETE)는 막힘', 'permission denied');
reset role;

-- 7. D 는 남의 기록을 못 보고 못 넣음
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.transactions), 'D에게 지민·도윤 가계부가 안 보임');
select pg_temp.must_fail(format($q$insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by) values (%L,'expense',1000,%L,'2026-12-06','together')$q$, :'cid', :'food'), 'D가 지민·도윤 공간에 기록을 못 넣음', 'row-level security');
update public.transactions set amount = 1 where id = :'tx';
reset role;
select pg_temp.check((select amount = 48000 from public.transactions where id = :'tx'), 'D의 수정 시도는 아무것도 바꾸지 못함');

-- 8. 동시 수정: 둘 다 version 1 을 보고 고친다
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
set role authenticated;
with u as (update public.transactions set amount = 50000, version = 999 where id = :'tx' and version = 1 returning version, updated_by)
select pg_temp.check((select version = 2 and updated_by = '22222222-2222-2222-2222-222222222222' from u),
                     '도윤이 먼저 고침 → version 2 (앱이 보낸 999 는 무시), 고친 사람 = 도윤');
reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
with u as (update public.transactions set amount = 47000 where id = :'tx' and version = 1 returning 1)
select pg_temp.check((select count(*) = 0 from u), '지민이 옛 version 1 로 고치면 0건 → 앱이 "짝꿍이 먼저 고쳤어요" 안내');
select pg_temp.check((select amount = 50000 from public.transactions where id = :'tx'), '도윤이 고친 금액이 덮어써지지 않음');
-- 소프트 삭제와 되살리기
update public.transactions set deleted_at = now() where id = :'tx' and version = 2;
update public.transactions set deleted_at = null where id = :'tx' and version = 3;
select pg_temp.check((select deleted_at is null and version = 4 from public.transactions where id = :'tx'), '지웠다가 되살리기 가능');

-- 9. 저축
insert into public.savings_goal (couple_id, target_amount, target_date, start_amount) values (:'cid', 70000000, '2028-11-11', 24000000);
insert into public.savings_entries (couple_id, amount, saved_on, saved_by) values (:'cid', 2000000, '2026-12-01', '22222222-2222-2222-2222-222222222222');
select pg_temp.check(true, '저축 목표와 저축 기록 저장');
select pg_temp.must_fail(format($q$insert into public.savings_entries (couple_id, amount, saved_on, saved_by) values (%L, 1000, '2026-12-01', '44444444-4444-4444-4444-444444444444')$q$, :'cid'), '다른 공간 사람 이름으로 저축 기록 못 함', '멤버가 아니에요');
reset role;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.savings_goal where couple_id = :'cid') and (select count(*) = 0 from public.savings_entries where couple_id = :'cid'),
                     'D는 지민·도윤의 저축을 못 봄');
reset role;

-- 10. 만료된 초대 코드
update public.invites set expires_at = now() - interval '1 minute' where code = :'dcode';
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', false);
set role authenticated;
select pg_temp.must_fail(format('select public.join_couple(%L, %L)', :'dcode', '늦은사람'), '24시간 지난 초대 코드는 거절', '만료');
select pg_temp.must_fail($q$select public.join_couple('', '빈코드')$q$, '빈 코드는 거절');
reset role;

-- 11. 새 초대 코드를 받으면 예전 코드는 무효
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
set role authenticated;
select public.new_invite()->>'code' as dcode2 \gset
reset role;
select pg_temp.check((select count(*) = 1 from public.invites where couple_id = :'dcid' and used_by is null), '새 코드를 받으면 예전 미사용 코드는 사라짐');

\echo 'ALL SQL TESTS PASSED'
