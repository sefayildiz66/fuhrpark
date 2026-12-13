-- Uber-Ziel: Cookie kann der Chef in der Fuhrpark-App einfügen (statt Supabase-Secret UBER_COOKIE)
create table if not exists fuhrpark_private.uber_config (
  id int primary key default 1 check (id = 1),
  cookie text,
  updated_at timestamptz not null default now()
);
insert into fuhrpark_private.uber_config(id) values (1) on conflict do nothing;
revoke all on fuhrpark_private.uber_config from public, anon, authenticated;

-- Nur die Edge Function (service_role) liest das Cookie
create or replace function public.uber_cfg_get()
returns text language sql stable security definer set search_path to '' as $$
  select nullif(cookie, '') from fuhrpark_private.uber_config where id = 1
$$;

-- Chef speichert ein neues Cookie
create or replace function public.uber_cookie_set(p_cookie text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v text := btrim(coalesce(p_cookie, ''));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  v := regexp_replace(v, '^cookie\s*:\s*', '', 'i');
  v := regexp_replace(v, '[\r\n]+', '', 'g');
  if length(v) < 20 then raise exception 'Cookie ist zu kurz – bitte den ganzen Wert kopieren'; end if;
  update fuhrpark_private.uber_config set cookie = v, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;

-- Chef sieht, ob/wann ein Cookie gespeichert wurde (nicht das Cookie selbst)
create or replace function public.uber_status()
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object(
    'configured', c.cookie is not null and c.cookie <> '',
    'updated_at', c.updated_at) end
  from fuhrpark_private.uber_config c where id = 1
$$;

revoke execute on function public.uber_cfg_get(), public.uber_cookie_set(text), public.uber_status() from public, anon, authenticated;
grant execute on function public.uber_cfg_get() to service_role;
grant execute on function public.uber_cookie_set(text), public.uber_status() to authenticated;

-- Nachtrag (Migration uber_cookie_revert): altes Cookie merken und bei ungültigem neuen Cookie zurückholen
alter table fuhrpark_private.uber_config add column if not exists prev_cookie text;

create or replace function public.uber_cookie_set(p_cookie text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v text := btrim(coalesce(p_cookie, ''));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  v := regexp_replace(v, '^cookie\s*:\s*', '', 'i');
  v := regexp_replace(v, '[\r\n]+', '', 'g');
  if length(v) < 20 then raise exception 'Cookie ist zu kurz – bitte den ganzen Wert kopieren'; end if;
  update fuhrpark_private.uber_config set prev_cookie = cookie, cookie = v, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;

create or replace function public.uber_cookie_revert()
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  update fuhrpark_private.uber_config set cookie = prev_cookie, prev_cookie = null, updated_at = now() where id = 1;
end $$;

revoke execute on function public.uber_cookie_set(text), public.uber_cookie_revert() from public, anon, authenticated;
grant execute on function public.uber_cookie_set(text), public.uber_cookie_revert() to authenticated;

-- Nachtrag (Migration uber_cookie_watch): Überwachung alle 10 Minuten, Push bei Ablauf
-- Spalten ok_since, failed_at, alerted_at, last_check_at, last_lifetime_sec in fuhrpark_private.uber_config
-- public.uber_watch_report(p_state text) -> { send, failed_at, lifetime_sec } (nur service_role)
--   'ok'   : ok_since setzen, Fehlerstatus löschen
--   'auth' : failed_at setzen, Haltedauer merken, Push höchstens alle 6 Stunden
-- uber_cookie_set setzt die Überwachung zurück; uber_status liefert zusätzlich ok_since, failed_at, last_check_at, last_lifetime_sec
-- Cron-Job 'uber-cookie-check' (*/10 * * * *): POST fristen-push mit {"mode":"uber"} und x-cron-secret
