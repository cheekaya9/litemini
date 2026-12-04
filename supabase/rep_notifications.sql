-- إشعارات المندوب: تُسجَّل تلقائيًا عند إضافة شحنة للمندوب أو تغيير حالتها أو تعديل بياناتها
-- (التطبيق يقرأ هذا الجدول ويعرض الإشعار؛ لا أحد يكتب فيه إلا الـ trigger)
create table if not exists public.rep_notifications (
  id           bigint generated always as identity primary key,
  rep_name     text not null,
  kind         text not null check (kind in ('new','status','edit','removed')),
  daily        text,
  invoice_code text,
  customer     text,
  title        text not null,
  body         text not null,
  details      jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists rep_notifications_rep_id_idx on public.rep_notifications (rep_name, id desc);
create index if not exists rep_notifications_created_idx on public.rep_notifications (created_at);
alter table public.rep_notifications enable row level security;
revoke all on public.rep_notifications from anon;
revoke insert, update, delete on public.rep_notifications from authenticated;
grant select on public.rep_notifications to authenticated;
drop policy if exists "rn read own" on public.rep_notifications;
create policy "rn read own" on public.rep_notifications for select to authenticated
  using ( rep_name = (select my_username()) );

create or replace function public._num_txt(v numeric) returns text language sql immutable as $$
  select case when v is null then null when position('.' in v::text) > 0 then regexp_replace(v::text, '\.?0+$', '') else v::text end
$$;

create or replace function public.notify_rep_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rep   text := nullif(btrim(coalesce(NEW."المندوب", '')), '');
  orep  text := case when TG_OP = 'UPDATE' then nullif(btrim(coalesce(OLD."المندوب", '')), '') else null end;
  dly   text := nullif(btrim(coalesce(NEW."اليومية", '')), '');
  code  text := coalesce(NEW."كود الشحنة", '');
  cust  text := coalesce(NEW."اسم العميل", '');
  actor text := my_username();
  lbl   text;
  suffix text;
  parts text[] := '{}';
  fields jsonb := '[]'::jsonb;
  st_changed boolean := false;
  nj jsonb := to_jsonb(NEW);
  oj jsonb := case when TG_OP = 'UPDATE' then to_jsonb(OLD) else '{}'::jsonb end;
  k text; nm text; ov text; nv text;
begin
  if coalesce(NEW."ارشيف", '') = 'true' then return NEW; end if;
  lbl := 'الشحنة ' || code || case when cust <> '' then ' (' || cust || ')' else '' end;
  suffix := case when dly is not null then ' — يومية ' || dly else '' end;

  -- شحنة جديدة، أو أُسندت لمندوب جديد
  if TG_OP = 'INSERT' or (rep is not null and rep is distinct from orep) then
    if rep is not null and rep is distinct from actor then
      insert into rep_notifications(rep_name, kind, daily, invoice_code, customer, title, body, details)
      values (rep, 'new', dly, code, cust, 'شحنة جديدة' || suffix,
              case when cust <> '' then 'عميل: ' || cust else 'الشحنة ' || code end
                || coalesce(' • ' || nullif(btrim(coalesce(NEW."العنوان", '')), ''), '')
                || case when NEW."المبلغ" is not null then ' • ' || _num_txt(NEW."المبلغ") || ' ج' else '' end,
              jsonb_build_object('status', NEW."الحالة"));
    end if;
    if TG_OP = 'UPDATE' and orep is not null and orep is distinct from actor then
      insert into rep_notifications(rep_name, kind, daily, invoice_code, customer, title, body)
      values (orep, 'removed', dly, code, cust, 'تم سحب شحنة منك' || suffix, lbl || ' لم تعد ضمن شحناتك');
    end if;
    return NEW;
  end if;

  if rep is null or rep is not distinct from actor then return NEW; end if;

  -- تغيير الحالة
  if coalesce(NEW."الحالة", '') is distinct from coalesce(OLD."الحالة", '') then
    st_changed := true;
    parts := parts || ('من «' || coalesce(nullif(OLD."الحالة", ''), 'بدون') || '» إلى «' || coalesce(nullif(NEW."الحالة", ''), 'بدون') || '»');
    fields := fields || jsonb_build_object('f', 'الحالة', 'old', OLD."الحالة", 'new', NEW."الحالة");
  end if;

  -- تعديل باقي التفاصيل
  if NEW."المبلغ" is distinct from OLD."المبلغ" then
    parts := parts || ('تغيّر المبلغ من ' || coalesce(_num_txt(OLD."المبلغ"), '—')
                       || ' إلى ' || coalesce(_num_txt(NEW."المبلغ"), '—') || ' ج');
    fields := fields || jsonb_build_object('f', 'المبلغ', 'old', OLD."المبلغ", 'new', NEW."المبلغ");
  end if;
  foreach k in array array['اسم العميل','العنوان','الهاتف','هاتف بديل','الزون','المنتج','الراسل','ملاحظات','سبب الحالة','اليومية'] loop
    ov := coalesce(oj->>k, ''); nv := coalesce(nj->>k, '');
    if ov is distinct from nv then
      nm := case k when 'اسم العميل' then 'تغيّر اسم العميل' when 'العنوان' then 'تغيّر العنوان'
                   when 'الهاتف' then 'تغيّر الهاتف' when 'هاتف بديل' then 'تغيّر الهاتف البديل'
                   when 'الزون' then 'تغيّرت المنطقة' when 'المنتج' then 'تغيّر المنتج'
                   when 'الراسل' then 'تغيّر الراسل' when 'ملاحظات' then 'تغيّرت الملاحظات'
                   when 'سبب الحالة' then 'تغيّر سبب الحالة' else 'تغيّرت اليومية' end;
      parts := parts || nm;
      fields := fields || jsonb_build_object('f', k, 'old', ov, 'new', nv);
    end if;
  end loop;

  if array_length(parts, 1) is null then return NEW; end if;
  insert into rep_notifications(rep_name, kind, daily, invoice_code, customer, title, body, details)
  values (rep, case when st_changed then 'status' else 'edit' end, dly, code, cust,
          (case when st_changed then 'تحديث حالة شحنة' else 'تم تعديل شحنة' end) || suffix,
          lbl || ': ' || array_to_string(parts, '، '),
          jsonb_build_object('fields', fields));
  return NEW;
exception when others then
  return NEW; -- فشل الإشعار يجب ألا يوقف حفظ الشحنة أبدًا
end $$;
revoke execute on function public.notify_rep_on_invoice() from public, anon, authenticated;

drop trigger if exists trg_notify_rep on public.invoices;
create trigger trg_notify_rep after insert or update on public.invoices
  for each row execute function public.notify_rep_on_invoice();

-- حذف الإشعارات الأقدم من 14 يومًا
do $$ begin
  perform cron.unschedule('cleanup-rep-notifications');
exception when others then null; end $$;
select cron.schedule('cleanup-rep-notifications', '40 3 * * *', $c$delete from public.rep_notifications where created_at < now() - interval '14 days'$c$);
