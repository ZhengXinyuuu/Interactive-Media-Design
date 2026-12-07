begin;

create table if not exists public.island_saves (
  user_id uuid primary key references auth.users (id) on delete cascade,
  progress jsonb not null check (jsonb_typeof(progress) = 'object'),
  revision integer not null default 0 check (revision >= 0)
);

alter table public.island_saves enable row level security;
revoke all on public.island_saves from public, anon, authenticated;
grant select, insert, update on public.island_saves to authenticated;

drop policy if exists island_save_read on public.island_saves;
create policy island_save_read on public.island_saves for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists island_save_create on public.island_saves;
create policy island_save_create on public.island_saves for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists island_save_update on public.island_saves;
create policy island_save_update on public.island_saves for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
