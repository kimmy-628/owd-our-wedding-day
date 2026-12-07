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
