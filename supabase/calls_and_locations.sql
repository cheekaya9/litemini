-- جدولا «مكالمات العملاء» و«مواقع المناديب» — بسياسات أمان حسب الدور (لا وصول بدون تسجيل دخول)
-- القراءة: admin / user / follower ؛ المندوب يرى ويكتب بياناته فقط ؛ الحذف للمدير فقط.

create table if not exists public.call_logs (
  id bigserial primary key,
  rep_name text not null,
  number text not null,
  customer_name text default '',
  shipment_code text default '',
  call_type text default '',
  call_time timestamptz not null,
  duration_sec integer default 0,
  created_at timestamptz default now(),
  unique (rep_name, number, call_time)
);
create index if not exists call_logs_time_idx on public.call_logs (call_time desc);
alter table public.call_logs enable row level security;
revoke all on public.call_logs from anon;
grant select, insert, update, delete on public.call_logs to authenticated;
grant usage, select on sequence public.call_logs_id_seq to authenticated;

drop policy if exists "calls read" on public.call_logs;
create policy "calls read" on public.call_logs for select to authenticated
  using ( my_role() in ('admin','user','follower') or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls insert" on public.call_logs;
create policy "calls insert" on public.call_logs for insert to authenticated
  with check ( my_role() = 'admin' or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls update" on public.call_logs;
create policy "calls update" on public.call_logs for update to authenticated
  using ( my_role() = 'admin' or (my_role() = 'rep' and rep_name = my_username()) )
  with check ( my_role() = 'admin' or (my_role() = 'rep' and rep_name = my_username()) );
drop policy if exists "calls delete" on public.call_logs;
create policy "calls delete" on public.call_logs for delete to authenticated
  using ( my_role() = 'admin' );

create table if not exists public.rep_locations (
  id bigint generated always as identity primary key,
  rep_id text not null,
  rep_name text,
  lat double precision not null,
  lng double precision not null,
  status text,
  battery_level real,
  "timestamp" timestamptz not null default now()
);
create index if not exists rep_locations_rep_ts_idx on public.rep_locations (rep_id, "timestamp" desc);
create index if not exists rep_locations_ts_idx on public.rep_locations ("timestamp" desc);
alter table public.rep_locations enable row level security;
revoke all on public.rep_locations from anon;
grant select, insert, delete on public.rep_locations to authenticated;

drop policy if exists "loc read" on public.rep_locations;
create policy "loc read" on public.rep_locations for select to authenticated
  using ( my_role() in ('admin','user','follower') or (my_role() = 'rep' and rep_id = auth.uid()::text) );
drop policy if exists "loc insert" on public.rep_locations;
create policy "loc insert" on public.rep_locations for insert to authenticated
  with check ( my_role() = 'rep' and rep_id = auth.uid()::text );
drop policy if exists "loc delete" on public.rep_locations;
create policy "loc delete" on public.rep_locations for delete to authenticated
  using ( my_role() = 'admin' );

-- فرض اسم المندوب الحقيقي عند حفظ أي موقع (يمنع تزوير الاسم)
create or replace function public.rep_locations_fill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    select username into new.rep_name from profiles where id = auth.uid();
  end if;
  return new;
end $$;
revoke execute on function public.rep_locations_fill() from public, anon, authenticated;
drop trigger if exists rep_locations_fill_t on public.rep_locations;
create trigger rep_locations_fill_t before insert on public.rep_locations for each row execute function public.rep_locations_fill();

-- حذف مواقع المناديب الأقدم من 20 يومًا تلقائيًا (يوميًا 03:15 UTC)
create extension if not exists pg_cron;
create or replace function public.cleanup_rep_locations() returns void
language sql security definer set search_path = public as $$
  delete from public.rep_locations where "timestamp" < now() - interval '20 days';
$$;
revoke execute on function public.cleanup_rep_locations() from public, anon, authenticated;
select cron.schedule('cleanup-rep-locations', '15 3 * * *', 'select public.cleanup_rep_locations()');

-- ===== تتبع المناديب في الخلفية (تطبيق الأندرويد) =====
-- كل جهاز مندوب له توكن عشوائي (يُحفظ SHA-256 فقط). الدالة rep-track هي الوحيدة التي تقرأ/تكتب هذا الجدول.
create table if not exists public.rep_devices (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen timestamptz,
  revoked boolean not null default false
);
create index if not exists rep_devices_rep_idx on public.rep_devices (rep_id) where not revoked;
alter table public.rep_devices enable row level security;
revoke all on public.rep_devices from anon, authenticated;

-- أسماء المناديب المفعّلين فقط (للمدير والمستخدم) لاقتراحات «تعيين لمندوب»؛ لا تكشف أي بيانات أخرى
create or replace function public.rep_names() returns table(username text)
language sql stable security definer set search_path = public as $$
  select p.username from profiles p
  where p.role = 'rep' and p.approved is not false and p.username is not null
    and my_role() in ('admin','user')
  order by p.username
$$;
revoke execute on function public.rep_names() from public, anon;
grant execute on function public.rep_names() to authenticated;

-- الراسل يقرأ مكالمات شحناته فقط (التحقق من اتصال المندوب بالعميل)
drop policy if exists "calls read" on public.call_logs;
create policy "calls read" on public.call_logs for select to authenticated
using (
  (select my_role()) in ('admin','manager','supervisor','user','follower')
  or ((select my_role()) = 'rep' and rep_name = (select my_username()))
  or ((select my_role()) = 'sender' and shipment_code is not null
      and exists (select 1 from public.invoices i where i."كود الشحنة" = call_logs.shipment_code))
);

-- منع تكرار نفس المكالمة عند رفعها من هاتف المندوب
create unique index if not exists call_logs_rep_number_time_uidx on public.call_logs (rep_name, number, call_time);
create index if not exists call_logs_shipment_idx on public.call_logs (shipment_code);

-- ===== آخر ظهور / المتصلون (للمدير فقط) =====
create table if not exists public.user_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen timestamptz not null default now()
);
alter table public.user_presence enable row level security;
revoke all on public.user_presence from anon, authenticated;
grant select on public.user_presence to authenticated;
drop policy if exists "presence read admin" on public.user_presence;
create policy "presence read admin" on public.user_presence for select to authenticated
  using ((select public.my_role()) in ('admin','manager'));
create or replace function public.touch_last_seen() returns void
language sql security definer set search_path = public as $$
  insert into public.user_presence(user_id, last_seen) values (auth.uid(), now())
  on conflict (user_id) do update set last_seen = now()
  where auth.uid() is not null;
$$;
revoke execute on function public.touch_last_seen() from public, anon;
grant execute on function public.touch_last_seen() to authenticated;

-- تنظيف سجل المكالمات: حذف ما هو أقدم من 90 يومًا يوميًا الساعة 03:50 (pg_cron)
select cron.schedule('cleanup-call-logs', '50 3 * * *', $$delete from public.call_logs where call_time < now() - interval '90 days'$$);
