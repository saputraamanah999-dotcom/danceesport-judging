"/** SQL setup Supabase (sumber: supabase_setup.sql di root repo). Ditampilkan di tab Debug. */"
export const SUPABASE_SETUP_SQL = `-- ============================================================================
-- DANCESPORT E-JUDGING — SUPABASE SETUP v4.0 (sekali tempel di SQL Editor)
-- Membuat: tabel, index, trigger, fungsi RPC, RLS, dan realtime publication.
-- Idempoten: aman dijalankan ulang (IF NOT EXISTS / drop-create / exception).
-- Sebelum menjalankan: aktifkan "Anonymous sign-ins" di
--   Dashboard -> Authentication -> Sign In / Up -> Anonymous sign-ins: ON
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. TABEL
-- ---------------------------------------------------------------------------
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  code text not null,
  status text not null default 'persiapan',
  active_category_id uuid,
  active_round_id uuid,
  points_table jsonb,
  date text,
  location text,
  description text,
  pin_required boolean not null default false,
  auto_eliminate boolean not null default false,
  auto_advance boolean not null default false,
  auto_tie_resolution text not null default 'all',
  created_at timestamptz not null default now()
);
create unique index if not exists events_code_uidx on events (code);
alter table events add column if not exists watermark_text text;

create table if not exists admins (
  uid uuid primary key references auth.users on delete cascade,
  email text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists judges (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  ord int not null default 1,
  name text not null default '',
  active boolean not null default true,
  allowed_categories uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  last_seen timestamptz
);
create index if not exists judges_event_idx on judges (event_id);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  ord int not null default 1,
  name text not null default '',
  normalized_name text not null default '',
  group_key text not null default '',
  dances text[] not null default '{}',
  active boolean not null default true,
  source_lines int[],
  created_at timestamptz not null default now()
);
create index if not exists categories_event_idx on categories (event_id);

create table if not exists participants (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  ord int not null default 1,
  bib text not null default '',
  name text not null default '',
  status text not null default 'active',
  eliminated_in_round_id uuid,
  eliminated_at timestamptz,
  deleted boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists participants_cat_idx on participants (category_id);
create unique index if not exists participants_cat_bib_uidx on participants (category_id, bib) where deleted = false;

create table if not exists rounds (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  index int not null default 1,
  type text not null default 'Penyisihan',
  status text not null default 'pending',
  quota int not null default 0,
  advanced_bibs text[] not null default '{}',
  eliminated_bibs text[] not null default '{}',
  version int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists rounds_cat_idx on rounds (category_id);

create table if not exists votes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  round_id uuid not null references rounds(id) on delete cascade,
  judge_id uuid not null references judges(id) on delete cascade,
  dance text not null default '',
  recall text[] not null default '{}',
  ranking jsonb not null default '{}',
  locked boolean not null default false,
  submitted_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists votes_rjd_uidx on votes (round_id, judge_id, dance);
create index if not exists votes_round_idx on votes (round_id);

create table if not exists drafts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  round_id uuid not null references rounds(id) on delete cascade,
  judge_id uuid not null references judges(id) on delete cascade,
  dance text not null default '',
  recall text[] not null default '{}',
  ranking jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create unique index if not exists drafts_rjd_uidx on drafts (round_id, judge_id, dance);
create index if not exists drafts_round_idx on drafts (round_id);

create table if not exists judge_sessions (
  uid uuid primary key references auth.users on delete cascade,
  event_id uuid not null references events(id) on delete cascade,
  judge_id uuid not null references judges(id) on delete cascade,
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen timestamptz
);
create index if not exists judge_sessions_event_idx on judge_sessions (event_id);

create table if not exists judge_slots (
  event_id uuid not null references events(id) on delete cascade,
  judge_id uuid not null references judges(id) on delete cascade,
  uid uuid not null references auth.users on delete cascade,
  at timestamptz not null default now(),
  primary key (event_id, judge_id)
);

create table if not exists event_pins (
  event_id uuid primary key references events(id) on delete cascade,
  pins jsonb not null default '{}'
);

create table if not exists dances (
  event_id uuid not null references events(id) on delete cascade,
  code text not null,
  name text not null default '',
  active boolean not null default true,
  ord int not null default 1,
  custom boolean not null default false,
  primary key (event_id, code)
);

create table if not exists published (
  id text primary key,
  event_id uuid not null references events(id) on delete cascade,
  category_id uuid not null,
  category_name text not null default '',
  group_key text,
  round_id uuid not null,
  round_type text not null default 'Penyisihan',
  rows jsonb not null default '[]',
  published_at timestamptz not null default now()
);
create index if not exists published_event_idx on published (event_id);

-- ---------------------------------------------------------------------------
-- 2. TRIGGER updated_at
-- ---------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists trg_votes_updated on votes;
create trigger trg_votes_updated before update on votes
  for each row execute function set_updated_at();
drop trigger if exists trg_drafts_updated on drafts;
create trigger trg_drafts_updated before update on drafts
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. FUNGSI BANTU & RPC (security definer = tervalidasi di server)
-- ---------------------------------------------------------------------------
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins a where a.uid = auth.uid() and a.active = true);
$$;

create or replace function my_judge_id(p_event uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select judge_id from judge_sessions where uid = auth.uid() and event_id = p_event;
$$;

-- Klaim operator pertama (bila belum ada admin) / deteksi sudah terdaftar.
create or replace function claim_admin() returns text
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Belum masuk akun.';
  end if;
  if exists (select 1 from admins where uid = auth.uid()) then
    return 'already';
  end if;
  if (select count(*) from admins) = 0 then
    insert into admins (uid, email, active) values (auth.uid(), auth.email(), true);
    return 'claimed';
  end if;
  raise exception 'Operator lain sudah terdaftar. Minta admin aktif menambahkan akun Anda di tab Pengaturan.';
end;
$$;

-- Tambah admin berdasarkan email akun yang SUDAH terdaftar di Supabase Auth.
create or replace function add_admin_by_email(p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
begin
  if not is_admin() then
    raise exception 'Hanya admin aktif yang bisa menambah operator.';
  end if;
  select u.id into v_uid from auth.users u where lower(u.email) = lower(p_email) limit 1;
  if v_uid is null then
    raise exception 'Akun dengan email tersebut belum terdaftar. Daftar dulu lewat halaman login operator (buat akun), lalu tambahkan di sini.';
  end if;
  insert into admins (uid, email, active) values (v_uid, lower(p_email), true)
    on conflict (uid) do update set active = true, email = lower(p_email);
  return 'ok';
end;
$$;

-- Login juri dua langkah: validasi PIN + buat sesi + ambil alih slot.
create or replace function judge_login(p_event_id uuid, p_judge_id uuid, p_pin text default '')
returns json
language plpgsql security definer set search_path = public as $$
declare
  e events%rowtype;
  j judges%rowtype;
  v_pin text;
  v_open boolean;
begin
  if auth.uid() is null then
    raise exception 'Masuk anonim gagal. Aktifkan: Dashboard Supabase -> Authentication -> Sign In / Up -> Anonymous sign-ins.';
  end if;
  select * into e from events where id = p_event_id;
  if not found then raise exception 'Event tidak ditemukan'; end if;
  select * into j from judges where id = p_judge_id and event_id = p_event_id;
  if not found then raise exception 'Juri nomor ini tidak ditemukan pada lomba ini'; end if;
  if j.active = false then raise exception 'Juri nomor ini sedang dinonaktifkan operator'; end if;
  if e.pin_required then
    select pins ->> j.id::text into v_pin from event_pins where event_id = p_event_id;
    if coalesce(v_pin, '') = '' or v_pin <> p_pin then
      raise exception 'PIN salah atau belum diatur operator.';
    end if;
  end if;
  select exists (
    select 1 from rounds r where r.id = e.active_round_id and r.status = 'open'
  ) into v_open;
  delete from judge_sessions where uid = auth.uid();
  insert into judge_sessions (uid, event_id, judge_id, confirmed, created_at, last_seen)
  values (auth.uid(), p_event_id, p_judge_id, v_open, now(), now())
  on conflict (uid) do update set
    event_id = excluded.event_id, judge_id = excluded.judge_id,
    confirmed = excluded.confirmed, last_seen = now();
  insert into judge_slots (event_id, judge_id, uid, at)
  values (p_event_id, p_judge_id, auth.uid(), now())
  on conflict (event_id, judge_id) do update set uid = excluded.uid, at = now();
  update judges set last_seen = now() where id = p_judge_id;
  return json_build_object('event_name', e.name, 'judge_name', j.name, 'confirmed', v_open);
end;
$$;

-- Keluar sesi juri (hapus sesi milik sendiri).
create or replace function judge_logout() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from judge_sessions where uid = auth.uid();
end;
$$;

-- GO-LIVE 1 klik: buka ronde + set aktif + konfirmasi semua sesi juri.
create or replace function open_round_live(p_event uuid, p_cat uuid, p_round uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare v_confirmed int;
begin
  if not is_admin() then raise exception 'Hanya operator (admin) yang bisa membuka ronde.'; end if;
  update rounds set status = 'open' where id = p_round and category_id = p_cat;
  if not found then raise exception 'Ronde tidak ditemukan pada kategori ini'; end if;
  update events set active_category_id = p_cat, active_round_id = p_round where id = p_event;
  update judge_sessions set confirmed = true where event_id = p_event and confirmed = false;
  get diagnostics v_confirmed = row_count;
  return json_build_object('confirmed', v_confirmed);
end;
$$;

-- RESET RONDE: hapus semua suara + draft ronde, status kembali pending.
create or replace function reset_round(p_round uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare v_votes int; v_drafts int;
begin
  if not is_admin() then raise exception 'Hanya operator (admin) yang bisa reset ronde.'; end if;
  select count(*) into v_votes from votes where round_id = p_round;
  select count(*) into v_drafts from drafts where round_id = p_round;
  delete from votes where round_id = p_round;
  delete from drafts where round_id = p_round;
  update rounds set status = 'pending', advanced_bibs = '{}', eliminated_bibs = '{}', version = version + 1
  where id = p_round;
  if not found then raise exception 'Ronde tidak ditemukan'; end if;
  return json_build_object('votes', v_votes, 'drafts', v_drafts);
end;
$$;

-- PROSES RONDE (eliminasi ATAU lanjutkan semua) — atomik, validasi ulang server.
-- p_mode: 'eliminate' | 'advance_all'; p_advancing: bibs lolos (untuk eliminate).
create or replace function apply_round_result(
  p_event_id uuid, p_category_id uuid, p_round_id uuid,
  p_mode text, p_advancing text[] default null,
  p_next_type text default null, p_next_quota int default null
)
returns json
language plpgsql security definer set search_path = public as $$
declare
  r rounds%rowtype;
  adv text[]; elim text[];
  active_bibs text[];
  n_judges int; n_dances int; n_votes int;
  next_id uuid;
  b text;
begin
  if not is_admin() then raise exception 'Hanya operator (admin) yang bisa memproses ronde.'; end if;
  select * into r from rounds where id = p_round_id for update;
  if not found then raise exception 'Ronde tidak ditemukan'; end if;
  if r.status <> 'closed' then raise exception 'Ronde belum ditutup (status: %)', r.status; end if;

  select count(*) into n_judges from judges j
    where j.event_id = p_event_id and j.active = true
      and (j.allowed_categories = '{}'::uuid[] or p_category_id = any(j.allowed_categories));
  select coalesce(array_length(c.dances, 1), 0) into n_dances from categories c where c.id = p_category_id;
  select count(*) into n_votes from votes v where v.round_id = p_round_id;
  if n_dances = 0 then raise exception 'Kategori tidak punya dance'; end if;
  if n_judges = 0 then raise exception 'Tidak ada juri aktif untuk kategori ini'; end if;
  if n_votes < n_judges * n_dances then
    raise exception 'Suara belum lengkap (% dari % sel nilai)', n_votes, n_judges * n_dances;
  end if;

  select coalesce(array_agg(p.bib order by p.ord), '{}') into active_bibs
    from participants p
    where p.category_id = p_category_id and p.status = 'active' and p.deleted = false;

  if p_mode = 'advance_all' then
    adv := active_bibs;
    elim := '{}';
  else
    adv := coalesce(p_advancing, '{}');
    for b in select unnest(adv) loop
      if not (b = any(active_bibs)) then
        raise exception 'Bib % tidak sedang aktif — daftar lolos tidak valid', b;
      end if;
    end loop;
    elim := '{}';
    for b in select unnest(active_bibs) loop
      if not (b = any(adv)) then elim := array_append(elim, b); end if;
    end loop;
  end if;

  update participants set
    status = 'eliminated', eliminated_in_round_id = p_round_id, eliminated_at = now()
    where category_id = p_category_id and status = 'active' and deleted = false and bib = any(elim);

  update rounds set status = 'finalized', advanced_bibs = adv, eliminated_bibs = elim, version = version + 1
    where id = p_round_id;

  if p_next_type is not null then
    insert into rounds (event_id, category_id, index, type, status, quota, advanced_bibs, eliminated_bibs, version)
    values (p_event_id, p_category_id, r.index + 1, p_next_type, 'pending',
            coalesce(p_next_quota, 1), '{}', '{}', 0)
    returning id into next_id;
    update events set active_category_id = p_category_id, active_round_id = next_id where id = p_event_id;
  else
    update events set active_category_id = p_category_id, active_round_id = null where id = p_event_id;
  end if;

  return json_build_object('advanced', to_jsonb(adv), 'eliminated', to_jsonb(elim), 'next_round_id', next_id);
end;
$$;

-- Realtime DELETE: kirim baris lengkap agar filter event_id di klien cocok (hapus instan).
do $$ begin
  for t in select lower(table_name)::regclass from information_schema.tables
           where table_schema = 'public' and table_name in
           ('events','judges','categories','participants','dances','rounds','votes','drafts','judge_sessions','judge_slots','event_pins','published','admins')
  loop execute format('alter table %s replica identity full;', t); end loop;
end $$;

-- ROLLBACK eliminasi: kembalikan peserta gugur + hapus ronde berikutnya yang masih kosong.
create or replace function rollback_elimination(p_round uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  r rounds%rowtype;
  nr rounds%rowtype;
  v_restored int;
begin
  if not is_admin() then raise exception 'Hanya operator (admin) yang bisa rollback.'; end if;
  select * into r from rounds where id = p_round for update;
  if not found then raise exception 'Ronde tidak ditemukan'; end if;
  if r.status <> 'finalized' then raise exception 'Rollback hanya untuk ronde yang sudah final.'; end if;
  for nr in select * from rounds where category_id = r.category_id and index > r.index loop
    if exists (select 1 from votes v where v.round_id = nr.id)
       or exists (select 1 from drafts d where d.round_id = nr.id) then
      raise exception 'Ronde berikutnya sudah berisi suara/draft — rollback ditolak.';
    end if;
    delete from rounds where id = nr.id;
  end loop;
  update participants set status = 'active', eliminated_in_round_id = null, eliminated_at = null
    where category_id = r.category_id and eliminated_in_round_id = r.id;
  get diagnostics v_restored = row_count;
  update rounds set status = 'closed', advanced_bibs = '{}', eliminated_bibs = '{}', version = version + 1
    where id = p_round;
  update events set active_category_id = r.category_id, active_round_id = r.id where id = r.event_id;
  return json_build_object('restored', v_restored);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------------
alter table events        enable row level security;
alter table admins        enable row level security;
alter table judges        enable row level security;
alter table categories    enable row level security;
alter table participants  enable row level security;
alter table rounds        enable row level security;
alter table votes         enable row level security;
alter table drafts        enable row level security;
alter table judge_sessions enable row level security;
alter table judge_slots   enable row level security;
alter table event_pins    enable row level security;
alter table dances        enable row level security;
alter table published     enable row level security;

-- events
drop policy if exists ev_read on events;
create policy ev_read on events for select to public using (true);
drop policy if exists ev_admin_w on events;
create policy ev_admin_w on events for all to authenticated
  using (is_admin()) with check (is_admin());

-- judges / categories / participants / rounds / dances / published
drop policy if exists jd_read on judges;
create policy jd_read on judges for select to public using (true);
drop policy if exists jd_admin_w on judges;
create policy jd_admin_w on judges for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists ct_read on categories;
create policy ct_read on categories for select to public using (true);
drop policy if exists ct_admin_w on categories;
create policy ct_admin_w on categories for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists pt_read on participants;
create policy pt_read on participants for select to public using (true);
drop policy if exists pt_admin_w on participants;
create policy pt_admin_w on participants for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists rd_read on rounds;
create policy rd_read on rounds for select to public using (true);
drop policy if exists rd_admin_w on rounds;
create policy rd_admin_w on rounds for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists dc_read on dances;
create policy dc_read on dances for select to public using (true);
drop policy if exists dc_admin_w on dances;
create policy dc_admin_w on dances for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists pb_read on published;
create policy pb_read on published for select to public using (true);
drop policy if exists pb_admin_w on published;
create policy pb_admin_w on published for all to authenticated using (is_admin()) with check (is_admin());

-- votes: publik tidak boleh membaca; juri menulis miliknya saat ronde open; admin penuh
drop policy if exists vt_select on votes;
create policy vt_select on votes for select to authenticated
  using (is_admin() or judge_id = my_judge_id(event_id));
drop policy if exists vt_judge_ins on votes;
create policy vt_judge_ins on votes for insert to authenticated
  with check (judge_id = my_judge_id(event_id)
    and exists (select 1 from rounds r where r.id = round_id and r.status = 'open'));
drop policy if exists vt_judge_upd on votes;
create policy vt_judge_upd on votes for update to authenticated
  using (is_admin() or (judge_id = my_judge_id(event_id)
    and exists (select 1 from rounds r where r.id = round_id and r.status = 'open')))
  with check (is_admin() or judge_id = my_judge_id(event_id));
drop policy if exists vt_admin_del on votes;
create policy vt_admin_del on votes for delete to authenticated using (is_admin());

-- drafts: sama dengan votes
drop policy if exists df_select on drafts;
create policy df_select on drafts for select to authenticated
  using (is_admin() or judge_id = my_judge_id(event_id));
drop policy if exists df_judge_ins on drafts;
create policy df_judge_ins on drafts for insert to authenticated
  with check (judge_id = my_judge_id(event_id)
    and exists (select 1 from rounds r where r.id = round_id and r.status = 'open'));
drop policy if exists df_judge_upd on drafts;
create policy df_judge_upd on drafts for update to authenticated
  using (is_admin() or (judge_id = my_judge_id(event_id)
    and exists (select 1 from rounds r where r.id = round_id and r.status = 'open')))
  with check (is_admin() or judge_id = my_judge_id(event_id));
drop policy if exists df_admin_del on drafts;
create policy df_admin_del on drafts for delete to authenticated using (is_admin());

-- judge_sessions: pemilik sesi & admin
drop policy if exists js_select on judge_sessions;
create policy js_select on judge_sessions for select to authenticated
  using (is_admin() or uid = auth.uid());
drop policy if exists js_own_upd on judge_sessions;
create policy js_own_upd on judge_sessions for update to authenticated
  using (is_admin() or uid = auth.uid()) with check (uid = auth.uid() or is_admin());
drop policy if exists js_del on judge_sessions;
create policy js_del on judge_sessions for delete to authenticated
  using (is_admin() or uid = auth.uid());
drop policy if exists js_ins on judge_sessions;
create policy js_ins on judge_sessions for insert to authenticated with check (uid = auth.uid());

-- judge_slots: admin penuh; juri membaca slot nomor juri miliknya sendiri
drop policy if exists sl_select on judge_slots;
create policy sl_select on judge_slots for select to authenticated
  using (is_admin() or uid = auth.uid()
    or exists (select 1 from judge_sessions s
               where s.uid = auth.uid() and s.event_id = event_id and s.judge_id = judge_id));
drop policy if exists sl_admin_w on judge_slots;
create policy sl_admin_w on judge_slots for all to authenticated using (is_admin()) with check (is_admin());

-- event_pins: hanya admin (PIN tidak boleh bocor)
drop policy if exists ep_admin on event_pins;
create policy ep_admin on event_pins for all to authenticated using (is_admin()) with check (is_admin());

-- admins
drop policy if exists ad_select on admins;
create policy ad_select on admins for select to authenticated
  using (is_admin() or uid = auth.uid());
drop policy if exists ad_upd on admins;
create policy ad_upd on admins for update to authenticated
  using (is_admin()) with check (is_admin());

-- ---------------------------------------------------------------------------
-- 5. REALTIME (postgres_changes)
-- ---------------------------------------------------------------------------
do $$ begin
  alter publication supabase_realtime add table events;
exception when duplicate_object then null; when undefined_object then
  create publication supabase_realtime;
  alter publication supabase_realtime add table events;
end $$;
do $$ begin alter publication supabase_realtime add table judges; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table categories; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table participants; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table rounds; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table votes; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table drafts; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table judge_sessions; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table judge_slots; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table dances; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table published; exception when duplicate_object then null; end $$;

-- Selesai. Sekarang: buat akun operator di halaman login (akun pertama otomatis
-- menjadi admin), lalu gunakan aplikasi seperti biasa. Master dance & katalog
-- kategori diimpor lewat UI (tab Kategori).

-- ===================== v4.1.0: PANEL JURI + RAGU =====================
create table if not exists panels (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  name text not null default 'Panel',
  member_ids jsonb not null default '[]',
  ord int not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists panels_event_idx on panels (event_id);
alter table categories add column if not exists panel_id uuid;
alter table drafts add column if not exists doubt text[] not null default '{}';
alter table panels enable row level security;
drop policy if exists pn_read on panels;
create policy pn_read on panels for select to public using (true);
drop policy if exists pn_admin_w on panels;
create policy pn_admin_w on panels for all to authenticated using (is_admin()) with check (is_admin());
do $$ begin alter publication supabase_realtime add table panels; exception when duplicate_object then null; end $$;
do $$ begin alter table panels replica identity full; exception when others then null; end $$;
`;
