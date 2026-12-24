-- Nimmt migrations/20261224_firma_abrechnung.sql zurück. Achtung: gespeicherte Wochensummen der Kundenfirmen gehen verloren (Regeln und Einträge bleiben).
drop function public.platform_firm_abrechnung(uuid, boolean);
drop function public.abr_umsatz_save(uuid, text, date, boolean, jsonb);
drop function public.abr_umsatz_get(uuid, date);
drop function public.my_firm_abrechnung();
drop table fuhrpark_private.abr_umsatz;
update fuhrpark_private.abr_regel set quellen = array_remove(quellen, 'maut') where 'maut' = any(quellen);
alter table fuhrpark_private.abr_regel drop constraint abr_regel_quellen_check;
alter table fuhrpark_private.abr_regel add constraint abr_regel_quellen_check check (quellen <@ array['uber','bolt','40100','mypos','pauschal']);
create or replace function public.firm_me() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'code', f.code, 'active', f.active, 'is_main', f.is_main, 'platform_admin', public.is_platform_admin())
  from public.admins a join public.firms f on f.id = a.firm_id where a.user_id = (select auth.uid())
$$;
create or replace function public.platform_firms() returns jsonb language plpgsql stable security definer set search_path to '' as $$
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
alter table public.firms drop column abrechnung;
-- platform_firm_delete bleibt in der neuen Fassung (löscht zusätzlich Einträge), das schadet auch ohne die Abrechnung nicht.
