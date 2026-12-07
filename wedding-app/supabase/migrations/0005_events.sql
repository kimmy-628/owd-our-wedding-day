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
