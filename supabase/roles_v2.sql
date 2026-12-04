-- أنواع الحسابات: admin (مدير عام، من Authentication فقط) | manager (مدير) | supervisor (مشرف) | user | rep | follower | sender (الراسل)
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['admin','manager','supervisor','user','rep','follower','sender']));

-- طاقم الإدارة: مدير عام / مدير / مشرف
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin','manager','supervisor'), false)
$$;
revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

-- ===== profiles: القراءة للطاقم، والتعديل/الحذف المباشر للمدير العام فقط (الباقي عبر الدالة admin-users) =====
drop policy if exists "read own or admin" on public.profiles;
create policy "read own or staff" on public.profiles for select to authenticated
  using ( id = auth.uid() or is_staff() );

-- ===== invoices =====
drop policy if exists "read" on public.invoices;
create policy "read" on public.invoices for select to authenticated using (
  my_role() in ('admin','manager','supervisor','user','follower')
  or (my_role() = 'rep' and "المندوب" = my_username())
  or (my_role() = 'sender' and "الراسل" = my_username())
);
drop policy if exists "insert" on public.invoices;
create policy "insert" on public.invoices for insert to authenticated
  with check ( my_role() in ('admin','manager','supervisor','user') );
drop policy if exists "update" on public.invoices;
create policy "update" on public.invoices for update to authenticated
  using ( my_role() in ('admin','manager','supervisor','user') )
  with check ( my_role() in ('admin','manager','supervisor','user') );
drop policy if exists "delete" on public.invoices;
create policy "delete" on public.invoices for delete to authenticated
  using ( my_role() in ('admin','manager') );

-- ===== cell_colors =====
drop policy if exists "cc_read" on public.cell_colors;
drop policy if exists "cc_insert" on public.cell_colors;
drop policy if exists "cc_update" on public.cell_colors;
drop policy if exists "cc_delete" on public.cell_colors;
create policy "cc_read" on public.cell_colors for select to authenticated
  using ( (select my_role()) in ('admin','manager','supervisor','user') );
create policy "cc_insert" on public.cell_colors for insert to authenticated
  with check ( (select my_role()) in ('admin','manager','supervisor','user') );
create policy "cc_update" on public.cell_colors for update to authenticated
  using ( (select my_role()) in ('admin','manager','supervisor','user') )
  with check ( (select my_role()) in ('admin','manager','supervisor','user') );
create policy "cc_delete" on public.cell_colors for delete to authenticated
  using ( (select my_role()) in ('admin','manager','supervisor','user') );

-- ===== call_logs =====
drop policy if exists "calls read" on public.call_logs;
create policy "calls read" on public.call_logs for select to authenticated using (
  my_role() in ('admin','manager','supervisor','user','follower')
  or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls insert" on public.call_logs;
create policy "calls insert" on public.call_logs for insert to authenticated with check (
  my_role() in ('admin','manager','supervisor') or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls update" on public.call_logs;
create policy "calls update" on public.call_logs for update to authenticated
  using ( my_role() in ('admin','manager','supervisor') or (my_role() = 'rep' and rep_name = my_username()) )
  with check ( my_role() in ('admin','manager','supervisor') or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls delete" on public.call_logs;
create policy "calls delete" on public.call_logs for delete to authenticated
  using ( my_role() in ('admin','manager') );

-- ===== rep_locations =====
drop policy if exists "loc read" on public.rep_locations;
create policy "loc read" on public.rep_locations for select to authenticated using (
  my_role() in ('admin','manager','supervisor','user','follower')
  or (my_role() = 'rep' and rep_id = auth.uid()::text) );
drop policy if exists "loc delete" on public.rep_locations;
create policy "loc delete" on public.rep_locations for delete to authenticated
  using ( my_role() in ('admin','manager') );

-- ===== دوال صلاحيات داتا انتري =====
create or replace function public.can_view_entries() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select (role in ('admin','manager','supervisor','user')) or can_add or can_edit or can_delete
    from public.profiles where id = auth.uid() and approved
  ), false)
$$;
create or replace function public.can_write_entries() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select (role in ('admin','manager')) or can_add or can_edit or can_delete
    from public.profiles where id = auth.uid() and approved
  ), false)
$$;
create or replace function public.my_can(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when role in ('admin','manager') then true
      when p = 'add'    then can_add
      when p = 'edit'   then can_edit
      when p = 'delete' then can_delete
      else false end
    from public.profiles where id = auth.uid() and approved
  ), false)
$$;

-- ===== أسماء المناديب للاقتراحات =====
create or replace function public.rep_names() returns table(username text)
language sql stable security definer set search_path = public as $$
  select p.username from profiles p
  where p.role = 'rep' and p.approved is not false and p.username is not null
    and my_role() in ('admin','manager','supervisor','user')
  order by p.username
$$;

-- المشرف لا يرى إلا حسابه وحسابات المناديب
drop policy if exists "read own or staff" on public.profiles;
create policy "read own or staff" on public.profiles for select to authenticated
  using ( id = (select auth.uid())
          or (select my_role()) in ('admin','manager')
          or ((select my_role()) = 'supervisor' and role = 'rep') );
