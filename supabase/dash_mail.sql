-- Mail check: a scheduled Claude task writes a short summary of the evening's mail, the dashboard shows it. Only adds new things.
-- Needs dash_owner.sql first. No mail data belongs in this repo.
-- The task adds rows with SQL (as the database owner). From the app the owner can only read, and tick "done".
begin;

create table public.mail_digest (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  digest_date date not null default (now() at time zone 'Europe/Copenhagen')::date,
  category text not null check (category in ('security', 'deadline', 'job', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 300),
  sender text not null default '' check (char_length(sender) <= 200),
  due_date date,
  gmail_url text not null check (gmail_url ~ '^https://mail\.google\.com/' and char_length(gmail_url) <= 500),
  gmail_thread_id text not null unique check (char_length(gmail_thread_id) between 1 and 100),   -- nothing comes in twice
  done boolean not null default false
);
create index mail_digest_open on public.mail_digest (user_id, digest_date desc) where not done;

create table public.mail_digest_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  run_at timestamptz not null default now(),
  status text not null check (status in ('ok', 'error')),
  item_count integer not null default 0 check (item_count >= 0)
);
create index mail_digest_runs_new on public.mail_digest_runs (user_id, run_at desc);

alter table public.mail_digest enable row level security;
alter table public.mail_digest_runs enable row level security;
create policy "mail: owner reads" on public.mail_digest for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
create policy "mail: owner ticks" on public.mail_digest for update to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
create policy "mail: owner reads" on public.mail_digest_runs for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));

revoke all on public.mail_digest, public.mail_digest_runs from anon, authenticated, service_role;
grant select on public.mail_digest, public.mail_digest_runs to authenticated;
grant update (done) on public.mail_digest to authenticated;   -- the only thing the app can change

commit;
