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
