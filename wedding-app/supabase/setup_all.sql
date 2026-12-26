-- OWD 처음 설치용: 이 파일 하나만 Supabase SQL Editor 에 붙여 넣고 Run 하면 끝이에요.
-- (supabase/migrations/ 의 0001, 0002, 0003, 0004, 0005, 0006, 0007, 0008, 0009, 0010 을 순서대로 이어 붙인 것)
-- 이미 설치한 프로젝트에는 다시 실행하지 마세요. 새로 생긴 migrations 파일만 실행하면 돼요.


-- ===== 0001_init.sql =====
-- 결혼 준비 앱 · 1차 데이터베이스
-- 작성: 백엔드개발자 / 근거: docs/02-설계서.md
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 Run 하면 됩니다.
--
-- 원칙
--   · 모든 표는 "그 공간(couple_id)의 멤버"만 읽고 쓴다 (RLS)
--   · 금액은 원 단위 정수(bigint), 날짜는 date(시간 없음)
--   · 수정할 때마다 version 이 1씩 오른다 → 앱은 "내가 본 version" 일 때만 저장 (동시 수정 방지)
--   · 기록은 지우지 않고 deleted_at 표시만 (되살리기 가능)
--   · 공간 만들기·초대·참여는 아래 함수(RPC)로만 → 공간당 2명, 초대 코드 24시간·1회용

-- ───────────── 표 ─────────────

create table public.couples (
  id                uuid primary key default gen_random_uuid(),
  wedding_date      date,
  wedding_target    text check (char_length(wedding_target) <= 40),
  anniversary       date,
  show_contribution boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           int not null default 1
);

create table public.couple_members (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  nickname   text not null check (char_length(btrim(nickname)) between 1 and 12),
  joined_at  timestamptz not null default now(),
  primary key (couple_id, user_id),
  unique (user_id)                                  -- 한 사람은 공간 하나
);

create table public.invites (
  code       text primary key check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  created_by uuid not null,
  expires_at timestamptz not null,
  used_by    uuid,
  used_at    timestamptz
);

create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  kind       text not null check (kind in ('expense', 'income')),
  name       text not null check (char_length(btrim(name)) between 1 and 12),
  color      text not null default '#9C8CE0' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort       int  not null default 0,
  unique (couple_id, kind, name)
);

create table public.transactions (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  kind        text not null check (kind in ('expense', 'income')),
  amount      bigint not null check (amount > 0 and amount < 10000000000),   -- 1원 ~ 99억 9999만 9999원
  category_id uuid not null references public.categories(id),
  spent_on    date not null,
  paid_by     text not null,                                                   -- 멤버 user_id 또는 'together'
  memo        text not null default '' check (char_length(memo) <= 60),
  created_by  uuid not null,
  updated_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz
);
create index transactions_couple_day on public.transactions (couple_id, spent_on);

create table public.savings_goal (
  couple_id     uuid primary key references public.couples(id) on delete cascade,
  target_amount bigint not null check (target_amount > 0 and target_amount < 100000000000),
  target_date   date,
  start_amount  bigint not null default 0 check (start_amount >= 0 and start_amount < 100000000000),
  updated_at    timestamptz not null default now(),
  version       int not null default 1
);

create table public.savings_entries (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  amount     bigint not null check (amount > 0 and amount < 10000000000),
  saved_on   date not null,
  saved_by   uuid not null,
  memo       text not null default '' check (char_length(memo) <= 60),
  created_by uuid not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    int not null default 1,
  deleted_at timestamptz
);
create index savings_couple_day on public.savings_entries (couple_id, saved_on);

-- ───────────── 도우미 함수 ─────────────

-- 지금 로그인한 사람이 그 공간의 멤버인가 (RLS 에서 사용, 자기 자신 RLS 를 피하려고 security definer)
create function public.is_member(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.couple_members where couple_id = cid and user_id = auth.uid());
$$;

-- 수정할 때마다 version +1, updated_at 갱신 (앱이 보낸 version 값은 무시)
create function public.bump_version() returns trigger language plpgsql as $$
begin
  new.version    := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

-- 가계부·저축 기록 검사: 공간 이동 금지, 분류·결제자·저축자는 같은 공간 것만, 작성자는 서버가 채움
create function public.guard_record() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.version    := 1;
    new.created_at := now();
    new.updated_at := now();
  else
    if new.couple_id is distinct from old.couple_id then
      raise exception '기록을 다른 공간으로 옮길 수 없어요';
    end if;
    new.created_by := old.created_by;
    new.updated_by := auth.uid();
  end if;

  if tg_table_name = 'transactions' then
    if not exists (select 1 from public.categories c
                   where c.id = new.category_id and c.couple_id = new.couple_id and c.kind = new.kind) then
      raise exception '분류가 이 공간의 것이 아니거나 지출/수입 종류가 맞지 않아요';
    end if;
    if new.paid_by <> 'together' and not exists (
         select 1 from public.couple_members m
         where m.couple_id = new.couple_id and m.user_id::text = new.paid_by) then
      raise exception '누가 냈는지가 이 공간의 멤버가 아니에요';
    end if;
  else -- savings_entries
    if not exists (select 1 from public.couple_members m
                   where m.couple_id = new.couple_id and m.user_id = new.saved_by) then
      raise exception '저축한 사람이 이 공간의 멤버가 아니에요';
    end if;
  end if;
  return new;
end $$;

-- 공간당 최대 2명 (함수 밖에서 들어오는 경우까지 막는 안전장치)
create function public.limit_two_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.couples where id = new.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = new.couple_id) >= 2 then
    raise exception '이미 두 사람이 다 들어와 있어요';
  end if;
  return new;
end $$;

create trigger couples_version     before update on public.couples         for each row execute function public.bump_version();
create trigger goal_version        before update on public.savings_goal    for each row execute function public.bump_version();
create trigger tx_version          before update on public.transactions    for each row execute function public.bump_version();
create trigger saving_version      before update on public.savings_entries for each row execute function public.bump_version();
create trigger tx_guard            before insert or update on public.transactions    for each row execute function public.guard_record();
create trigger saving_guard        before insert or update on public.savings_entries for each row execute function public.guard_record();
create trigger members_limit       before insert on public.couple_members for each row execute function public.limit_two_members();

-- ───────────── 공간 만들기 · 초대 · 참여 (RPC) ─────────────

-- 헷갈리는 글자(0, O, 1, I)를 뺀 32글자에서 6자리. 32 = 2^5 라 치우침 없음
create function public.new_code() returns text language plpgsql as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := uuid_send(gen_random_uuid());
  result text := '';
begin
  for i in 0..5 loop
    result := result || substr(alphabet, 1 + (get_byte(b, i) % 32), 1);
  end loop;
  return result;
end $$;

create function public.issue_invite(cid uuid, uid uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  c text;
  exp timestamptz := now() + interval '24 hours';
begin
  delete from public.invites where couple_id = cid and used_by is null;   -- 예전 코드는 무효
  for attempt in 1..8 loop
    c := public.new_code();
    begin
      insert into public.invites (code, couple_id, created_by, expires_at) values (c, cid, uid, exp);
      return json_build_object('code', c, 'expires_at', exp);
    exception when unique_violation then
      -- 겹치면 다시 뽑기
    end;
  end loop;
  raise exception '초대 코드를 만들지 못했어요. 잠시 후 다시 시도해 주세요';
end $$;
revoke execute on function public.issue_invite(uuid, uuid) from public;

create function public.create_couple(p_nickname text) returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  nick text := btrim(coalesce(p_nickname, ''));
begin
  if uid is null then raise exception '로그인이 필요해요'; end if;
  if char_length(nick) not between 1 and 12 then raise exception '이름은 1~12글자로 적어 주세요'; end if;
  if exists (select 1 from public.couple_members where user_id = uid) then
    raise exception '이미 우리 공간이 있어요';
  end if;

  insert into public.couples default values returning id into cid;
  insert into public.couple_members (couple_id, user_id, nickname) values (cid, uid, nick);
  insert into public.categories (couple_id, kind, name, color, sort) values
    (cid, 'expense', '식비',        '#E2657A', 1),
    (cid, 'expense', '카페·간식',   '#C98A5B', 2),
    (cid, 'expense', '데이트·문화', '#F2B45A', 3),
    (cid, 'expense', '여행',        '#9C8CE0', 4),
    (cid, 'expense', '교통',        '#7FA7C9', 5),
    (cid, 'expense', '선물',        '#B57BC9', 6),
    (cid, 'expense', '생활',        '#8FA37A', 7),
    (cid, 'expense', '결혼 준비',   '#4FAE92', 8),
    (cid, 'expense', '기타',        '#A39A9E', 9),
    (cid, 'income',  '월급',        '#4FAE92', 1),
    (cid, 'income',  '기타 수입',   '#7FA7C9', 2);

  return (jsonb_build_object('couple_id', cid) || public.issue_invite(cid, uid)::jsonb)::json;
end $$;

create function public.new_invite() returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid;
begin
  select couple_id into cid from public.couple_members where user_id = uid;
  if cid is null then raise exception '먼저 우리 공간을 만들어 주세요'; end if;
  perform 1 from public.couples where id = cid for update;
  if (select count(*) from public.couple_members where couple_id = cid) >= 2 then
    raise exception '이미 두 사람이 다 들어와 있어요';
  end if;
  return public.issue_invite(cid, uid);
end $$;

create function public.join_couple(p_code text, p_nickname text) returns json
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  c    text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  nick text := btrim(coalesce(p_nickname, ''));
  inv  public.invites%rowtype;
begin
  if uid is null then raise exception '로그인이 필요해요'; end if;
  if char_length(nick) not between 1 and 12 then raise exception '이름은 1~12글자로 적어 주세요'; end if;
  if exists (select 1 from public.couple_members where user_id = uid) then
    raise exception '이미 우리 공간이 있어요';
  end if;

  select * into inv from public.invites where code = c for update;
  if not found or inv.used_by is not null or inv.expires_at < now() then
    raise exception '초대 코드가 맞지 않거나 만료됐어요';
  end if;

  perform 1 from public.couples where id = inv.couple_id for update;
  if (select count(*) from public.couple_members where couple_id = inv.couple_id) >= 2 then
    raise exception '이미 두 사람이 다 들어와 있어요';
  end if;

  insert into public.couple_members (couple_id, user_id, nickname) values (inv.couple_id, uid, nick);
  update public.invites set used_by = uid, used_at = now() where code = c;
  return json_build_object('couple_id', inv.couple_id);
end $$;

-- ───────────── 권한 (RLS) ─────────────

alter table public.couples         enable row level security;
alter table public.couple_members  enable row level security;
alter table public.invites         enable row level security;
alter table public.categories      enable row level security;
alter table public.transactions    enable row level security;
alter table public.savings_goal    enable row level security;
alter table public.savings_entries enable row level security;

create policy couples_read   on public.couples for select using (public.is_member(id));
create policy couples_write  on public.couples for update using (public.is_member(id)) with check (public.is_member(id));

create policy members_read   on public.couple_members for select using (public.is_member(couple_id));
create policy members_rename on public.couple_members for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy invites_read   on public.invites for select using (public.is_member(couple_id));

create policy cat_read   on public.categories for select using (public.is_member(couple_id));
create policy cat_add    on public.categories for insert with check (public.is_member(couple_id));
create policy cat_edit   on public.categories for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));

create policy tx_read    on public.transactions for select using (public.is_member(couple_id));
create policy tx_add     on public.transactions for insert with check (public.is_member(couple_id));
create policy tx_edit    on public.transactions for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));

create policy goal_read  on public.savings_goal for select using (public.is_member(couple_id));
create policy goal_add   on public.savings_goal for insert with check (public.is_member(couple_id));
create policy goal_edit  on public.savings_goal for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));

create policy sv_read    on public.savings_entries for select using (public.is_member(couple_id));
create policy sv_add     on public.savings_entries for insert with check (public.is_member(couple_id));
create policy sv_edit    on public.savings_entries for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));

-- 지우기(DELETE) 정책은 일부러 없음 → 기록은 deleted_at 으로만 지움

-- 로그인 안 한 사람(anon)은 표에 아예 접근 못 하게
revoke all on public.couples, public.couple_members, public.invites, public.categories,
              public.transactions, public.savings_goal, public.savings_entries from anon;
grant select, insert, update on public.couples, public.couple_members, public.invites, public.categories,
              public.transactions, public.savings_goal, public.savings_entries to authenticated;
revoke execute on function public.create_couple(text), public.new_invite(), public.join_couple(text, text) from anon, public;
grant  execute on function public.create_couple(text), public.new_invite(), public.join_couple(text, text) to authenticated;

-- ===== 0002_board_badminton.sql =====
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

-- ===== 0003_savings_products.sql =====
-- OWD · 정기적금 · 예금 (만기 이자 · 남은 날 계산용)
-- 0001, 0002 다음에 SQL Editor 에서 Run.
-- 금액 = 적금이면 월 납입액, 예금이면 맡긴 원금. 이율은 베이시스 포인트(3.5% = 350) 정수.

create table public.savings_products (
  id            uuid primary key default gen_random_uuid(),
  couple_id     uuid not null references public.couples(id) on delete cascade,
  kind          text not null check (kind in ('installment', 'deposit')),     -- 정기적금 · 예금
  name          text not null check (char_length(btrim(name)) between 1 and 20),
  owner         text not null,                                                 -- 멤버 user_id 또는 'both'
  amount        bigint not null check (amount > 0 and amount < 10000000000),
  rate_bp       int not null check (rate_bp > 0 and rate_bp <= 2000),
  start_date    date not null,
  maturity_date date not null check (maturity_date > start_date),
  tax           text not null default 'normal' check (tax in ('normal', 'free')),
  memo          text not null default '' check (char_length(memo) <= 60),
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       int not null default 1,
  deleted_at    timestamptz
);
create index savings_products_couple on public.savings_products (couple_id, maturity_date);

create function public.guard_product() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.version := 1; new.created_at := now(); new.updated_at := now();
  else
    if new.couple_id is distinct from old.couple_id or new.created_by is distinct from old.created_by then
      raise exception '공간이나 만든 사람은 바꿀 수 없어요';
    end if;
  end if;
  if new.owner <> 'both' and not exists (select 1 from public.couple_members where couple_id = new.couple_id and user_id::text = new.owner) then
    raise exception '누구 것인지가 이 공간의 멤버가 아니에요';
  end if;
  return new;
end $$;
create trigger products_guard   before insert or update on public.savings_products for each row execute function public.guard_product();
create trigger products_version before update on public.savings_products for each row execute function public.bump_version();

alter table public.savings_products enable row level security;
create policy products_read on public.savings_products for select using (public.is_member(couple_id));
create policy products_add  on public.savings_products for insert with check (public.is_member(couple_id));
create policy products_edit on public.savings_products for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));
revoke all on public.savings_products from anon;
grant select, insert, update on public.savings_products to authenticated;

-- ===== 0004_retros.sql =====
-- OWD · 대회 회고 (잘한 점 · 부족한 점 · 개선할 점) + 연습 과제 리마인드
-- 0001~0003 다음에 SQL Editor 에서 Run.
-- 개선할 점(try)은 "연습 중 → 좋아졌어요" 상태를 둘 다 바꿀 수 있고, 내용 고치기·지우기는 쓴 사람만.

create table public.retro_items (
  id            uuid primary key default gen_random_uuid(),
  couple_id     uuid not null references public.couples(id) on delete cascade,
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  author        uuid not null,
  kind          text not null check (kind in ('good', 'bad', 'try')),       -- 잘한 점 · 부족한 점 · 개선할 점
  body          text not null check (char_length(btrim(body)) between 1 and 200),
  status        text not null default 'open' check (status in ('open', 'done')),   -- 개선할 점: 연습 중 · 좋아졌어요
  done_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       int not null default 1,
  deleted_at    timestamptz
);
create index retro_items_tournament on public.retro_items (tournament_id);

create function public.guard_retro() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.author := coalesce(auth.uid(), new.author);
    new.version := 1; new.created_at := now(); new.updated_at := now();
    new.status := 'open'; new.done_at := null;
    if not exists (select 1 from public.tournaments t where t.id = new.tournament_id and t.couple_id = new.couple_id and t.deleted_at is null) then
      raise exception '이 대회에는 회고를 남길 수 없어요 (지워졌거나 다른 공간의 대회)';
    end if;
  else
    if new.author is distinct from old.author or new.couple_id is distinct from old.couple_id or new.tournament_id is distinct from old.tournament_id then
      raise exception '쓴 사람이나 대회는 바꿀 수 없어요';
    end if;
    if old.author is distinct from auth.uid()
       and (new.body is distinct from old.body or new.kind is distinct from old.kind or new.deleted_at is distinct from old.deleted_at) then
      raise exception '내가 쓴 회고만 고치거나 지울 수 있어요';
    end if;
    if new.status is distinct from old.status then
      new.done_at := case when new.status = 'done' then now() else null end;
    end if;
  end if;
  return new;
end $$;
create trigger retro_guard   before insert or update on public.retro_items for each row execute function public.guard_retro();
create trigger retro_version before update on public.retro_items for each row execute function public.bump_version();

alter table public.retro_items enable row level security;
create policy retro_read on public.retro_items for select using (public.is_member(couple_id));
create policy retro_add  on public.retro_items for insert with check (public.is_member(couple_id));
create policy retro_edit on public.retro_items for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));
revoke all on public.retro_items from anon;
grant select, insert, update on public.retro_items to authenticated;

-- ===== 0005_events.sql =====
-- OWD · 함께 보는 캘린더 (서로의 일정 공유)
-- 0001~0004 다음에 SQL Editor 에서 Run.
-- 일정은 둘이 같이 쓰는 달력이라 둘 다 고치고 지울 수 있어요. 누가 만들었는지는 바뀌지 않아요.

create table public.events (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  created_by  uuid not null,
  who         text not null,                         -- 'both' 또는 멤버 user_id
  title       text not null check (char_length(btrim(title)) between 1 and 40),
  start_date  date not null,
  end_date    date not null,
  at_time     text check (at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  memo        text not null default '' check (char_length(memo) <= 100),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz,
  check (end_date >= start_date and end_date - start_date <= 31)
);
create index events_couple_date on public.events (couple_id, start_date);

create function public.guard_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.version := 1; new.created_at := now(); new.updated_at := now();
  elsif new.created_by is distinct from old.created_by or new.couple_id is distinct from old.couple_id then
    raise exception '만든 사람이나 공간은 바꿀 수 없어요';
  end if;
  if new.who <> 'both' and not exists (
    select 1 from public.couple_members m where m.couple_id = new.couple_id and m.user_id::text = new.who) then
    raise exception '누구 일정인지가 이 공간의 멤버가 아니에요';
  end if;
  return new;
end $$;
create trigger event_guard   before insert or update on public.events for each row execute function public.guard_event();
create trigger event_version before update on public.events for each row execute function public.bump_version();

alter table public.events enable row level security;
create policy events_read on public.events for select using (public.is_member(couple_id));
create policy events_add  on public.events for insert with check (public.is_member(couple_id));
create policy events_edit on public.events for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));
revoke all on public.events from anon;
grant select, insert, update on public.events to authenticated;

-- ===== 0006_hide_advance.sql =====
-- OWD · 가계부 분류 숨기기 + 대회마다 다른 본선 진출 방식
-- 0001~0005 다음에 SQL Editor 에서 Run.

-- 1) 자주 안 쓰는 분류는 숨기기 (지우는 게 아니라 목록에서만 안 보임. 기록은 그대로)
alter table public.categories add column hidden boolean not null default false;

-- 2) 본선 진출 방식: 조 1위만 · 조 1·2위 · 와일드카드(2위 중 승점 1등) · 부전승(결승 직행)
alter table public.entries add column advance text check (advance in ('top1', 'top2', 'wildcard', 'bye'));

-- save_tournament 가 진출 방식도 저장하도록 다시 만듦 (나머지는 0002 와 같음)
create or replace function public.save_tournament(p jsonb) returns json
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
        format = coalesce(e->>'format', 'groups'), group_no = nullif(e->>'group_no', '')::smallint, group_rank = nullif(e->>'group_rank', '')::smallint,
        advance = nullif(e->>'advance', '')
      where id = cur.id;
      eid := cur.id;
      txid := cur.transaction_id;
    else
      insert into public.entries (tournament_id, couple_id, who, event, age_group, grade, partner_name, fee, result, prize, memo, matches, link_ledger, sort, format, group_no, group_rank, advance)
      values (t.id, cid, e->>'who', e->>'event', coalesce(btrim(e->>'age_group'), ''), coalesce(btrim(e->>'grade'), ''),
              coalesce(btrim(e->>'partner_name'), ''), v_fee, coalesce(e->>'result', 'pending'), coalesce(btrim(e->>'prize'), ''),
              coalesce(btrim(e->>'memo'), ''), coalesce(e->'matches', '[]'::jsonb), v_link, n,
              coalesce(e->>'format', 'groups'), nullif(e->>'group_no', '')::smallint, nullif(e->>'group_rank', '')::smallint, nullif(e->>'advance', ''))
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

-- ===== 0007_investments.sql =====
-- OWD · 투자 (주식 · 코인 · 펀드 등) — 넣은 돈과 지금 평가금액, 수익률
-- 0001~0006 다음에 SQL Editor 에서 Run. 금액은 원 단위 정수.

create table public.investments (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  kind        text not null check (kind in ('stock', 'coin', 'fund', 'etc')),
  name        text not null check (char_length(btrim(name)) between 1 and 20),
  owner       text not null,                                                   -- 멤버 user_id 또는 'both'
  invested    bigint not null check (invested > 0 and invested < 10000000000),  -- 넣은 돈 (원금)
  value       bigint not null check (value >= 0 and value < 100000000000),      -- 지금 평가금액
  valued_on   date not null,                                                    -- 평가금액을 확인한 날
  memo        text not null default '' check (char_length(memo) <= 60),
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz
);
create index investments_couple on public.investments (couple_id);

create function public.guard_investment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.version := 1; new.created_at := now(); new.updated_at := now();
  elsif new.couple_id is distinct from old.couple_id or new.created_by is distinct from old.created_by then
    raise exception '공간이나 만든 사람은 바꿀 수 없어요';
  end if;
  if new.owner <> 'both' and not exists (select 1 from public.couple_members where couple_id = new.couple_id and user_id::text = new.owner) then
    raise exception '누구 것인지가 이 공간의 멤버가 아니에요';
  end if;
  return new;
end $$;
create trigger investments_guard   before insert or update on public.investments for each row execute function public.guard_investment();
create trigger investments_version before update on public.investments for each row execute function public.bump_version();

alter table public.investments enable row level security;
create policy inv_read on public.investments for select using (public.is_member(couple_id));
create policy inv_add  on public.investments for insert with check (public.is_member(couple_id));
create policy inv_edit on public.investments for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));
revoke all on public.investments from anon;
grant select, insert, update on public.investments to authenticated;

-- ===== 0008_retro_cheers.sql =====
-- OWD · 연습 과제 "좋아졌어요"를 짝꿍만 3번까지 눌러 주기
-- 0001~0007 다음에 SQL Editor 에서 Run.
-- 개선할 점(try)은 쓴 사람이 아닌 짝꿍만 '좋아졌어요'를 누를 수 있고, 3번이 되면 연습 과제에서 빠져요(status = done).

alter table public.retro_items add column cheers smallint not null default 0 check (cheers between 0 and 3);
-- 이미 "좋아졌어요"였던 과제는 3번 누른 것으로
update public.retro_items set cheers = 3 where status = 'done';

create or replace function public.guard_retro() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.author := coalesce(auth.uid(), new.author);
    new.version := 1; new.created_at := now(); new.updated_at := now();
    new.status := 'open'; new.done_at := null; new.cheers := 0;
    if not exists (select 1 from public.tournaments t where t.id = new.tournament_id and t.couple_id = new.couple_id and t.deleted_at is null) then
      raise exception '이 대회에는 회고를 남길 수 없어요 (지워졌거나 다른 공간의 대회)';
    end if;
  else
    if new.author is distinct from old.author or new.couple_id is distinct from old.couple_id or new.tournament_id is distinct from old.tournament_id then
      raise exception '쓴 사람이나 대회는 바꿀 수 없어요';
    end if;
    if old.author is distinct from auth.uid()
       and (new.body is distinct from old.body or new.kind is distinct from old.kind or new.deleted_at is distinct from old.deleted_at) then
      raise exception '내가 쓴 회고만 고치거나 지울 수 있어요';
    end if;
    if new.cheers is distinct from old.cheers then
      if old.kind <> 'try' then raise exception '좋아졌어요는 개선할 점에만 누를 수 있어요'; end if;
      if auth.uid() is not distinct from old.author then raise exception '내가 쓴 과제는 짝꿍이 눌러 줘야 해요'; end if;
      if abs(new.cheers - old.cheers) <> 1 then raise exception '좋아졌어요는 한 번에 하나씩만 올리거나 내릴 수 있어요'; end if;
      new.status := case when new.cheers >= 3 then 'done' else 'open' end;
    elsif new.status is distinct from old.status then
      raise exception '좋아졌어요를 눌러서만 연습 과제를 끝낼 수 있어요';
    end if;
    if new.status is distinct from old.status then
      new.done_at := case when new.status = 'done' then now() else null end;
    end if;
  end if;
  return new;
end $$;

-- ===== 0009_photos.sql =====
-- OWD · 앨범: 둘이 각자 사진을 올려 함께 보기
-- 0001~0008 다음에 SQL Editor 에서 Run.
-- 사진 파일은 비공개 저장소(Storage) 'photos' 에 "커플id/사진id.jpg" 로, 정보(누가·언제·설명)는 photos 표에 둬요.
-- 우리 공간 멤버만 보고 올릴 수 있고, 설명 고치기·지우기는 올린 사람만.

-- 1) 저장소 (비공개, 한 장 6MB 까지, 사진 형식만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 6000000, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- 파일 경로 첫 폴더가 내 커플 공간인지 (이상한 경로면 false, 오류 없이)
create function public.photo_folder_ok(object_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare cid uuid;
begin
  begin
    cid := split_part(object_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.is_member(cid);
end $$;

create policy owd_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.photo_folder_ok(name));
create policy owd_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.photo_folder_ok(name));
create policy owd_photos_remove on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.photo_folder_ok(name) and owner_id = (select auth.uid())::text);   -- 파일은 올린 사람만 지움

-- 2) 사진 정보
create table public.photos (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  uploaded_by uuid not null,
  path        text not null unique,                      -- 커플id/사진id.jpg (작은 그림은 커플id/사진id_t.jpg)
  caption     text not null default '' check (char_length(caption) <= 100),
  taken_on    date,
  width       int check (width between 1 and 10000),
  height      int check (height between 1 and 10000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     int not null default 1,
  deleted_at  timestamptz,
  check (split_part(path, '/', 1) = couple_id::text)
);
create index photos_couple on public.photos (couple_id, created_at desc);

create function public.guard_photo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := coalesce(auth.uid(), new.uploaded_by);
    new.version := 1; new.created_at := now(); new.updated_at := now();
  else
    if new.uploaded_by is distinct from old.uploaded_by or new.couple_id is distinct from old.couple_id or new.path is distinct from old.path then
      raise exception '올린 사람·공간·파일은 바꿀 수 없어요';
    end if;
    if old.uploaded_by is distinct from auth.uid()
       and (new.caption is distinct from old.caption or new.taken_on is distinct from old.taken_on or new.deleted_at is distinct from old.deleted_at) then
      raise exception '내가 올린 사진만 고치거나 지울 수 있어요';
    end if;
  end if;
  return new;
end $$;
create trigger photo_guard   before insert or update on public.photos for each row execute function public.guard_photo();
create trigger photo_version before update on public.photos for each row execute function public.bump_version();

alter table public.photos enable row level security;
create policy photos_read on public.photos for select using (public.is_member(couple_id));
create policy photos_add  on public.photos for insert with check (public.is_member(couple_id));
create policy photos_edit on public.photos for update using (public.is_member(couple_id)) with check (public.is_member(couple_id));
revoke all on public.photos from anon;
grant select, insert, update on public.photos to authenticated;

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
