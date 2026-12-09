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
