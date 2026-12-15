-- (bereits angewendet) Floot-Archiv: fuhrpark_private.floot_archiv + floot_archiv_import (einmaliger Import am 15.12.2026, 34 Berichte)
create table if not exists fuhrpark_private.floot_archiv (
  kind text not null, provider text not null, week date not null, payload jsonb not null,
  imported_at timestamptz not null default now(), primary key (kind, provider, week)
);
revoke all on fuhrpark_private.floot_archiv from public, anon, authenticated;

-- Chef liest das Archiv einer Woche: {fleet: {uber,bolt,40100,mypos}, mypos_weekly: {...}}
create or replace function public.floot_archiv_week(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object(
    'fleet', coalesce((select jsonb_object_agg(a.provider, a.payload) from fuhrpark_private.floot_archiv a where a.week = p_week and a.kind = 'fleet'), '{}'::jsonb),
    'mypos_weekly', (select a.payload from fuhrpark_private.floot_archiv a where a.week = p_week and a.kind = 'mypos_weekly')) end
$$;
revoke execute on function public.floot_archiv_week(date) from public, anon, authenticated;
grant execute on function public.floot_archiv_week(date) to authenticated;

-- myPOS: Zugang (Secret im Vault) und Wochenbericht
create table if not exists fuhrpark_private.mypos_config (
  id int primary key default 1 check (id = 1),
  client_id text, secret_id uuid, updated_at timestamptz, last_ok timestamptz, last_error text
);
insert into fuhrpark_private.mypos_config(id) values (1) on conflict do nothing;
create table if not exists fuhrpark_private.mypos_woche (
  week date primary key, final boolean not null default false, fetched_at timestamptz not null default now(), report jsonb not null
);
revoke all on fuhrpark_private.mypos_config, fuhrpark_private.mypos_woche from public, anon, authenticated;

create or replace function public.mypos_set(p_client_id text, p_secret text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_cid text := btrim(coalesce(p_client_id, '')); v_sec text := btrim(coalesce(p_secret, ''));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if v_cid = '' or v_sec = '' then raise exception 'Client-ID und Client-Secret eingeben'; end if;
  select secret_id into v_id from fuhrpark_private.mypos_config where id = 1;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, v_sec);
  else
    v_id := vault.create_secret(v_sec, 'mypos_secret_' || gen_random_uuid()::text, 'myPOS API (Abrechnung)');
  end if;
  update fuhrpark_private.mypos_config set client_id = v_cid, secret_id = v_id, updated_at = now(), last_error = null where id = 1;
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;
create or replace function public.mypos_status()
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object('configured', c.secret_id is not null, 'client_id', c.client_id,
    'updated_at', c.updated_at, 'last_ok', c.last_ok, 'last_error', c.last_error) end
  from fuhrpark_private.mypos_config c where id = 1
$$;
create or replace function public.mypos_cfg_get()
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('client_id', c.client_id, 'client_secret', s.decrypted_secret)
  from fuhrpark_private.mypos_config c join vault.decrypted_secrets s on s.id = c.secret_id where c.id = 1
$$;
create or replace function public.mypos_report(p_ok boolean, p_error text)
returns void language sql security definer set search_path to '' as $$
  update fuhrpark_private.mypos_config set last_ok = case when p_ok then now() else last_ok end,
    last_error = case when p_ok then null else left(p_error, 300) end where id = 1
$$;
create or replace function public.mypos_woche_get(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('final', w.final, 'fetched_at', w.fetched_at, 'report', w.report) from fuhrpark_private.mypos_woche w where w.week = p_week
$$;
create or replace function public.mypos_woche_save(p_week date, p_final boolean, p_report jsonb)
returns void language sql security definer set search_path to '' as $$
  insert into fuhrpark_private.mypos_woche (week, final, fetched_at, report) values (p_week, p_final, now(), p_report)
  on conflict (week) do update set final = excluded.final, fetched_at = excluded.fetched_at, report = excluded.report
$$;
revoke execute on function public.mypos_set(text, text), public.mypos_status(), public.mypos_cfg_get(), public.mypos_report(boolean, text),
  public.mypos_woche_get(date), public.mypos_woche_save(date, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.mypos_set(text, text), public.mypos_status() to authenticated;
grant execute on function public.mypos_cfg_get(), public.mypos_report(boolean, text), public.mypos_woche_get(date),
  public.mypos_woche_save(date, boolean, jsonb) to service_role;
