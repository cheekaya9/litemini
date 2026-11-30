-- ألوان الخطوط/الخلايا في جدول تسكين الشحنات (مشتركة بين admin و user)
create table if not exists public.cell_colors (
  code text not null, col text not null, f text, b text, w boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  primary key (code, col),
  constraint cell_colors_f_chk check (f is null or f ~ '^#[0-9a-fA-F]{6}$'),
  constraint cell_colors_b_chk check (b is null or b ~ '^#[0-9a-fA-F]{6}$')
);
alter table public.cell_colors enable row level security;
create policy cc_read   on public.cell_colors for select to authenticated using ((select public.my_role()) in ('admin','user'));
create policy cc_insert on public.cell_colors for insert to authenticated with check ((select public.my_role()) in ('admin','user'));
create policy cc_update on public.cell_colors for update to authenticated using ((select public.my_role()) in ('admin','user')) with check ((select public.my_role()) in ('admin','user'));
create policy cc_delete on public.cell_colors for delete to authenticated using ((select public.my_role()) in ('admin','user'));
revoke all on public.cell_colors from anon;
