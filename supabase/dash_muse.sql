-- What Muse (another AI assistant) may read: a status list and a decision log. Only adds new things.
-- Needs dash_owner.sql first. Only the owner can fill or change these tables, from the dashboard.
-- Muse never talks to the database: it asks the function "dash-muse", which only reads these tables.
begin;

-- The status list. The dashboard decides what goes in; private blocks arrive here already named "Busy".
create table public.ai_status (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null check (char_length(id) between 1 and 60),   -- the first letter says what it is: b block, t task, a application, i interview, f follow-up, s sent, p project
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source text not null default 'tobias' check (source in ('claude', 'muse', 'tobias')),
  category text not null check (category in ('job', 'ugc', 'content', 'project', 'other')),
  title text not null check (char_length(title) between 1 and 400),
  status text not null check (status in ('todo', 'done', 'blocked')),
  date date,
  note text not null default '' check (char_length(note) <= 200),   -- the time of a block
  primary key (user_id, id)
);

create table public.ai_decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  source text not null default 'tobias' check (source in ('claude', 'muse', 'tobias')),
  decision text not null check (char_length(decision) between 1 and 1000),
  reason text not null default '' check (char_length(reason) <= 1000)
);
create index ai_decisions_new on public.ai_decisions (user_id, created_at desc);

-- Muse's key, as a fingerprint only: the key itself is never stored. No fingerprint = Muse is off.
create table public.ai_share (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  key_hash text unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_at timestamptz,
  list_at timestamptz,                         -- when the list was last sent, also when nothing had changed
  calendar_ok boolean not null default false,  -- false = Google Calendar was missing, or only partly there
  read_at timestamptz                          -- when Muse last read
);

alter table public.ai_status enable row level security;
alter table public.ai_decisions enable row level security;
alter table public.ai_share enable row level security;
create policy "muse: owner" on public.ai_status for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
create policy "muse: owner" on public.ai_decisions for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));
create policy "muse: owner" on public.ai_share for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.dash_owner o where o.user_id = (select auth.uid())));

revoke all on public.ai_status, public.ai_decisions, public.ai_share from anon, authenticated, service_role;
grant select, insert, update, delete on public.ai_status to authenticated;
grant select, insert, delete on public.ai_decisions to authenticated;
grant select, insert, update on public.ai_share to authenticated;
grant select on public.ai_status, public.ai_decisions, public.ai_share to service_role;   -- the function: reading only...
grant update (read_at) on public.ai_share to service_role;                                -- ...and noting when it did

-- The dashboard sends its whole list; this keeps what is the same, and logs new and moved things as decisions.
-- Returns false when Muse is off: then nothing is stored.
create function public.ai_status_set(p_rows jsonb, p_calendar boolean, p_today date) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare s public.ai_share; log boolean; cal boolean; seen date;
begin
  select * into s from public.ai_share where user_id = auth.uid() for update;
  if s.key_hash is null then return false; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'The list is not right'; end if;
  log := s.list_at is not null;            -- the first list is not a row of new decisions
  cal := log and p_calendar and s.calendar_ok;   -- a calendar that comes or goes is not a decision either
  seen := (s.list_at at time zone 'Europe/Copenhagen')::date + 14;   -- later days were not in the last list, so not new

  if log then
    with n as (select * from jsonb_to_recordset(p_rows) as r(id text, category text, title text, status text, date date, note text)),
    o as (select * from public.ai_status where user_id = auth.uid() and source = 'tobias')
    insert into public.ai_decisions (decision)
    select left(t, 1000) from (
      select case
        when o.id is null and left(n.id, 1) = 'b' and cal and n.category in ('job', 'ugc') and n.status = 'todo' and n.date between p_today and seen
          then 'New block: ' || n.title || ', ' || concat_ws(' ', n.date, nullif(n.note, ''))
        when o.id is null and left(n.id, 1) = 'i' and n.status = 'todo'
          then 'New interview: ' || n.title || ', ' || concat_ws(' ', n.date, nullif(n.note, ''))
        when n.id is null and left(o.id, 1) = 'b' and cal and o.category in ('job', 'ugc') and o.status = 'todo' and o.date >= p_today
          then 'No longer in the next 14 days: ' || o.title || ' (was ' || concat_ws(' ', o.date, nullif(o.note, '')) || ')'
        when left(n.id, 1) in ('b', 'i') and (n.category in ('job', 'ugc')) and (o.category in ('job', 'ugc')) and n.status = 'todo' and o.status = 'todo'
          and (n.date, n.note) is distinct from (o.date, o.note)
          then 'Moved: ' || n.title || ', from ' || concat_ws(' ', o.date, nullif(o.note, '')) || ' to ' || concat_ws(' ', n.date, nullif(n.note, ''))
        when left(n.id, 1) in ('t', 'a', 'p') and n.status <> 'done' and o.status <> 'done' and n.date is distinct from o.date
          then 'New date: ' || n.title || ', from ' || coalesce(o.date::text, 'no date') || ' to ' || coalesce(n.date::text, 'no date')
        end as t
      from n full join o on o.id = n.id) x
    where t is not null;
  end if;

  delete from public.ai_status o where o.user_id = auth.uid() and o.source = 'tobias'
    and not exists (select 1 from jsonb_array_elements(p_rows) r where r ->> 'id' = o.id);
  insert into public.ai_status as o (id, category, title, status, date, note)
    select r.id, r.category, r.title, r.status, r.date, coalesce(r.note, '')
    from jsonb_to_recordset(p_rows) as r(id text, category text, title text, status text, date date, note text)
  on conflict (user_id, id) do update
    set category = excluded.category, title = excluded.title, status = excluded.status, date = excluded.date, note = excluded.note, updated_at = now()
    where (o.category, o.title, o.status, o.date, o.note) is distinct from (excluded.category, excluded.title, excluded.status, excluded.date, excluded.note);
  update public.ai_share set list_at = now(), calendar_ok = p_calendar where user_id = auth.uid();
  return true;
end $$;
revoke all on function public.ai_status_set(jsonb, boolean, date) from public, anon;
grant execute on function public.ai_status_set(jsonb, boolean, date) to authenticated;

commit;
