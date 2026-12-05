-- أدوار صفحات المتابعة والمندوب: «follower» (متابع) + صلاحيات المندوب على شحناته
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','user','rep','follower'));

drop policy if exists "read" on public.invoices;
create policy "read" on public.invoices for select to authenticated
  using ( my_role() in ('admin','user','follower') or (my_role() = 'rep' and "المندوب" = my_username()) );

-- المندوب يعدّل شحناته فقط، وعلى ثلاثة أعمدة فقط (الحالة / سبب الحالة / المدفوع)
drop policy if exists "rep update own" on public.invoices;
create policy "rep update own" on public.invoices for update to authenticated
  using ( my_role() = 'rep' and "المندوب" = my_username() )
  with check ( my_role() = 'rep' and "المندوب" = my_username() );

create or replace function public.guard_rep_invoice_update() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if my_role() = 'rep' then
    if (to_jsonb(new) - array['الحالة','سبب الحالة','المدفوع'])
       is distinct from (to_jsonb(old) - array['الحالة','سبب الحالة','المدفوع']) then
      raise exception 'المندوب يستطيع تعديل الحالة وسبب الحالة والمدفوع فقط' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists a_guard_rep_invoice_update on public.invoices;
create trigger a_guard_rep_invoice_update before update on public.invoices
  for each row execute function public.guard_rep_invoice_update();
