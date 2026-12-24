-- Google Calendar login for the dashboard. Only adds a new table.
-- No policies on purpose: only the function "dash-google" can read it, never the web page.
-- A person can connect Google only if they already have a row here (added by hand for the owner).
create table public.dash_google (
  user_id uuid primary key references auth.users on delete cascade,
  refresh_token text,
  connected_at timestamptz
);
alter table public.dash_google enable row level security;
revoke all on public.dash_google from anon, authenticated;
grant select, update on public.dash_google to service_role;
