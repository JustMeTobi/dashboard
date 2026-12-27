-- Sonos login for the dashboard. Only adds a new table.
-- No policies on purpose: only the function "dash-sonos" can read it, never the web page.
-- A person can connect Sonos only if they already have a row here (added by hand for the owner).
create table public.dash_sonos (
  user_id uuid primary key references auth.users on delete cascade,
  refresh_token text,
  connected_at timestamptz
);
alter table public.dash_sonos enable row level security;
revoke all on public.dash_sonos from anon, authenticated;
grant select, update on public.dash_sonos to service_role;

-- The short-lived pass is kept too, so the login is not renewed every time the function restarts.
alter table public.dash_sonos add column if not exists access_token text, add column if not exists access_until timestamptz;
