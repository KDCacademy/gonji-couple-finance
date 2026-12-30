-- AFTER schema.sql and AFTER creating BOTH accounts in Supabase Authentication.
-- Replace the two placeholder email addresses locally in the SQL editor.
-- Never commit actual email addresses, passwords, access tokens, or secrets.
begin;
do $$
declare
  person_a uuid;
  person_b uuid;
  home_id uuid;
begin
  select id into person_a from auth.users where email = 'FIRST_EMAIL_HERE';
  select id into person_b from auth.users where email = 'SECOND_EMAIL_HERE';
  if person_a is null or person_b is null or person_a=person_b then
    raise exception 'Create two distinct confirmed Auth users and update the email placeholders first';
  end if;
  if exists(select 1 from public.household_members where user_id in (person_a,person_b)) then
    raise exception 'At least one user already belongs to a household; inspect existing data before proceeding';
  end if;
  insert into public.households(name) values ('공동 가계부') returning id into home_id;
  insert into public.household_members(household_id,user_id) values(home_id,person_a),(home_id,person_b);
end $$;
commit;
