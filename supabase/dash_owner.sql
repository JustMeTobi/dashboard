-- Only the owner can use the dashboard's table. Other QuestFit accounts share the database, but get nothing here.
-- QuestFit's own tables, sign-up and login are not touched.
-- The owner's row is added by hand, because no personal data may be in this repo:
--   insert into public.dash_owner (user_id) values ('<your user id>');
-- Run that together with this file. Without the row, nobody can sync.
begin;

create table public.dash_owner (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.dash_owner enable row level security;
create policy "dash: am I the owner" on public.dash_owner for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.dash_owner from anon, authenticated;
grant select on public.dash_owner to authenticated;   -- each person can only see whether they are in it, nobody can change it

-- The same three rules as before, now also asking whether you are the owner.
alter policy "dash: read own" on public.dash_items
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
alter policy "dash: add own" on public.dash_items
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
alter policy "dash: change own" on public.dash_items
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));

commit;
