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
