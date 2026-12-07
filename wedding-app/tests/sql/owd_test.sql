-- 2차 검사: 게시판 권한·공지, 대회 저장과 참가비 → 가계부 연동 (돈계산 검사관 · 에러헌터)
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email) values
  ('66666666-6666-6666-6666-666666666666', 'a@owd'),
  ('77777777-7777-7777-7777-777777777777', 'b@owd'),
  ('88888888-8888-8888-8888-888888888888', 'd@owd');

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'TEST FAIL: %', what; end if;
  raise notice 'OK   %', what;
end $$;
create function pg_temp.must_fail(stmt text, what text, expect text default null) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'TEST FAIL: 실패해야 하는데 통과함 — %', what;
exception when others then
  if sqlerrm like 'TEST FAIL%' then raise; end if;
  if expect is not null and position(expect in sqlerrm) = 0 then raise exception 'TEST FAIL: % — 엉뚱한 이유: %', what, sqlerrm; end if;
  raise notice 'OK   % (거절: %)', what, sqlerrm;
end $$;
-- 연결된(살아 있는) 가계부 지출 합 = 연동 켠 종목 참가비 합 (가계부에서 직접 지운 것 제외)
create function pg_temp.linked_sum(cid uuid) returns bigint language sql as $$
  select coalesce(sum(t.amount), 0) from public.transactions t
  join public.categories c on c.id = t.category_id
  where t.couple_id = cid and c.name = '배드민턴' and t.deleted_at is null
$$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- 공간: A·B 커플, D 는 다른 커플
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
set role authenticated;
select public.create_couple('지민')->>'code' as code \gset
select id as cid from public.couples \gset
select pg_temp.check((select count(*) = 1 from public.categories where name = '배드민턴' and kind = 'expense'), '새 공간에 가계부 분류 "배드민턴" 이 자동으로 생김');
reset role;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false);
set role authenticated;
select public.join_couple(:'code', '도윤') \gset
reset role;
select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', false);
set role authenticated;
select public.create_couple('다른사람') \gset
reset role;

-- ── 게시판 ──
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
set role authenticated;
insert into public.posts (couple_id, topic, title, body, notice, author)
  values (:'cid', 'info', '대회 챙길 것', '라켓, 그립, 셔틀콕', true, '77777777-7777-7777-7777-777777777777')
  returning id as post, version as pv \gset
select pg_temp.check((select author = '66666666-6666-6666-6666-666666666666' and notice from public.posts where id = :'post'),
                     '글 쓴 사람은 서버가 채움 · 공지로 올리기 저장');
select pg_temp.must_fail(format($q$insert into public.posts (couple_id, body) values (%L, '   ')$q$, :'cid'), '빈 글은 거절', 'body_check');
select pg_temp.must_fail(format($q$insert into public.posts (couple_id, body, topic) values (%L, '글', 'ad')$q$, :'cid'), '없는 말머리는 거절', 'topic_check');
reset role;

select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false);
set role authenticated;
with u as (update public.posts set body = '도윤이 몰래 고침' where id = :'post' returning 1)
select pg_temp.check((select count(*) = 0 from u), '짝꿍 글의 내용은 고칠 수 없음 (0건)');
select pg_temp.check((select (public.set_post_flags(:'post', :'pv', false, null, null)->>'notice')::boolean = false),
                     '공지 내리기는 짝꿍도 가능');
select pg_temp.must_fail(format('select public.set_post_flags(%L, %s, true, null, null)', :'post', :'pv'), '옛 version 으로 공지 바꾸면 충돌', 'CONFLICT');
insert into public.comments (post_id, couple_id, body) values (:'post', :'cid', '무릎 보호대도!') returning id as cmt \gset
select pg_temp.check((select author = '77777777-7777-7777-7777-777777777777' from public.comments where id = :'cmt'), '댓글 쓴 사람 = 도윤');
select public.mark_post_seen(:'post');
select pg_temp.check((select count(*) = 1 from public.post_seen where post_id = :'post'), '글 본 시각 기록');
reset role;

select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', false);
set role authenticated;
select id as dcid from public.couples \gset
select pg_temp.check((select count(*) = 0 from public.posts where couple_id = :'cid') and (select count(*) = 0 from public.comments where couple_id = :'cid'),
                     '다른 커플은 우리 글·댓글을 못 봄');
select pg_temp.must_fail(format($q$insert into public.comments (post_id, couple_id, body) values (%L, %L, '끼어들기')$q$, :'post', :'cid'), '다른 커플은 댓글을 못 닮', 'row-level security');
select pg_temp.must_fail(format($q$insert into public.comments (post_id, couple_id, body) values (%L, %L, '내 공간으로 우회')$q$, :'post', :'dcid'), '남의 글에 내 공간으로 댓글 우회 불가', '댓글을 달 수 없어요');
select pg_temp.must_fail(format('select public.mark_post_seen(%L)', :'post'), '남의 글 본 표시 불가', '볼 수 없는');
select pg_temp.must_fail(format('select public.set_post_flags(%L, 2, true, null, null)', :'post'), '남의 글 공지 불가', 'CONFLICT');
reset role;

-- 지운 글에는 댓글 불가
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
set role authenticated;
insert into public.posts (couple_id, body) values (:'cid', '지울 글') returning id as p2 \gset
update public.posts set deleted_at = now() where id = :'p2';
select pg_temp.must_fail(format($q$insert into public.comments (post_id, couple_id, body) values (%L, %L, '늦은 댓글')$q$, :'p2', :'cid'), '지운 글에는 댓글 불가', '댓글을 달 수 없어요');

-- ── 대회 ──
select pg_temp.must_fail(format($q$insert into public.tournaments (couple_id, name, start_date, created_by) values (%L, '직접', '2026-12-05', '66666666-6666-6666-6666-666666666666')$q$, :'cid'),
                         '대회는 save_tournament 로만 저장 (직접 쓰기 막힘)', 'permission denied');
select public.save_tournament(jsonb_build_object(
  'name', '구청장배 생활체육 대회', 'start_date', '2026-12-05', 'place', '구민체육센터',
  'entries', jsonb_build_array(
    jsonb_build_object('who', 'both', 'event', 'XD', 'age_group', '30대', 'grade', 'C', 'fee', 40000, 'result', 'third',
      'matches', jsonb_build_array(
        jsonb_build_object('round', '예선', 'club', '스매시클럽', 'us', jsonb_build_array(25), 'them', jsonb_build_array(21)),
        jsonb_build_object('round', '4강', 'club', '한강A', 'us', jsonb_build_array(21, 21, 18), 'them', jsonb_build_array(23, 19, 21)))),
    jsonb_build_object('who', '66666666-6666-6666-6666-666666666666', 'event', 'WD', 'partner_name', '서연', 'fee', 30000,
      'link_ledger', false, 'result', 'top8', 'prize', '셔틀콕 1타')
  )))->>'id' as tid \gset
select version as tv from public.tournaments where id = :'tid' \gset
select pg_temp.check((select count(*) = 2 from public.entries where tournament_id = :'tid'), '대회 1개에 종목 2개 저장');
select pg_temp.check(pg_temp.linked_sum(:'cid') = 40000, '연동 켠 혼복 40,000원만 가계부에 기록 (여복은 연동 끔)');
select pg_temp.check((select memo = '구청장배 생활체육 대회 · 혼복 참가비' and paid_by = 'together' and spent_on = '2026-12-05'
                      from public.transactions where id = (select transaction_id from public.entries where tournament_id = :'tid' and event = 'XD')),
                     '가계부 메모 "대회명 · 혼복 참가비", 낸 사람 = 같이, 날짜 = 대회일');

select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[]}')$q$, '종목 없는 대회는 거절', '하나 이상');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"  ","start_date":"2026-12-05","entries":[{"who":"both","event":"XD"}]}')$q$, '대회명 없으면 거절', 'name_check');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","matches":[{"club":"","us":[25],"them":[20]}]}]}')$q$, '상대 클럽명 없으면 거절', '상대 클럽명');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","matches":[{"club":"A","us":[],"them":[]}]}]}')$q$, '점수 없으면 거절', '점수를 적어');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","matches":[{"club":"A","us":[21],"them":[21]}]}]}')$q$, '비긴 세트 거절', '비긴 세트');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","matches":[{"club":"A","us":[21,15],"them":[18,21]}]}]}')$q$, '1:1 세트로 끝난 경기 거절', '같아요');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","matches":[{"club":"A","us":[21.5],"them":[18]}]}]}')$q$, '소수 점수 거절', '0~99');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"88888888-8888-8888-8888-888888888888","event":"XD"}]}')$q$, '다른 공간 사람은 출전자로 못 씀', '멤버가 아니에요');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","end_date":"2026-12-04","entries":[{"who":"both","event":"XD"}]}')$q$, '끝나는 날이 시작 전이면 거절', 'check');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-05","entries":[{"who":"both","event":"XD","fee":-1}]}')$q$, '음수 참가비 거절', 'fee_check');
select pg_temp.check((select count(*) = 1 from public.tournaments), '실패한 저장은 아무것도 남기지 않음 (대회 1개 그대로)');
reset role;

-- 도윤이 고침: 혼복 참가비 45,000, 여복 연동 켬
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', false);
set role authenticated;
select id as xd, transaction_id as xd_tx from public.entries where tournament_id = :'tid' and event = 'XD' \gset
select id as wd from public.entries where tournament_id = :'tid' and event = 'WD' \gset
select public.save_tournament(jsonb_build_object('id', :'tid', 'version', :'tv', 'name', '구청장배 생활체육 대회', 'start_date', '2026-12-05',
  'entries', jsonb_build_array(
    jsonb_build_object('id', :'xd', 'who', 'both', 'event', 'XD', 'fee', 45000, 'result', 'third'),
    jsonb_build_object('id', :'wd', 'who', '66666666-6666-6666-6666-666666666666', 'event', 'WD', 'fee', 30000, 'link_ledger', true, 'result', 'top8'))))->>'version' as tv2 \gset
select pg_temp.check(pg_temp.linked_sum(:'cid') = 75000, '참가비 고치면 가계부도 따라 바뀜: 45,000 + 30,000 = 75,000');
select pg_temp.check((select transaction_id = :'xd_tx' from public.entries where id = :'xd'), '혼복 지출은 새로 만들지 않고 같은 기록을 고침');
select pg_temp.check((select count(*) = 2 from public.transactions t join public.categories c on c.id = t.category_id where c.name = '배드민턴' and t.deleted_at is null),
                     '배드민턴 지출은 딱 2건 (중복 없음)');
reset role;

-- 지민이 옛 version 으로 저장 → 충돌
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
set role authenticated;
select pg_temp.must_fail(format($q$select public.save_tournament(jsonb_build_object('id', %L, 'version', %s, 'name', '덮어쓰기', 'start_date', '2026-12-05', 'entries', jsonb_build_array(jsonb_build_object('who','both','event','XD'))))$q$, :'tid', :'tv'),
                         '짝꿍이 먼저 고친 대회를 옛 version 으로 저장하면 충돌', 'CONFLICT');
select pg_temp.check((select name = '구청장배 생활체육 대회' from public.tournaments where id = :'tid'), '충돌 시 아무것도 바뀌지 않음');

-- 가계부에서 혼복 지출을 직접 지우면, 대회를 다시 저장해도 되살리지 않음
update public.transactions set deleted_at = now() where id = :'xd_tx';
select public.save_tournament(jsonb_build_object('id', :'tid', 'version', :'tv2', 'name', '구청장배 생활체육 대회', 'start_date', '2026-12-05',
  'entries', jsonb_build_array(
    jsonb_build_object('id', :'xd', 'who', 'both', 'event', 'XD', 'fee', 45000, 'result', 'third')))) ->>'version' as tv3 \gset
select pg_temp.check(pg_temp.linked_sum(:'cid') = 0, '가계부에서 지운 지출은 되살리지 않고 · 폼에서 뺀 여복은 지출까지 지움 → 0');
select pg_temp.check((select deleted_at is not null from public.entries where id = :'wd'), '폼에서 뺀 여복 종목은 지움(표시만)');

-- 대회 지우기 → 되돌리기
select public.save_tournament(jsonb_build_object('name', '겨울 혼복 리그', 'start_date', '2026-12-12',
  'entries', jsonb_build_array(jsonb_build_object('who', 'both', 'event', 'XD', 'fee', 40000))))->>'id' as t2 \gset
select pg_temp.check(pg_temp.linked_sum(:'cid') = 40000, '두 번째 대회 참가비 40,000 기록');
select (public.delete_tournament(:'t2', 1))->>'version' as t2v \gset
select pg_temp.check(pg_temp.linked_sum(:'cid') = 0 and (select count(*) = 0 from public.entries where tournament_id = :'t2' and deleted_at is null),
                     '대회를 지우면 종목·가계부 지출까지 같이 지움');
select public.restore_tournament(:'t2', :'t2v') \gset
select pg_temp.check(pg_temp.linked_sum(:'cid') = 40000 and (select count(*) = 1 from public.entries where tournament_id = :'t2' and deleted_at is null),
                     '되돌리면 종목·지출이 같이 돌아옴');
select pg_temp.check((select deleted_at is not null from public.transactions where id = :'xd_tx'), '되돌리기는 그때 지운 것만 (예전에 가계부에서 지운 지출은 그대로)');
reset role;

-- 다른 커플은 대회를 못 보고 못 건드림
select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', false);
set role authenticated;
select pg_temp.check((select count(*) = 0 from public.tournaments where couple_id = :'cid') and (select count(*) = 0 from public.entries where couple_id = :'cid'),
                     '다른 커플은 우리 대회를 못 봄');
select pg_temp.must_fail(format('select public.delete_tournament(%L, 2)', :'t2'), '다른 커플은 우리 대회를 못 지움', 'CONFLICT');
select pg_temp.must_fail(format($q$select public.save_tournament(jsonb_build_object('id', %L, 'version', 2, 'name', '탈취', 'start_date', '2026-12-05', 'entries', jsonb_build_array(jsonb_build_object('who','both','event','XD'))))$q$, :'t2'),
                         '다른 커플은 우리 대회를 못 고침', 'CONFLICT');
reset role;


select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', false);
set role authenticated;
select public.save_tournament('{"name":"조별 대회","start_date":"2026-12-19","entries":[{"who":"both","event":"XD","format":"groups","group_no":3,"group_rank":1,"result":"fourth"}]}'::jsonb)->>'id' as t3 \gset
select pg_temp.check((select format = 'groups' and group_no = 3 and group_rank = 1 and result = 'fourth' from public.entries where tournament_id = :'t3'), '예선 3조 · 조 1위 · 4등 저장');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-19","entries":[{"who":"both","event":"XD","format":"cup"}]}')$q$, '없는 경기 방식 거절', 'format_check');
select pg_temp.must_fail($q$select public.save_tournament('{"name":"x","start_date":"2026-12-19","entries":[{"who":"both","event":"XD","group_no":100}]}')$q$, '예선 조 번호 범위 밖 거절', 'group_no_check');
reset role;
\echo 'ALL OWD SQL TESTS PASSED'
