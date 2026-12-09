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
