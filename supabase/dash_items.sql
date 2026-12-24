-- Dashboard sync. Only adds new things: no existing table is touched.
-- One row per item. Each signed-in person can read and change only their own rows.
create table public.dash_items (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null check (char_length(id) between 1 and 100),
  kind text not null check (char_length(kind) between 1 and 20),
  data jsonb not null check (pg_column_size(data) < 200000),
  updated_at timestamptz not null,               -- when the change was made on a device
  deleted_at timestamptz,                        -- deletes are marked, so other devices hear about them
  server_at timestamptz not null default now(),  -- when the database received it
  primary key (user_id, id)
);
create index dash_items_pull on public.dash_items (user_id, server_at);

alter table public.dash_items enable row level security;
create policy "dash: read own" on public.dash_items for select to authenticated using (user_id = (select auth.uid()));
create policy "dash: add own" on public.dash_items for insert to authenticated with check (user_id = (select auth.uid()));
create policy "dash: change own" on public.dash_items for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.dash_items from anon, authenticated;
grant select, insert, update on public.dash_items to authenticated;

-- An older change never overwrites a newer one.
create function public.dash_items_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then return null; end if;
  new.server_at := clock_timestamp();
  return new;
end $$;
create trigger dash_items_stamp before insert or update on public.dash_items
  for each row execute function public.dash_items_stamp();
