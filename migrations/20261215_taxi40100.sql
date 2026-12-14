-- Taxi 40100: Zugangsdaten (Passwort verschlüsselt im Supabase Vault) und Wochenwerte pro Fahrzeug
create table if not exists fuhrpark_private.t40100_config (
  id int primary key default 1 check (id = 1),
  login text,
  secret_id uuid,
  updated_at timestamptz,
  last_ok timestamptz,
  last_error text
);
insert into fuhrpark_private.t40100_config(id) values (1) on conflict do nothing;

create table if not exists fuhrpark_private.t40100_woche (
  week date not null,
  fahrzeug text not null,
  card_count int not null default 0,
  card_cents bigint not null default 0,
  invoice_count int not null default 0,
  invoice_cents bigint not null default 0,
  primary key (week, fahrzeug)
);
create table if not exists fuhrpark_private.t40100_stand (
  week date primary key,
  final boolean not null default false,
  fetched_at timestamptz not null default now(),
  note text
);
revoke all on fuhrpark_private.t40100_config, fuhrpark_private.t40100_woche, fuhrpark_private.t40100_stand from public, anon, authenticated;

-- Chef speichert Loginname + Losungswort (Passwort landet nur im Vault)
create or replace function public.t40100_set(p_login text, p_password text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_login text := btrim(coalesce(p_login, '')); v_id uuid; v_secret text;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if v_login = '' or coalesce(p_password, '') = '' then raise exception 'Loginname und Losungswort eingeben'; end if;
  v_secret := jsonb_build_object('login', v_login, 'password', p_password)::text;
  select secret_id into v_id from fuhrpark_private.t40100_config where id = 1;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, v_secret);
  else
    v_id := vault.create_secret(v_secret, 'taxi40100_login_' || gen_random_uuid()::text, 'Taxi 40100 Unternehmerportal');
  end if;
  update fuhrpark_private.t40100_config set login = v_login, secret_id = v_id, updated_at = now(), last_error = null where id = 1;
  return jsonb_build_object('ok', true, 'updated_at', now());
end $$;

-- Chef sieht Status (nie das Passwort)
create or replace function public.t40100_status()
returns jsonb language sql stable security definer set search_path to '' as $$
  select case when public.is_admin() then jsonb_build_object(
    'configured', c.secret_id is not null, 'login', c.login, 'updated_at', c.updated_at,
    'last_ok', c.last_ok, 'last_error', c.last_error) end
  from fuhrpark_private.t40100_config c where id = 1
$$;

-- Nur Edge Function: Zugangsdaten lesen, Ergebnis melden
create or replace function public.t40100_cfg_get()
returns jsonb language sql stable security definer set search_path to '' as $$
  select s.decrypted_secret::jsonb from fuhrpark_private.t40100_config c
  join vault.decrypted_secrets s on s.id = c.secret_id where c.id = 1
$$;
create or replace function public.t40100_report(p_ok boolean, p_error text)
returns void language sql security definer set search_path to '' as $$
  update fuhrpark_private.t40100_config set
    last_ok = case when p_ok then now() else last_ok end,
    last_error = case when p_ok then null else left(p_error, 300) end
  where id = 1
$$;

create or replace function public.t40100_get(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('final', s.final, 'fetched_at', s.fetched_at, 'note', s.note,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('name', w.fahrzeug,
        'counts', jsonb_build_object('card', w.card_count, 'invoice', w.invoice_count),
        'values', jsonb_build_object('card', w.card_cents, 'invoice', w.invoice_cents))
      order by length(w.fahrzeug), w.fahrzeug) from fuhrpark_private.t40100_woche w where w.week = p_week), '[]'::jsonb))
  from fuhrpark_private.t40100_stand s where s.week = p_week
$$;

create or replace function public.t40100_save(p_week date, p_final boolean, p_rows jsonb, p_note text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from fuhrpark_private.t40100_woche where week = p_week;
  insert into fuhrpark_private.t40100_woche (week, fahrzeug, card_count, card_cents, invoice_count, invoice_cents)
  select p_week, r->>'name', (r->'counts'->>'card')::int, (r->'values'->>'card')::bigint,
         (r->'counts'->>'invoice')::int, (r->'values'->>'invoice')::bigint
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  insert into fuhrpark_private.t40100_stand (week, final, fetched_at, note) values (p_week, p_final, now(), p_note)
  on conflict (week) do update set final = excluded.final, fetched_at = excluded.fetched_at, note = excluded.note;
end $$;

revoke execute on function public.t40100_set(text, text), public.t40100_status(), public.t40100_cfg_get(),
  public.t40100_report(boolean, text), public.t40100_get(date), public.t40100_save(date, boolean, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.t40100_set(text, text), public.t40100_status() to authenticated;
grant execute on function public.t40100_cfg_get(), public.t40100_report(boolean, text), public.t40100_get(date),
  public.t40100_save(date, boolean, jsonb, text) to service_role;
