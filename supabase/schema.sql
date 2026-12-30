-- Run once in the Supabase SQL editor as an administrator.
-- Never embed a secret/service_role key in this application.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  state jsonb not null default '{"assetGoal":0,"goal":0,"savings":[],"assets":[],"transactions":[],"budgets":{"생활비":0,"고정비":0,"기타":0},"snapshots":[],"accounts":[],"accountAdjustments":{}}'::jsonb,
  revision bigint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (household_id,user_id)
);
create index household_members_user_idx on public.household_members(user_id);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
revoke all on public.households, public.household_members from public, anon, authenticated;
grant select on public.households, public.household_members to authenticated;
create policy "read own membership" on public.household_members for select to authenticated using (user_id = (select auth.uid()));
create policy "read member household" on public.households for select to authenticated using (
  exists (select 1 from public.household_members m where m.household_id = id and m.user_id = (select auth.uid()))
);

-- CAS update: if another member saved since the page loaded, return NULL.
-- Membership is checked inside the transaction; browser users cannot update rows directly.
create function private.save_household_state(p_household_id uuid, p_expected_revision bigint, p_state jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_revision bigint;
begin
  if auth.uid() is null or not exists (
    select 1 from public.household_members m where m.household_id=p_household_id and m.user_id=auth.uid()
  ) then raise exception 'not authorized' using errcode='42501'; end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 5242880
     or jsonb_typeof(p_state->'savings') is distinct from 'array'
     or jsonb_typeof(p_state->'transactions') is distinct from 'array'
     or jsonb_typeof(p_state->'assets') is distinct from 'array'
     or jsonb_typeof(p_state->'snapshots') is distinct from 'array'
     or jsonb_typeof(p_state->'accounts') is distinct from 'array'
     or jsonb_typeof(p_state->'budgets') is distinct from 'object'
     or jsonb_typeof(p_state->'accountAdjustments') is distinct from 'object'
  then raise exception 'invalid data' using errcode='22023'; end if;
  update public.households set state=p_state, revision=revision+1, updated_at=now(), updated_by=auth.uid()
    where id=p_household_id and revision=p_expected_revision returning revision into v_revision;
  return v_revision;
end $$;
revoke all on function private.save_household_state(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function private.save_household_state(uuid,bigint,jsonb) to authenticated;
create function public.save_household_state(p_household_id uuid, p_expected_revision bigint, p_state jsonb)
returns bigint language sql security invoker set search_path = '' as $$
  select private.save_household_state(p_household_id, p_expected_revision, p_state)
$$;
revoke all on function public.save_household_state(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.save_household_state(uuid,bigint,jsonb) to authenticated;

-- Image files are private. Their first path component must be the member household UUID.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('household-images','household-images',false,10485760,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=10485760,allowed_mime_types=excluded.allowed_mime_types;
create policy "members read images" on storage.objects for select to authenticated using (
  bucket_id='household-images' and exists (select 1 from public.household_members m where m.user_id=(select auth.uid()) and m.household_id::text=(storage.foldername(name))[1])
);
create policy "members add images" on storage.objects for insert to authenticated with check (
  bucket_id='household-images' and exists (select 1 from public.household_members m where m.user_id=(select auth.uid()) and m.household_id::text=(storage.foldername(name))[1])
);
create policy "members remove images" on storage.objects for delete to authenticated using (
  bucket_id='household-images' and exists (select 1 from public.household_members m where m.user_id=(select auth.uid()) and m.household_id::text=(storage.foldername(name))[1])
);
commit;
