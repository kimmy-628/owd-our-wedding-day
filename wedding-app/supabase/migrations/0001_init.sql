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
