-- OWD 2차 · 우리 게시판 + 배드민턴 대회 기록 (+ 참가비 → 가계부 자동 기록)
-- 작성: 백엔드개발자 / 근거: docs/04-2차-기획서.md, 05-2차-설계서.md
-- 0001 다음에 SQL Editor 에 붙여 넣고 Run.
--
-- 원칙은 1차와 같음: 공간 멤버만 · 지우기는 표시만 · version 으로 동시 수정 막기
-- 대회 기록은 save_tournament() 하나로만 저장 → 대회·출전 종목·가계부 지출이 한 번에 저장되거나, 하나도 안 됨

-- ───────────── 가계부 '배드민턴' 분류 ─────────────
insert into public.categories (couple_id, kind, name, color, sort)
  select id, 'expense', '배드민턴', '#4C8FD6', 10 from public.couples
  on conflict (couple_id, kind, name) do nothing;

create function public.add_badminton_category() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.categories (couple_id, kind, name, color, sort)
    values (new.id, 'expense', '배드민턴', '#4C8FD6', 10) on conflict do nothing;
  return new;
end $$;
create trigger couples_badminton after insert on public.couples for each row execute function public.add_badminton_category();

-- ───────────── 게시판 ─────────────
create table public.posts (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  author      uuid not null,
  topic       text not null default 'free' check (topic in ('free', 'opinion', 'decide', 'info')),
  title       text not null default '' check (char_length(title) <= 40),
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  notice      boolean not null default false,                 -- 공지: 목록 맨 위
  decided_at  timestamptz,                                    -- '정해야 할 것' 을 정한 때
  decision    text not null default '' check (char_length(decision) <= 80),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz
);
create index posts_couple on public.posts (couple_id, created_at);

create table public.comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts(id) on delete cascade,
  couple_id   uuid not null references public.couples(id) on delete cascade,
  author      uuid not null,
  body        text not null check (char_length(btrim(body)) between 1 and 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz
);
create index comments_post on public.comments (post_id, created_at);

-- 글마다 "내가 마지막으로 본 때" → 짝꿍의 새 글·댓글에 빨간 점
create table public.post_seen (
  couple_id uuid not null references public.couples(id) on delete cascade,
  user_id   uuid not null,
  post_id   uuid not null references public.posts(id) on delete cascade,
  seen_at   timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- 쓴 사람은 서버가 채우고, 쓴 사람·공간은 바꿀 수 없음. 댓글은 같은 공간의 지워지지 않은 글에만
create function public.guard_board() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.author     := coalesce(auth.uid(), new.author);
    new.version    := 1;
    new.created_at := now();
    new.updated_at := now();
    if tg_table_name = 'comments' then   -- (글 표에는 post_id 칸이 없으니 꼭 안쪽에서 검사)
      if not exists (select 1 from public.posts p where p.id = new.post_id and p.couple_id = new.couple_id and p.deleted_at is null) then
        raise exception '이 글에는 댓글을 달 수 없어요 (지워졌거나 다른 공간의 글)';
      end if;
    end if;
  else
    if new.author is distinct from old.author or new.couple_id is distinct from old.couple_id then
      raise exception '쓴 사람이나 공간은 바꿀 수 없어요';
    end if;
    if tg_table_name = 'comments' then
      if new.post_id is distinct from old.post_id then raise exception '댓글을 다른 글로 옮길 수 없어요'; end if;
    end if;
  end if;
  return new;
end $$;

create trigger posts_guard     before insert or update on public.posts    for each row execute function public.guard_board();
create trigger comments_guard  before insert or update on public.comments for each row execute function public.guard_board();
create trigger posts_version    before update on public.posts    for each row execute function public.bump_version();
create trigger comments_version before update on public.comments for each row execute function public.bump_version();

-- 공지 · 정했어요: 쓴 사람이 아니어도 둘 다 바꿀 수 있는 칸은 이 함수로만
create function public.set_post_flags(p_id uuid, p_version int, p_notice boolean default null,
                                      p_decided boolean default null, p_decision text default null) returns json
language plpgsql security definer set search_path = public as $$
declare r public.posts%rowtype;
begin
  update public.posts set
    notice     = coalesce(p_notice, notice),
    decided_at = case when p_decided is null then decided_at when p_decided then coalesce(decided_at, now()) else null end,
    decision   = case when p_decided is false then '' else btrim(coalesce(p_decision, decision)) end
  where id = p_id and version = p_version and deleted_at is null and public.is_member(couple_id)
  returning * into r;
  if not found then raise exception 'CONFLICT 짝꿍이 먼저 고쳤어요'; end if;
  return row_to_json(r);
end $$;

create function public.mark_post_seen(p_post uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select couple_id into cid from public.posts where id = p_post;
  if cid is null or not public.is_member(cid) then raise exception '볼 수 없는 글이에요'; end if;
  insert into public.post_seen (couple_id, user_id, post_id, seen_at) values (cid, auth.uid(), p_post, now())
    on conflict (user_id, post_id) do update set seen_at = now();
end $$;

-- ───────────── 배드민턴 ─────────────
create table public.tournaments (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 40),
  start_date  date not null,
  end_date    date check (end_date is null or end_date >= start_date),
  place       text not null default '' check (char_length(place) <= 40),
  host        text not null default '' check (char_length(host) <= 40),
  link        text not null default '' check (link = '' or (link ~ '^https?://' and char_length(link) <= 300)),
  memo        text not null default '' check (char_length(memo) <= 200),
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz
);
create index tournaments_couple on public.tournaments (couple_id, start_date);

-- 출전 종목. 경기(matches)는 [{round, club, names, us:[25], them:[21]}, ...] — 상대 클럽과 점수는 꼭
create table public.entries (
  id             uuid primary key default gen_random_uuid(),
  tournament_id  uuid not null references public.tournaments(id) on delete cascade,
  couple_id      uuid not null references public.couples(id) on delete cascade,
  who            text not null,                                         -- 멤버 user_id 또는 'both'
  event          text not null check (event in ('MD', 'WD', 'XD')),     -- 남복 · 여복 · 혼복
  age_group      text not null default '' check (char_length(age_group) <= 20),          -- 20대 · 10·20·30대(통합)
  grade          text not null default '' check (char_length(grade) <= 10),
  partner_name   text not null default '' check (char_length(partner_name) <= 12),
  fee            bigint not null default 0 check (fee >= 0 and fee < 10000000),
  result         text not null default 'pending' check (result in
                   ('pending', 'win', 'runner_up', 'third', 'fourth', 'group_out',   -- 1등 · 2등 · 3등 · 4등 · 예탈
                    'top8', 'top16', 'main_draw', 'withdrawn')),                       -- (예전 기록용)
  prize          text not null default '' check (char_length(prize) <= 40),     -- 기타: 상품
  memo           text not null default '' check (char_length(memo) <= 60),
  format         text not null default 'groups' check (format in ('groups', 'league')),   -- 예선 조별 → 본선 · 풀리그
  group_no       smallint check (group_no between 1 and 99),                             -- 예선 몇 조
  group_rank     smallint check (group_rank between 1 and 10),                           -- 조 안에서 몇 위
  matches        jsonb not null default '[]' check (jsonb_typeof(matches) = 'array' and jsonb_array_length(matches) <= 20),
  link_ledger    boolean not null default true,
  transaction_id uuid references public.transactions(id),
  sort           int not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);
create index entries_tournament on public.entries (tournament_id);
create trigger tournaments_version before update on public.tournaments for each row execute function public.bump_version();

-- 경기 기록 검사: 상대 클럽 1~20자, 세트 1~3개, 점수 0~99 정수, 비긴 세트·비긴 경기 없음
create function public.check_matches(m jsonb) returns void language plpgsql as $$
declare x jsonb; us jsonb; them jsonb; won int; lost int;
begin
  if m is null then return; end if;
  if jsonb_typeof(m) <> 'array' or jsonb_array_length(m) > 20 then raise exception '경기 기록이 올바르지 않아요'; end if;
  for x in select * from jsonb_array_elements(m) loop
    if char_length(btrim(coalesce(x->>'club', ''))) not between 1 and 20 then raise exception '경기마다 상대 클럽명을 적어 주세요 (20자까지)'; end if;
    if char_length(coalesce(x->>'names', '')) > 30 or char_length(coalesce(x->>'round', '')) > 10 then raise exception '경기 정보가 너무 길어요'; end if;
    us := x->'us'; them := x->'them';
    if jsonb_typeof(us) <> 'array' or jsonb_typeof(them) <> 'array'
       or jsonb_array_length(us) not between 1 and 3 or jsonb_array_length(us) <> jsonb_array_length(them) then
      raise exception '경기마다 점수를 적어 주세요 (예: 25:21)';
    end if;
    won := 0; lost := 0;
    for i in 0 .. jsonb_array_length(us) - 1 loop
      if jsonb_typeof(us->i) <> 'number' or jsonb_typeof(them->i) <> 'number'
         or (us->>i)::numeric <> floor((us->>i)::numeric) or (them->>i)::numeric <> floor((them->>i)::numeric)
         or (us->>i)::int not between 0 and 99 or (them->>i)::int not between 0 and 99 then
        raise exception '점수는 0~99 사이 숫자로 적어 주세요';
      end if;
      if (us->>i)::int = (them->>i)::int then raise exception '비긴 세트가 있어요. 점수를 확인해 주세요'; end if;
      if (us->>i)::int > (them->>i)::int then won := won + 1; else lost := lost + 1; end if;
    end loop;
    if won = lost then raise exception '이긴 세트와 진 세트 수가 같아요. 점수를 확인해 주세요'; end if;
  end loop;
end $$;

create function public.badminton_category(cid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare k uuid;
begin
  select id into k from public.categories where couple_id = cid and kind = 'expense' and name = '배드민턴';
  if k is null then
    insert into public.categories (couple_id, kind, name, color, sort) values (cid, 'expense', '배드민턴', '#4C8FD6', 10) returning id into k;
  end if;
  return k;
end $$;

/* 대회 저장 (새로 만들기 · 고치기 모두)
   p = { id?, version?, name, start_date, end_date?, place?, host?, link?, memo?,
         entries: [ { id?, who, event, age_group?, grade?, partner_name?, fee?, result?, prize?, memo?, link_ledger?, matches? } ] }
   - 폼에 없는 기존 종목은 지움(표시만) + 연결된 가계부 지출도 지움
   - 참가비 > 0 이고 연동 켬: 연결된 지출이 있으면 고치고, 없으면 새로 기록 (사용자가 가계부에서 직접 지운 지출은 되살리지 않음)
   - 연동 끔 또는 참가비 0: 연결된 지출을 지우고 연결을 끊음 */
create function public.save_tournament(p jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  t public.tournaments%rowtype;
  e jsonb;
  cur public.entries%rowtype;
  eid uuid;
  keep uuid[] := '{}';
  cat uuid;
  txid uuid;
  v_fee bigint;
  v_link boolean;
  v_payer text;
  v_note text;
  ts timestamptz := clock_timestamp();
  n int := 0;
begin
  select couple_id into cid from public.couple_members where user_id = uid;
  if cid is null then raise exception '먼저 우리 공간을 만들어 주세요'; end if;
  if jsonb_typeof(p->'entries') is distinct from 'array' or jsonb_array_length(p->'entries') = 0 then
    raise exception '출전 종목을 하나 이상 적어 주세요';
  end if;
  if jsonb_array_length(p->'entries') > 10 then raise exception '출전 종목은 10개까지예요'; end if;

  if nullif(p->>'id', '') is not null then
    update public.tournaments set
      name = btrim(p->>'name'), start_date = (p->>'start_date')::date, end_date = nullif(p->>'end_date', '')::date,
      place = coalesce(btrim(p->>'place'), ''), host = coalesce(btrim(p->>'host'), ''),
      link = coalesce(btrim(p->>'link'), ''), memo = coalesce(btrim(p->>'memo'), '')
    where id = (p->>'id')::uuid and couple_id = cid and version = (p->>'version')::int and deleted_at is null
    returning * into t;
    if not found then raise exception 'CONFLICT 짝꿍이 먼저 고쳤어요'; end if;
  else
    insert into public.tournaments (couple_id, name, start_date, end_date, place, host, link, memo, created_by)
    values (cid, btrim(coalesce(p->>'name', '')), (p->>'start_date')::date, nullif(p->>'end_date', '')::date,
            coalesce(btrim(p->>'place'), ''), coalesce(btrim(p->>'host'), ''), coalesce(btrim(p->>'link'), ''),
            coalesce(btrim(p->>'memo'), ''), uid)
    returning * into t;
  end if;

  cat := public.badminton_category(cid);

  for e in select * from jsonb_array_elements(p->'entries') loop
    n := n + 1;
    if e->>'who' <> 'both' and not exists (select 1 from public.couple_members where couple_id = cid and user_id::text = e->>'who') then
      raise exception '출전한 사람이 이 공간의 멤버가 아니에요';
    end if;
    perform public.check_matches(coalesce(e->'matches', '[]'::jsonb));
    v_fee  := coalesce(nullif(e->>'fee', '')::bigint, 0);
    v_link := coalesce((e->>'link_ledger')::boolean, true);

    if nullif(e->>'id', '') is not null then
      select * into cur from public.entries where id = (e->>'id')::uuid and tournament_id = t.id and deleted_at is null for update;
      if not found then raise exception 'CONFLICT 짝꿍이 먼저 고쳤어요'; end if;
      update public.entries set
        who = e->>'who', event = e->>'event', age_group = coalesce(btrim(e->>'age_group'), ''), grade = coalesce(btrim(e->>'grade'), ''),
        partner_name = coalesce(btrim(e->>'partner_name'), ''), fee = v_fee, result = coalesce(e->>'result', 'pending'),
        prize = coalesce(btrim(e->>'prize'), ''), memo = coalesce(btrim(e->>'memo'), ''), matches = coalesce(e->'matches', '[]'::jsonb),
        link_ledger = v_link, sort = n, updated_at = now(),
        format = coalesce(e->>'format', 'groups'), group_no = nullif(e->>'group_no', '')::smallint, group_rank = nullif(e->>'group_rank', '')::smallint
      where id = cur.id;
      eid := cur.id;
      txid := cur.transaction_id;
    else
      insert into public.entries (tournament_id, couple_id, who, event, age_group, grade, partner_name, fee, result, prize, memo, matches, link_ledger, sort, format, group_no, group_rank)
      values (t.id, cid, e->>'who', e->>'event', coalesce(btrim(e->>'age_group'), ''), coalesce(btrim(e->>'grade'), ''),
              coalesce(btrim(e->>'partner_name'), ''), v_fee, coalesce(e->>'result', 'pending'), coalesce(btrim(e->>'prize'), ''),
              coalesce(btrim(e->>'memo'), ''), coalesce(e->'matches', '[]'::jsonb), v_link, n,
              coalesce(e->>'format', 'groups'), nullif(e->>'group_no', '')::smallint, nullif(e->>'group_rank', '')::smallint)
      returning id into eid;
      txid := null;
    end if;
    keep := keep || eid;

    v_payer := case when e->>'who' = 'both' then 'together' else e->>'who' end;
    v_note  := left(t.name || ' · ' || case e->>'event' when 'MD' then '남복' when 'WD' then '여복' else '혼복' end || ' 참가비', 60);

    if v_link and v_fee > 0 then
      if txid is null then
        insert into public.transactions (couple_id, kind, amount, category_id, spent_on, paid_by, memo, created_by)
        values (cid, 'expense', v_fee, cat, t.start_date, v_payer, v_note, uid) returning id into txid;
        update public.entries set transaction_id = txid where id = eid;
      else
        update public.transactions set amount = v_fee, spent_on = t.start_date, paid_by = v_payer, memo = v_note, category_id = cat
        where id = txid and deleted_at is null
          and (amount, spent_on, paid_by, memo, category_id) is distinct from (v_fee, t.start_date, v_payer, v_note, cat);
      end if;
    elsif txid is not null then
      update public.transactions set deleted_at = ts where id = txid and deleted_at is null;
      update public.entries set transaction_id = null where id = eid;
    end if;
  end loop;

  -- 폼에서 빠진 종목 → 지움 (연결된 지출도)
  update public.transactions set deleted_at = ts
  where deleted_at is null and id in (
    select transaction_id from public.entries
    where tournament_id = t.id and deleted_at is null and transaction_id is not null and not (id = any(keep)));
  update public.entries set deleted_at = ts where tournament_id = t.id and deleted_at is null and not (id = any(keep));

  return json_build_object('id', t.id, 'version', (select version from public.tournaments where id = t.id));
end $$;

-- 대회 지우기 → 종목·연결된 지출까지 같은 시각으로 표시 / 되돌리기는 그 시각에 지운 것만 되살림
create function public.delete_tournament(p_id uuid, p_version int) returns json
language plpgsql security definer set search_path = public as $$
declare ts timestamptz := clock_timestamp(); v int;
begin
  update public.tournaments set deleted_at = ts
  where id = p_id and version = p_version and deleted_at is null and public.is_member(couple_id)
  returning version into v;
  if not found then raise exception 'CONFLICT 짝꿍이 먼저 고쳤어요'; end if;
  update public.entries set deleted_at = ts where tournament_id = p_id and deleted_at is null;
  update public.transactions set deleted_at = ts
  where deleted_at is null and id in (select transaction_id from public.entries where tournament_id = p_id and deleted_at = ts);
  return json_build_object('id', p_id, 'version', v);
end $$;

create function public.restore_tournament(p_id uuid, p_version int) returns json
language plpgsql security definer set search_path = public as $$
declare ts timestamptz; v int;
begin
  select deleted_at into ts from public.tournaments
  where id = p_id and version = p_version and deleted_at is not null and public.is_member(couple_id) for update;
  if ts is null then raise exception 'CONFLICT 짝꿍이 먼저 고쳤어요'; end if;
  update public.tournaments set deleted_at = null where id = p_id returning version into v;
  update public.transactions set deleted_at = null
  where deleted_at = ts and id in (select transaction_id from public.entries where tournament_id = p_id and deleted_at = ts);
  update public.entries set deleted_at = null where tournament_id = p_id and deleted_at = ts;
  return json_build_object('id', p_id, 'version', v);
end $$;

-- ───────────── 권한 ─────────────
alter table public.posts       enable row level security;
alter table public.comments    enable row level security;
alter table public.post_seen   enable row level security;
alter table public.tournaments enable row level security;
alter table public.entries     enable row level security;

create policy posts_read    on public.posts for select using (public.is_member(couple_id));
create policy posts_add     on public.posts for insert with check (public.is_member(couple_id));
create policy posts_edit    on public.posts for update using (public.is_member(couple_id) and author = auth.uid())
                                                   with check (public.is_member(couple_id) and author = auth.uid());
create policy comments_read on public.comments for select using (public.is_member(couple_id));
create policy comments_add  on public.comments for insert with check (public.is_member(couple_id));
create policy comments_edit on public.comments for update using (public.is_member(couple_id) and author = auth.uid())
                                                         with check (public.is_member(couple_id) and author = auth.uid());
create policy seen_read     on public.post_seen   for select using (public.is_member(couple_id));
create policy trn_read      on public.tournaments for select using (public.is_member(couple_id));
create policy ent_read      on public.entries     for select using (public.is_member(couple_id));

revoke all on public.posts, public.comments, public.post_seen, public.tournaments, public.entries from anon;
grant select, insert, update on public.posts, public.comments to authenticated;
grant select on public.post_seen, public.tournaments, public.entries to authenticated;   -- 대회 쓰기는 함수로만

revoke execute on function public.set_post_flags(uuid, int, boolean, boolean, text), public.mark_post_seen(uuid),
  public.save_tournament(jsonb), public.delete_tournament(uuid, int), public.restore_tournament(uuid, int) from anon, public;
grant execute on function public.set_post_flags(uuid, int, boolean, boolean, text), public.mark_post_seen(uuid),
  public.save_tournament(jsonb), public.delete_tournament(uuid, int), public.restore_tournament(uuid, int) to authenticated;
revoke execute on function public.badminton_category(uuid) from anon, public;
