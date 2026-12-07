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
