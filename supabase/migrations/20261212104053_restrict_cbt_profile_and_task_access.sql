-- Older installations may include profiles; do not create it where it is absent.
do $cbt_policy$
begin
  if to_regclass('public.profiles') is not null then
    -- Restrict private profiles even if another permissive policy exists.
    alter table public.profiles enable row level security;
    revoke all privileges on table public.profiles from public, anon;
    drop policy if exists "Public profiles are viewable by everyone." on public.profiles;
    create policy "Authenticated users can read their own profile"
      on public.profiles for select to authenticated
      using ((select auth.uid()) = id);
    create policy "Profile access is owner-only"
      on public.profiles as restrictive for all to public
      using ((select auth.uid()) = id)
      with check ((select auth.uid()) = id);
  end if;
end;
$cbt_policy$;

-- Public defaults are operator-created, never user-created.
alter table public.tasks enable row level security;
drop policy if exists "Default tasks are viewable by everyone" on public.tasks;
create policy "Catalog task visibility"
  on public.tasks for select to anon, authenticated
  using (is_default is true and creator_user is null);
create policy "Task visibility is catalog or owner"
  on public.tasks as restrictive for select to public
  using ((is_default is true and creator_user is null)
    or ((select auth.uid()) = creator_user));
create policy "Client task inserts must be private"
  on public.tasks as restrictive for insert to public
  with check (is_default is false and (select auth.uid()) = creator_user);
create policy "Client task updates must be private"
  on public.tasks as restrictive for update to public
  using ((select auth.uid()) = creator_user)
  with check (is_default is false and (select auth.uid()) = creator_user);
