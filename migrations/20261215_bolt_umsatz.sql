-- Bolt-Abrechnung über den alten Bolt-Schlüssel (Fleet API v1, getFleetOrders mit net_earnings).
-- Client-Secret verschlüsselt im Supabase Vault. Pro Woche und Fahrer nur Netto und bar kassiert.
create table if not exists fuhrpark_private.bolt_v1_config (
  id int primary key default 1 check (id = 1),
  client_id text,
  secret_id uuid,
  updated_at timestamptz,
  last_ok timestamptz,
  last_error text
);
insert into fuhrpark_private.bolt_v1_config(id) values (1) on conflict do nothing;

create table if not exists fuhrpark_private.bolt_umsatz_woche (
  week date not null,
  driver_key text not null,
  name text not null,
  net_cents bigint not null,
  cash_cents bigint not null,
  primary key (week, driver_key)
);
create table if not exists fuhrpark_private.bolt_umsatz_stand (
  week date primary key,
  final boolean not null default false,
  fetched_at timestamptz not null default now()
);
revoke all on fuhrpark_private.bolt_v1_config, fuhrpark_private.bolt_umsatz_woche, fuhrpark_private.bolt_umsatz_stand from public, anon, authenticated;

create or replace function public.bolt_v1_set(p_client_id text, p_secret text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_cid text := btrim(coalesce(p_client_id, '')); v_sec text := btrim(coalesce(p_secret, ''));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if v_cid = '' or v_sec = '' then raise exception 'Client-ID und Client-Secret eingeben'; end if;
  select secret_id into v_id from fuhrpark_private.bolt_v1_config where id = 1;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, v_sec);
  else
    v_id := vault.create_secret(v_sec, 'bolt_v1_secret_' || gen_random_uuid()::text, 'Bolt Fleet API v1 (Abrechnung)');
  end if;
  update fuhrpark_private.bolt_v1_config set client_id = v_cid, secret_id = v_id, updated_at = now(), last_error = null where id = 1;
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;

create or replace function public.bolt_v1_status()
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object(
    'configured', c.secret_id is not null, 'client_id', c.client_id, 'updated_at', c.updated_at,
    'last_ok', c.last_ok, 'last_error', c.last_error) end
  from fuhrpark_private.bolt_v1_config c where id = 1
$$;

create or replace function public.bolt_v1_cfg_get()
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('client_id', c.client_id, 'client_secret', s.decrypted_secret)
  from fuhrpark_private.bolt_v1_config c join vault.decrypted_secrets s on s.id = c.secret_id where c.id = 1
$$;
create or replace function public.bolt_v1_report(p_ok boolean, p_error text)
returns void language sql security definer set search_path to '' as $$
  update fuhrpark_private.bolt_v1_config set
    last_ok = case when p_ok then now() else last_ok end,
    last_error = case when p_ok then null else left(p_error, 300) end
  where id = 1
$$;

create or replace function public.bolt_umsatz_get(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('final', s.final, 'fetched_at', s.fetched_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('name', w.name,
        'values', jsonb_build_object('net', w.net_cents, 'cash', w.cash_cents, 'remaining', w.net_cents - w.cash_cents))
      order by w.net_cents desc) from fuhrpark_private.bolt_umsatz_woche w where w.week = p_week), '[]'::jsonb))
  from fuhrpark_private.bolt_umsatz_stand s where s.week = p_week
$$;

create or replace function public.bolt_umsatz_save(p_week date, p_final boolean, p_rows jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from fuhrpark_private.bolt_umsatz_woche where week = p_week;
  insert into fuhrpark_private.bolt_umsatz_woche (week, driver_key, name, net_cents, cash_cents)
  select p_week, r->>'key', r->>'name', (r->'values'->>'net')::bigint, (r->'values'->>'cash')::bigint
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  insert into fuhrpark_private.bolt_umsatz_stand (week, final, fetched_at) values (p_week, p_final, now())
  on conflict (week) do update set final = excluded.final, fetched_at = excluded.fetched_at;
end $$;

revoke execute on function public.bolt_v1_set(text, text), public.bolt_v1_status(), public.bolt_v1_cfg_get(),
  public.bolt_v1_report(boolean, text), public.bolt_umsatz_get(date), public.bolt_umsatz_save(date, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.bolt_v1_set(text, text), public.bolt_v1_status() to authenticated;
grant execute on function public.bolt_v1_cfg_get(), public.bolt_v1_report(boolean, text), public.bolt_umsatz_get(date),
  public.bolt_umsatz_save(date, boolean, jsonb) to service_role;
