-- Bolt-Ziel: Fahrer sehen das Ziel des aktuellen Bolt-Auftrags (über die Bolt Fleet API)

alter table public.drivers add column if not exists bolt_driver_uuid uuid;
create unique index if not exists drivers_bolt_driver_uuid_uq on public.drivers(bolt_driver_uuid) where bolt_driver_uuid is not null;

-- Zugangsdaten + Token-/Daten-Cache (nur für die Edge Function, nie für den Browser)
create table if not exists fuhrpark_private.bolt_config (
  id int primary key default 1 check (id = 1),
  client_id text,
  client_secret text,
  company_id bigint,
  company_name text,
  access_token text,
  token_expires_at timestamptz,
  online_cache jsonb,
  online_cached_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into fuhrpark_private.bolt_config(id) values (1) on conflict do nothing;

-- Anmeldungen in der Fahrer-App (nach PIN)
create table if not exists fuhrpark_private.ziel_sessions (
  token uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

revoke all on fuhrpark_private.bolt_config, fuhrpark_private.ziel_sessions from public, anon, authenticated;

-- Konfiguration lesen/schreiben (nur service_role)
create or replace function public.bolt_cfg_get()
returns jsonb language sql stable security definer set search_path to '' as $$
  select to_jsonb(c) from fuhrpark_private.bolt_config c where id = 1
$$;

create or replace function public.bolt_cfg_set(p jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
  update fuhrpark_private.bolt_config set
    client_id        = case when p ? 'client_id'        then p->>'client_id'                         else client_id end,
    client_secret    = case when p ? 'client_secret'    then p->>'client_secret'                     else client_secret end,
    company_id       = case when p ? 'company_id'       then (p->>'company_id')::bigint              else company_id end,
    company_name     = case when p ? 'company_name'     then p->>'company_name'                      else company_name end,
    access_token     = case when p ? 'access_token'     then p->>'access_token'                      else access_token end,
    token_expires_at = case when p ? 'token_expires_at' then (p->>'token_expires_at')::timestamptz   else token_expires_at end,
    online_cache     = case when p ? 'online_cache'     then p->'online_cache'                       else online_cache end,
    online_cached_at = case when p ? 'online_cached_at' then (p->>'online_cached_at')::timestamptz   else online_cached_at end,
    updated_at = now()
  where id = 1;
end $$;

-- PIN-Anmeldung der Fahrer-App (gleiche PIN-Tabelle und Sperre wie die Stempeluhr)
create or replace function public.ziel_login(p_pin text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_drv record; v_tok uuid; v_now timestamptz := now();
begin
  delete from public.pin_attempts where at < v_now - interval '1 day';
  if (select count(*) from public.pin_attempts where at > v_now - interval '10 minutes') >= 15 then
    return jsonb_build_object('error', 'locked');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$' then
    insert into public.pin_attempts default values;
    return jsonb_build_object('error', 'unknown');
  end if;
  select d.id, d.name, d.bolt_driver_uuid into v_drv from public.drivers d join public.driver_pins dp on dp.driver_id = d.id
    where d.active and dp.pin_hash = extensions.crypt(p_pin, dp.pin_hash) limit 1;
  if not found then
    insert into public.pin_attempts default values;
    return jsonb_build_object('error', 'unknown');
  end if;
  delete from fuhrpark_private.ziel_sessions where last_seen < v_now - interval '30 days';
  insert into fuhrpark_private.ziel_sessions(driver_id) values (v_drv.id) returning token into v_tok;
  return jsonb_build_object('token', v_tok, 'name', v_drv.name, 'linked', v_drv.bolt_driver_uuid is not null);
end $$;

create or replace function public.ziel_session(p_token uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v record;
begin
  select s.token, s.last_seen, d.id, d.name, d.bolt_driver_uuid, d.active into v
    from fuhrpark_private.ziel_sessions s join public.drivers d on d.id = s.driver_id
    where s.token = p_token and s.last_seen > now() - interval '30 days';
  if not found or not v.active then return null; end if;
  if v.last_seen < now() - interval '5 minutes' then
    update fuhrpark_private.ziel_sessions set last_seen = now() where token = p_token;
  end if;
  return jsonb_build_object('driver_id', v.id, 'name', v.name, 'bolt_uuid', v.bolt_driver_uuid);
end $$;

create or replace function public.ziel_logout(p_token uuid)
returns void language sql security definer set search_path to '' as $$
  delete from fuhrpark_private.ziel_sessions where token = p_token
$$;

-- Für die Fuhrpark-App: Status ohne Geheimnisse
create or replace function public.bolt_status()
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object(
    'configured', c.client_id is not null and c.client_secret is not null,
    'client_id', c.client_id,
    'company_id', c.company_id,
    'company_name', c.company_name,
    'updated_at', c.updated_at) end
  from fuhrpark_private.bolt_config c where id = 1
$$;

revoke execute on function public.bolt_cfg_get(), public.bolt_cfg_set(jsonb), public.ziel_login(text),
  public.ziel_session(uuid), public.ziel_logout(uuid) from public, anon, authenticated;
grant execute on function public.bolt_cfg_get(), public.bolt_cfg_set(jsonb), public.ziel_login(text),
  public.ziel_session(uuid), public.ziel_logout(uuid) to service_role;
revoke execute on function public.bolt_status() from public, anon;
grant execute on function public.bolt_status() to authenticated;
