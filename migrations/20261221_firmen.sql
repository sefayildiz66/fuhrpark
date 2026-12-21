-- Firmen (Mandanten) für die Ziel-App, 21.12.2026
-- Jede Firma hat: eigenen Chef-Login, eigene Fahrer, eigene PINs, eigenen Bolt-Schlüssel.
-- YILDIZ TAXI ist die Hauptfirma (is_main). public.is_admin() bedeutet weiterhin NUR "Chef der Hauptfirma":
-- Strafen, Fahrzeuge, Zuteilungen, Dokumente, Abrechnung, Uber, 40100 und myPOS bleiben damit für Kundenfirmen gesperrt.
-- Kundenfirmen laufen ausschließlich über public.my_firm().
-- Uber: jede Kundenfirma hat ihre eigene Verbindung in fuhrpark_private.uber_firm; die von YILDIZ bleibt unverändert in uber_config.
set local lock_timeout = '5s';

-- ---------- Sicherung der betroffenen Daten ----------
create schema backup_20261221;
revoke all on schema backup_20261221 from public;
create table backup_20261221.admins as table public.admins;
create table backup_20261221.drivers as table public.drivers;
create table backup_20261221.driver_pins as table public.driver_pins;
create table backup_20261221.pin_attempts as table public.pin_attempts;
create table backup_20261221.bolt_config as table fuhrpark_private.bolt_config;
create table backup_20261221.ziel_sessions as table fuhrpark_private.ziel_sessions;
-- alte Funktionen samt Rechten, damit rollback/20261221_firmen_rollback.sql den Stand davor herstellen kann
create table backup_20261221.functions as
  select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def,
    has_function_privilege('anon', p.oid, 'execute') as g_anon, has_function_privilege('authenticated', p.oid, 'execute') as g_auth
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname in
    ('is_admin','claim_admin','bolt_cfg_get','bolt_cfg_set','bolt_kick','bolt_live','bolt_status','drivers_with_pin','set_driver_pin',
     'pin_alert_check','ziel_login','ziel_session','ziel_poll');

-- ---------- Tabellen ----------
create table public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  active boolean not null default true,
  is_main boolean not null default false,
  note text,
  created_at timestamptz not null default now()
);
create unique index firms_one_main on public.firms(is_main) where is_main;
alter table public.firms enable row level security;
revoke all on public.firms from anon, authenticated;   -- Zugriff nur über Funktionen

-- Betreiber (darf Firmen anlegen, öffnen, sperren)
create table fuhrpark_private.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table fuhrpark_private.platform_admins enable row level security;

-- Einladungslink für den Chef einer Firma (einmalig, 14 Tage gültig; gespeichert wird nur der Hash)
create table fuhrpark_private.firm_invites (
  token_hash text primary key,
  firm_id uuid not null references public.firms(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz,
  used_by uuid
);
create index firm_invites_firm_idx on fuhrpark_private.firm_invites(firm_id);
alter table fuhrpark_private.firm_invites enable row level security;
revoke all on fuhrpark_private.platform_admins, fuhrpark_private.firm_invites from public, anon, authenticated;

create function fuhrpark_private.new_firm_code() returns text
language plpgsql volatile set search_path to '' as $$
declare c text; a constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea;
begin
  loop
    b := extensions.gen_random_bytes(6); c := '';
    for i in 0..5 loop c := c || substr(a, get_byte(b, i) % length(a) + 1, 1); end loop;
    exit when not exists (select 1 from public.firms where code = c);
  end loop;
  return c;
end $$;

insert into public.firms(name, code, is_main)
  select coalesce((select company_name from public.settings where id = 1), 'YILDIZ TAXI KG'), fuhrpark_private.new_firm_code(), true;

create function public.main_firm() returns uuid
language sql stable security definer set search_path to '' as $$ select id from public.firms where is_main $$;

-- ---------- Firma an die bestehenden Tabellen ----------
alter table public.admins add column firm_id uuid references public.firms(id) on delete cascade;
update public.admins set firm_id = public.main_firm();
alter table public.admins alter column firm_id set not null;
create index admins_firm_idx on public.admins(firm_id);
insert into fuhrpark_private.platform_admins(user_id) select user_id from public.admins;

-- Firma des angemeldeten Chefs; NULL, wenn kein Chef oder Firma gesperrt
create function public.my_firm() returns uuid
language sql stable security definer set search_path to '' as $$
  select a.firm_id from public.admins a join public.firms f on f.id = a.firm_id
  where a.user_id = (select auth.uid()) and f.active
$$;

-- Nur Chef der Hauptfirma (YILDIZ)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()) and firm_id = public.main_firm())
$$;

create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from fuhrpark_private.platform_admins where user_id = (select auth.uid()))
$$;

-- Früher wurde der erste angemeldete Benutzer automatisch Chef. Mit fremden Konten im System darf das nicht mehr passieren.
create or replace function public.claim_admin() returns boolean
language sql stable security definer set search_path to '' as $$ select public.is_admin() $$;

alter table public.drivers add column firm_id uuid references public.firms(id) on delete restrict;
update public.drivers set firm_id = public.main_firm();
alter table public.drivers alter column firm_id set not null, alter column firm_id set default public.my_firm();
create index drivers_firm_idx on public.drivers(firm_id);
drop index public.drivers_bolt_driver_uuid_uq;
create unique index drivers_bolt_driver_uuid_uq on public.drivers(firm_id, bolt_driver_uuid) where bolt_driver_uuid is not null;

drop policy "chef drivers" on public.drivers;
create policy "chef drivers" on public.drivers for all to authenticated
  using (firm_id = (select public.my_firm())) with check (firm_id = (select public.my_firm()));

-- Push-Erinnerungen enthalten Strafen der Hauptfirma: nur deren Chef darf Geräte anmelden
drop policy "eigene abos anlegen" on public.push_subscriptions;
create policy "eigene abos anlegen" on public.push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_admin()));

alter table public.pin_attempts add column firm_id uuid references public.firms(id) on delete cascade;
update public.pin_attempts set firm_id = public.main_firm();
alter table public.pin_attempts alter column firm_id set not null;
create index pin_attempts_firm_at_idx on public.pin_attempts(firm_id, at);

alter table fuhrpark_private.bolt_config add column firm_id uuid references public.firms(id) on delete cascade;
update fuhrpark_private.bolt_config set firm_id = public.main_firm();
alter table fuhrpark_private.bolt_config drop constraint bolt_config_pkey, drop constraint bolt_config_id_check;
alter table fuhrpark_private.bolt_config alter column firm_id set not null, add primary key (firm_id),
  alter column id drop not null, alter column id drop default,
  add column secret_id uuid,
  alter column refresh_key set default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
comment on column fuhrpark_private.bolt_config.id is 'veraltet, nur für das Rückspielen';

-- ---------- Bolt-Konfiguration je Firma ----------
drop function public.bolt_cfg_get();
create function public.bolt_cfg_get(p_firm uuid default null) returns jsonb
language sql stable security definer set search_path to '' as $$
  select to_jsonb(c) - 'secret_id' || jsonb_build_object('client_secret',
      coalesce((select s.decrypted_secret from vault.decrypted_secrets s where s.id = c.secret_id), c.client_secret))
  from fuhrpark_private.bolt_config c where c.firm_id = coalesce(p_firm, public.main_firm())
$$;

drop function public.bolt_cfg_set(jsonb);
create function public.bolt_cfg_set(p jsonb, p_firm uuid default null) returns void
language plpgsql security definer set search_path to '' as $$
declare v_firm uuid := coalesce(p_firm, public.main_firm()); v_id uuid;
begin
  -- Secret verschlüsselt im Vault ablegen
  if nullif(p->>'client_secret', '') is not null then
    select secret_id into v_id from fuhrpark_private.bolt_config where firm_id = v_firm;
    if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
      perform vault.update_secret(v_id, p->>'client_secret');
    else
      v_id := vault.create_secret(p->>'client_secret', 'bolt_secret_' || gen_random_uuid()::text, 'Bolt Fleet API (Ziel)');
    end if;
    update fuhrpark_private.bolt_config set secret_id = v_id, client_secret = null where firm_id = v_firm;
  end if;
  update fuhrpark_private.bolt_config set
    client_id        = case when p ? 'client_id'        then p->>'client_id'                         else client_id end,
    company_id       = case when p ? 'company_id'       then (p->>'company_id')::bigint              else company_id end,
    company_name     = case when p ? 'company_name'     then p->>'company_name'                      else company_name end,
    access_token     = case when p ? 'access_token'     then p->>'access_token'                      else access_token end,
    token_expires_at = case when p ? 'token_expires_at' then (p->>'token_expires_at')::timestamptz   else token_expires_at end,
    online_cache     = case when p ? 'online_cache'     then p->'online_cache'                       else online_cache end,
    online_cached_at = case when p ? 'online_cached_at' then (p->>'online_cached_at')::timestamptz   else online_cached_at end,
    api_version      = case when p ? 'api_version'      then p->>'api_version'                       else api_version end,
    v1_states        = case when p ? 'v1_states'        then p->'v1_states'                          else v1_states end,
    v1_until         = case when p ? 'v1_until'         then (p->>'v1_until')::bigint                else v1_until end,
    names_cache      = case when p ? 'names_cache'      then p->'names_cache'                        else names_cache end,
    names_at         = case when p ? 'names_at'         then (p->>'names_at')::timestamptz           else names_at end,
    live             = case when p ? 'live'             then p->'live'                               else live end,
    live_at          = case when p ? 'live_at'          then (p->>'live_at')::timestamptz            else live_at end,
    updated_at = now()
  where firm_id = v_firm;
end $$;

drop function public.bolt_kick();
create function public.bolt_kick(p_firm uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare k text;
begin
  update fuhrpark_private.bolt_config set refresh_at = now()
    where firm_id = p_firm and client_id is not null and company_id is not null
      and (refresh_at is null or refresh_at < now() - interval '7 seconds')
      and (live_at is null or live_at < now() - interval '6 seconds')
    returning refresh_key into k;
  if k is not null then
    perform net.http_post(
      url := 'https://kckxddllyfuhzchdqxyx.supabase.co/functions/v1/bolt-ziel',
      body := jsonb_build_object('action', 'refresh', 'key', k, 'firm', p_firm),
      headers := '{"Content-Type":"application/json"}'::jsonb,
      timeout_milliseconds := 25000);
  end if;
end $$;

create or replace function public.bolt_live() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare c record; v_firm uuid := public.my_firm();
begin
  if v_firm is null then raise exception 'not_admin'; end if;
  perform public.bolt_kick(v_firm);
  select live, live_at into c from fuhrpark_private.bolt_config where firm_id = v_firm;
  return jsonb_build_object('at', c.live_at, 'drivers', case when jsonb_typeof(c.live) = 'array' then c.live else '[]'::jsonb end);
end $$;

create or replace function public.bolt_status() returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'configured', c.client_id is not null and (c.client_secret is not null or c.secret_id is not null) and c.company_id is not null,
    'client_id', c.client_id, 'company_id', c.company_id, 'company_name', c.company_name,
    'api_version', c.api_version, 'updated_at', c.updated_at)
  from fuhrpark_private.bolt_config c where c.firm_id = public.my_firm()
$$;

-- ---------- Uber-Verbindung je Kundenfirma ----------
create table fuhrpark_private.uber_firm (
  firm_id uuid primary key references public.firms(id) on delete cascade,
  org_id uuid not null,
  secret_id uuid not null,             -- Cookie, verschlüsselt im Vault
  consent_at timestamptz not null,     -- Chef hat den Hinweis zur inoffiziellen Verbindung bestätigt
  updated_at timestamptz not null default now()
);
alter table fuhrpark_private.uber_firm enable row level security;
revoke all on fuhrpark_private.uber_firm from public, anon, authenticated;

create function public.firm_uber_set(p_cookie text, p_org uuid, p_consent boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare v_firm uuid := public.my_firm(); v text := btrim(coalesce(p_cookie, '')); v_id uuid;
begin
  if v_firm is null or v_firm = public.main_firm() then raise exception 'not_admin'; end if;
  if p_consent is not true then raise exception 'uber_consent'; end if;
  if p_org is null then raise exception 'uber_org'; end if;
  v := regexp_replace(regexp_replace(v, '^cookie\s*:\s*', '', 'i'), '[\r\n]+', '', 'g');
  if length(v) < 20 or length(v) > 20000 then raise exception 'uber_cookie'; end if;
  select secret_id into v_id from fuhrpark_private.uber_firm where firm_id = v_firm;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, v);
  else
    v_id := vault.create_secret(v, 'uber_firm_' || gen_random_uuid()::text, 'Uber-Verbindung einer Kundenfirma');
  end if;
  insert into fuhrpark_private.uber_firm(firm_id, org_id, secret_id, consent_at) values (v_firm, p_org, v_id, now())
    on conflict (firm_id) do update set org_id = excluded.org_id, secret_id = excluded.secret_id, consent_at = now(), updated_at = now();
end $$;

create function public.firm_uber_delete() returns void
language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if public.my_firm() is null then raise exception 'not_admin'; end if;
  delete from fuhrpark_private.uber_firm where firm_id = public.my_firm() returning secret_id into v_id;
  delete from vault.secrets where id = v_id;
end $$;

create function public.firm_uber_status() returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('configured', u.firm_id is not null, 'org_id', u.org_id, 'updated_at', u.updated_at)
  from (select public.my_firm() as id) m left join fuhrpark_private.uber_firm u on u.firm_id = m.id where m.id is not null
$$;

-- Nur Edge Function Uber-Ziel: Verbindung genau dieser Firma. Kein Rückfall auf eine andere Firma.
create function public.uber_access(p_firm uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select case when f.is_main then jsonb_build_object('main', true,
      'cookie', (select nullif(c.cookie, '') from fuhrpark_private.uber_config c where c.id = 1),
      'org', (select value from public.app_secrets where key = 'uber_org_id'))
    else (select jsonb_build_object('main', false, 'cookie', s.decrypted_secret, 'org', u.org_id)
      from fuhrpark_private.uber_firm u join vault.decrypted_secrets s on s.id = u.secret_id where u.firm_id = f.id) end
  from public.firms f where f.id = p_firm and f.active
$$;

-- Fahrer-Sitzung samt Firma (für Uber-Ziel)
create function public.uber_session(p_token uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('name', d.name, 'firm', d.firm_id)
  from fuhrpark_private.ziel_sessions s join public.drivers d on d.id = s.driver_id join public.firms f on f.id = d.firm_id
  where s.token = p_token and s.last_seen > now() - interval '30 days' and d.active and f.active
$$;

create function public.firm_has_uber(p_firm uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.firms where id = p_firm and is_main) or exists (select 1 from fuhrpark_private.uber_firm where firm_id = p_firm)
$$;

-- ---------- PINs je Firma ----------
create or replace function public.drivers_with_pin() returns setof uuid
language sql stable security definer set search_path to '' as $$
  select dp.driver_id from public.driver_pins dp join public.drivers d on d.id = dp.driver_id where d.firm_id = public.my_firm()
$$;

create or replace function public.set_driver_pin(p_driver uuid, p_pin text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_firm uuid := public.my_firm();
begin
  if v_firm is null or not exists (select 1 from public.drivers where id = p_driver and firm_id = v_firm) then
    raise exception 'not_admin';
  end if;
  if p_pin is null or p_pin = '' then
    delete from public.driver_pins where driver_id = p_driver;
    delete from fuhrpark_private.ziel_sessions where driver_id = p_driver;
    return;
  end if;
  if p_pin !~ '^[0-9]{4,6}$' then raise exception 'pin_format'; end if;
  if exists (select 1 from public.driver_pins dp join public.drivers d on d.id = dp.driver_id
             where d.firm_id = v_firm and d.active and dp.driver_id <> p_driver and dp.pin_hash = extensions.crypt(p_pin, dp.pin_hash)) then
    raise exception 'pin_taken';
  end if;
  insert into public.driver_pins(driver_id, pin_hash)
    values (p_driver, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
    on conflict (driver_id) do update set pin_hash = excluded.pin_hash;
  delete from fuhrpark_private.ziel_sessions where driver_id = p_driver;
end $$;

-- Warnung nur für die Hauptfirma (deren Chef bekommt die Push-Nachricht)
create or replace function public.pin_alert_check() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare n15 int; nday int; locked boolean; last timestamptz; m uuid := public.main_firm();
begin
  select count(*) into n15 from public.pin_attempts where firm_id = m and at > now() - interval '15 minutes';
  select count(*) into nday from public.pin_attempts where firm_id = m;
  locked := (select count(*) from public.pin_attempts where firm_id = m and at > now() - interval '1 hour') >= 10 or nday >= 30;
  if n15 < 5 and not locked then return jsonb_build_object('send', false); end if;
  select last_sent into last from fuhrpark_private.security_alerts where key = 'pin';
  if last is not null and last > now() - interval '2 hours' then return jsonb_build_object('send', false); end if;
  insert into fuhrpark_private.security_alerts(key, last_sent) values ('pin', now())
    on conflict (key) do update set last_sent = now();
  return jsonb_build_object('send', true, 'recent', n15, 'today', nday, 'locked', locked);
end $$;

-- ---------- Fahrer-App ----------
drop function public.ziel_login(text);
create function public.ziel_login(p_pin text, p_code text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_drv record; v_tok uuid; v_now timestamptz := now(); f record;
begin
  -- ohne Firmencode = Hauptfirma (bisheriger Link)
  if nullif(btrim(coalesce(p_code, '')), '') is null then
    select id, name, active into f from public.firms where is_main;
  else
    select id, name, active into f from public.firms where code = upper(btrim(p_code));
  end if;
  if not found then return jsonb_build_object('error', 'firm'); end if;
  if not f.active then return jsonb_build_object('error', 'inactive'); end if;
  delete from public.pin_attempts where at < v_now - interval '1 day';
  if (select count(*) from public.pin_attempts where firm_id = f.id and at > v_now - interval '1 hour') >= 10
     or (select count(*) from public.pin_attempts where firm_id = f.id) >= 30 then
    return jsonb_build_object('error', 'locked');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$' then
    insert into public.pin_attempts(firm_id) values (f.id);
    return jsonb_build_object('error', 'unknown');
  end if;
  select d.id, d.name, d.bolt_driver_uuid into v_drv from public.drivers d join public.driver_pins dp on dp.driver_id = d.id
    where d.firm_id = f.id and d.active and dp.pin_hash = extensions.crypt(p_pin, dp.pin_hash) limit 1;
  if not found then
    insert into public.pin_attempts(firm_id) values (f.id);
    return jsonb_build_object('error', 'unknown');
  end if;
  delete from fuhrpark_private.ziel_sessions where last_seen < v_now - interval '30 days';
  insert into fuhrpark_private.ziel_sessions(driver_id) values (v_drv.id) returning token into v_tok;
  return jsonb_build_object('token', v_tok, 'name', v_drv.name, 'linked', v_drv.bolt_driver_uuid is not null, 'firm', f.name);
end $$;

-- Nur Fahrer der Hauptfirma: schützt die alte Uber-Ziel-Version, die immer den Uber-Zugang der Hauptfirma benutzt.
-- Die neue Version verwendet uber_session (mit Firma).
create or replace function public.ziel_session(p_token uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v record;
begin
  select s.token, s.last_seen, d.id, d.name, d.bolt_driver_uuid, d.active into v
    from fuhrpark_private.ziel_sessions s join public.drivers d on d.id = s.driver_id
    where s.token = p_token and s.last_seen > now() - interval '30 days' and d.firm_id = public.main_firm();
  if not found or not v.active then return null; end if;
  if v.last_seen < now() - interval '5 minutes' then
    update fuhrpark_private.ziel_sessions set last_seen = now() where token = p_token;
  end if;
  return jsonb_build_object('driver_id', v.id, 'name', v.name, 'bolt_uuid', v.bolt_driver_uuid);
end $$;

create or replace function public.ziel_poll(p_token uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare s record; c record; me jsonb; v_uber boolean;
begin
  select ss.last_seen, d.name, d.bolt_driver_uuid, d.active, d.firm_id, f.active as firm_active into s
    from fuhrpark_private.ziel_sessions ss join public.drivers d on d.id = ss.driver_id join public.firms f on f.id = d.firm_id
    where ss.token = p_token and ss.last_seen > now() - interval '30 days';
  if not found or not s.active then return jsonb_build_object('error', 'session'); end if;
  if not s.firm_active then return jsonb_build_object('error', 'inactive', 'name', s.name); end if;
  if s.last_seen < now() - interval '5 minutes' then
    update fuhrpark_private.ziel_sessions set last_seen = now() where token = p_token;
  end if;
  v_uber := public.firm_has_uber(s.firm_id);
  if s.bolt_driver_uuid is null then return jsonb_build_object('error', 'not_linked', 'name', s.name, 'uber', v_uber); end if;
  perform public.bolt_kick(s.firm_id);
  select client_id, company_id, live, live_at, api_version into c from fuhrpark_private.bolt_config where firm_id = s.firm_id;
  if c.client_id is null or c.company_id is null then return jsonb_build_object('error', 'not_configured', 'name', s.name, 'uber', v_uber); end if;
  select e into me from jsonb_array_elements(case when jsonb_typeof(c.live) = 'array' then c.live else '[]'::jsonb end) e
    where e->>'uuid' = s.bolt_driver_uuid::text limit 1;
  return jsonb_build_object('name', s.name, 'at', c.live_at, 'stale', c.live_at is null or c.live_at < now() - interval '40 seconds',
    'online', me is not null, 'state', me->>'state', 'order', me->'order', 'api', c.api_version, 'uber', v_uber);
end $$;

-- ---------- Chef einer Firma ----------
create function public.firm_me() returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'code', f.code, 'active', f.active, 'is_main', f.is_main,
    'platform_admin', public.is_platform_admin())
  from public.admins a join public.firms f on f.id = a.firm_id where a.user_id = (select auth.uid())
$$;

create function public.firm_rename(p_name text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if public.my_firm() is null then raise exception 'not_admin'; end if;
  update public.firms set name = btrim(p_name) where id = public.my_firm();
end $$;

-- Einladung prüfen / einlösen (nur Edge Function firma-konto). Ein Konto gehört zu genau einer Firma.
create function public.firm_invite_info(p_token text, p_email text default null) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('firm', f.id, 'name', f.name,
    'user_id', (select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1),
    'user_firm', (select a.firm_id from auth.users u join public.admins a on a.user_id = u.id where lower(u.email) = lower(btrim(p_email)) limit 1))
  from fuhrpark_private.firm_invites i join public.firms f on f.id = i.firm_id
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and i.used_at is null and i.expires_at > now() and f.active and not f.is_main
$$;

create function public.firm_invite_use(p_token text, p_user uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare v_firm uuid;
begin
  update fuhrpark_private.firm_invites i set used_at = now(), used_by = p_user
    from public.firms f
    where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and i.used_at is null and i.expires_at > now() and f.id = i.firm_id and f.active and not f.is_main
    returning i.firm_id into v_firm;
  if v_firm is null then return false; end if;
  insert into public.admins(user_id, firm_id) values (p_user, v_firm) on conflict (user_id) do nothing;
  if not exists (select 1 from public.admins where user_id = p_user and firm_id = v_firm) then raise exception 'other_firm'; end if;
  return true;
end $$;

-- ---------- Betreiber: Firmen verwalten ----------
create function public.platform_firms() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'code', f.code, 'active', f.active, 'is_main', f.is_main, 'note', f.note, 'created_at', f.created_at,
      'chefs', (select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) from public.admins a join auth.users u on u.id = a.user_id where a.firm_id = f.id),
      'invite_until', (select max(i.expires_at) from fuhrpark_private.firm_invites i where i.firm_id = f.id and i.used_at is null and i.expires_at > now()),
      'drivers', (select count(*) from public.drivers d where d.firm_id = f.id and d.active),
      'pins', (select count(*) from public.driver_pins p join public.drivers d on d.id = p.driver_id where d.firm_id = f.id and d.active),
      'last_seen', (select max(s.last_seen) from fuhrpark_private.ziel_sessions s join public.drivers d on d.id = s.driver_id where d.firm_id = f.id),
      'uber', public.firm_has_uber(f.id), 'bolt', b.client_id is not null and b.company_id is not null, 'bolt_name', b.company_name)
      order by f.is_main desc, f.active desc, lower(f.name))
    from public.firms f left join fuhrpark_private.bolt_config b on b.firm_id = f.id), '[]'::jsonb);
end $$;

-- Neuer Einladungslink; ältere offene Links dieser Firma werden ungültig
create function public.platform_firm_invite(p_firm uuid) returns text
language plpgsql security definer set search_path to '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  if not exists (select 1 from public.firms where id = p_firm and not is_main) then raise exception 'firm_not_found'; end if;
  delete from fuhrpark_private.firm_invites where firm_id = p_firm and used_at is null;
  insert into fuhrpark_private.firm_invites(token_hash, firm_id) values (encode(extensions.digest(t, 'sha256'), 'hex'), p_firm);
  return t;
end $$;

create function public.platform_firm_create(p_name text, p_note text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  insert into public.firms(name, code, note) values (btrim(p_name), fuhrpark_private.new_firm_code(), nullif(btrim(p_note), '')) returning id into v_id;
  insert into fuhrpark_private.bolt_config(firm_id) values (v_id);
  return jsonb_build_object('id', v_id, 'invite', public.platform_firm_invite(v_id));
end $$;

create function public.platform_firm_update(p_firm uuid, p_name text, p_note text, p_active boolean) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  if exists (select 1 from public.firms where id = p_firm and is_main) and not p_active then raise exception 'main_firm'; end if;
  update public.firms set name = btrim(p_name), note = nullif(btrim(p_note), ''), active = p_active where id = p_firm;
  if not found then raise exception 'firm_not_found'; end if;
end $$;

-- ---------- Rechte ----------
revoke execute on function fuhrpark_private.new_firm_code() from public, anon, authenticated;
revoke execute on function public.main_firm(), public.my_firm(), public.is_admin(), public.is_platform_admin(), public.claim_admin(),
  public.bolt_cfg_get(uuid), public.bolt_cfg_set(jsonb, uuid), public.bolt_kick(uuid), public.bolt_live(), public.bolt_status(),
  public.drivers_with_pin(), public.set_driver_pin(uuid, text), public.pin_alert_check(),
  public.ziel_login(text, text), public.ziel_session(uuid), public.firm_invite_info(text, text), public.firm_invite_use(text, uuid), public.firm_uber_set(text, uuid, boolean), public.firm_uber_delete(), public.firm_uber_status(), public.uber_access(uuid), public.uber_session(uuid), public.firm_has_uber(uuid), public.firm_me(), public.firm_rename(text),
  public.platform_firms(), public.platform_firm_invite(uuid), public.platform_firm_create(text, text),
  public.platform_firm_update(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.my_firm(), public.is_admin(), public.is_platform_admin(), public.claim_admin(), public.bolt_live(), public.bolt_status(),
  public.drivers_with_pin(), public.set_driver_pin(uuid, text), public.firm_uber_set(text, uuid, boolean), public.firm_uber_delete(), public.firm_uber_status(), public.firm_me(), public.firm_rename(text),
  public.platform_firms(), public.platform_firm_invite(uuid), public.platform_firm_create(text, text),
  public.platform_firm_update(uuid, text, text, boolean) to authenticated;
grant execute on function public.main_firm(), public.my_firm(), public.is_admin(), public.bolt_cfg_get(uuid), public.bolt_cfg_set(jsonb, uuid),
  public.ziel_login(text, text), public.ziel_session(uuid), public.firm_invite_info(text, text), public.firm_invite_use(text, uuid), public.uber_access(uuid), public.uber_session(uuid), public.pin_alert_check() to service_role;

