alter table public.messages add column if not exists room text;
create index if not exists messages_room_ts_idx on public.messages (room, ts desc);

create table if not exists public.push_subscriptions (
  user_name text primary key,
  subscription jsonb not null,
  updated_at timestamptz default now()
);

grant select, insert, update, delete on table public.push_subscriptions to anon, authenticated;
alter table public.push_subscriptions enable row level security;
drop policy if exists "ps_all" on public.push_subscriptions;
create policy "ps_all" on public.push_subscriptions for all to anon, authenticated using (true) with check (true);
