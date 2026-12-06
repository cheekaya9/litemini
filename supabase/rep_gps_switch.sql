-- زر تشغيل/إيقاف GPS لكل مندوب (للمدير فقط) — إدارة الحسابات
alter table public.profiles add column if not exists gps_enabled boolean not null default true;

create or replace function public.set_rep_gps(p_rep_ids uuid[], p_enabled boolean)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  if coalesce(my_role(), '') not in ('admin','manager') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_rep_ids is null or cardinality(p_rep_ids) = 0 or cardinality(p_rep_ids) > 500 then
    raise exception 'bad input' using errcode = '22023';
  end if;
  update public.profiles set gps_enabled = coalesce(p_enabled, true)
   where id = any (select distinct unnest(p_rep_ids)) and role = 'rep';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.set_rep_gps(uuid[], boolean) from public, anon;
grant execute on function public.set_rep_gps(uuid[], boolean) to authenticated;

-- حالة GPS على جهاز المندوب (يرسلها التطبيق: on / off / noperm) — تظهر للمدير فقط عبر user_presence
alter table public.user_presence add column if not exists gps_state text;
