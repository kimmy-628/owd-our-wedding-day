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
