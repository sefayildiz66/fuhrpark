-- Abrechnung für Kundenfirmen (Zielradar), einzeln vom Betreiber freigeschaltet.
-- Regeln, Einträge, Zuordnung und erledigte Wochen: vorhandene abr_-Tabellen (jede Firma sieht nur ihre eigenen Daten).
-- Neu: Schalter je Firma und gespeicherte Wochensummen. Die Abrechnung von YILDIZ bleibt unverändert.
-- Rückgängig: siehe rollback/20261224_firma_abrechnung_rollback.sql
set local lock_timeout = '5s';
alter table public.firms add column abrechnung boolean not null default false;

create table fuhrpark_private.abr_umsatz (
  firm_id uuid not null references public.firms(id) on delete cascade,
  quelle text not null check (quelle in ('uber','bolt')),
  week date not null check (extract(isodow from week) = 1),
  final boolean not null default false,
  fetched_at timestamptz not null default now(),
  rows jsonb not null check (jsonb_typeof(rows) = 'array'),
  primary key (firm_id, week, quelle)
);
alter table fuhrpark_private.abr_umsatz enable row level security;
revoke all on fuhrpark_private.abr_umsatz from public, anon, authenticated;

-- Eigene Firma, wenn die Abrechnung freigeschaltet ist, sonst NULL
create function public.my_firm_abrechnung() returns uuid language sql stable security definer set search_path to '' as $$
  select f.id from public.firms f where f.id = public.my_firm() and f.abrechnung
$$;
create function public.abr_umsatz_get(p_firm uuid, p_week date) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_object_agg(u.quelle, jsonb_build_object('rows', u.rows, 'final', u.final, 'fetched_at', u.fetched_at)), '{}')
  from fuhrpark_private.abr_umsatz u where u.firm_id = p_firm and u.week = p_week
$$;
create function public.abr_umsatz_save(p_firm uuid, p_quelle text, p_week date, p_final boolean, p_rows jsonb) returns void language sql security definer set search_path to '' as $$
  insert into fuhrpark_private.abr_umsatz (firm_id, quelle, week, final, rows) values (p_firm, p_quelle, p_week, p_final, p_rows)
  on conflict (firm_id, week, quelle) do update set final = excluded.final, rows = excluded.rows, fetched_at = now()
$$;
create function public.platform_firm_abrechnung(p_firm uuid, p_an boolean) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  update public.firms set abrechnung = p_an where id = p_firm and not is_main;
  if not found then raise exception 'firm_not_found'; end if;
end $$;
revoke execute on function public.my_firm_abrechnung(), public.abr_umsatz_get(uuid, date), public.abr_umsatz_save(uuid, text, date, boolean, jsonb), public.platform_firm_abrechnung(uuid, boolean) from public, anon, authenticated;
grant execute on function public.my_firm_abrechnung(), public.platform_firm_abrechnung(uuid, boolean) to authenticated;
grant execute on function public.abr_umsatz_get(uuid, date), public.abr_umsatz_save(uuid, text, date, boolean, jsonb) to service_role;

-- Maut kann beim Prozent mitzählen oder nicht
alter table fuhrpark_private.abr_regel drop constraint abr_regel_quellen_check;
alter table fuhrpark_private.abr_regel add constraint abr_regel_quellen_check check (quellen <@ array['uber','bolt','40100','mypos','pauschal','maut']);

create or replace function public.firm_me() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'code', f.code, 'active', f.active, 'is_main', f.is_main, 'abrechnung', f.abrechnung,
    'platform_admin', public.is_platform_admin())
  from public.admins a join public.firms f on f.id = a.firm_id where a.user_id = (select auth.uid())
$$;
create or replace function public.platform_firms() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'code', f.code, 'active', f.active, 'is_main', f.is_main, 'abrechnung', f.abrechnung, 'note', f.note, 'created_at', f.created_at,
      'chefs', (select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) from public.admins a join auth.users u on u.id = a.user_id where a.firm_id = f.id),
      'invite_until', (select max(i.expires_at) from fuhrpark_private.firm_invites i where i.firm_id = f.id and i.used_at is null and i.expires_at > now()),
      'drivers', (select count(*) from public.drivers d where d.firm_id = f.id and d.active),
      'pins', (select count(*) from public.driver_pins p join public.drivers d on d.id = p.driver_id where d.firm_id = f.id and d.active),
      'last_seen', (select max(s.last_seen) from fuhrpark_private.ziel_sessions s join public.drivers d on d.id = s.driver_id where d.firm_id = f.id),
      'uber', public.firm_has_uber(f.id), 'bolt', b.client_id is not null and b.company_id is not null, 'bolt_name', b.company_name)
      order by f.is_main desc, f.active desc, lower(f.name))
    from public.firms f left join fuhrpark_private.bolt_config b on b.firm_id = f.id), '[]'::jsonb);
end $$;
-- Firma löschen: auch ihre Abrechnungen (Einträge und erledigte Wochen hängen an den Fahrern)
create or replace function public.platform_firm_delete(p_firm uuid) returns void language plpgsql security definer set search_path to '' as $$
declare f record; v_sec uuid[]; v_chefs uuid[];
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  select * into f from public.firms where id = p_firm for update;
  if not found then raise exception 'firm_not_found'; end if;
  if f.is_main then raise exception 'main_firm'; end if;
  if f.active then raise exception 'firm_active'; end if;
  select array_agg(x.secret_id) into v_sec from (
    select secret_id from fuhrpark_private.bolt_config where firm_id = p_firm and secret_id is not null
    union all select secret_id from fuhrpark_private.uber_firm where firm_id = p_firm) x;
  select array_agg(a.user_id) into v_chefs from public.admins a
    where a.firm_id = p_firm and not exists (select 1 from fuhrpark_private.platform_admins p where p.user_id = a.user_id);
  delete from fuhrpark_private.abr_eintrag e using public.drivers d where d.id = e.driver_id and d.firm_id = p_firm;
  delete from fuhrpark_private.abr_fertig e using public.drivers d where d.id = e.driver_id and d.firm_id = p_firm;
  delete from public.drivers where firm_id = p_firm;
  delete from public.firms where id = p_firm;
  delete from vault.secrets where id = any(v_sec);
  delete from auth.users where id = any(v_chefs);
end $$;
