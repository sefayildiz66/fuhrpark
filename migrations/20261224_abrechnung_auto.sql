-- Fahrerabrechnung: Auto von Hand eintragen (quelle 'auto', name = Kennzeichen) und Zuordnungen für eine Woche oder für immer unterscheiden
alter table fuhrpark_private.abr_zuordnung drop constraint abr_zuordnung_quelle_check;
alter table fuhrpark_private.abr_zuordnung add constraint abr_zuordnung_quelle_check check (quelle in ('uber','bolt','40100','mypos','auto'));
create or replace function public.abr_laden(p_week date) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v uuid := fuhrpark_private.abr_pruefe(null);
begin
  return jsonb_build_object(
    'regeln', coalesce((select jsonb_agg(jsonb_build_object('driver', r.driver_id, 'auto', r.auto_cents, 'grenze', r.grenze_cents, 'prozent', r.prozent, 'quellen', r.quellen))
      from fuhrpark_private.abr_regel r join public.drivers d on d.id = r.driver_id where d.firm_id = v), '[]'),
    'eintraege', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'driver', e.driver_id, 'art', e.art, 'betrag', e.betrag_cents, 'tag', e.tag, 'notiz', e.notiz, 'kasse', e.kasse) order by e.tag, e.created_at)
      from fuhrpark_private.abr_eintrag e join public.drivers d on d.id = e.driver_id where d.firm_id = v and e.week = p_week), '[]'),
    'zuordnung', coalesce((select jsonb_agg(jsonb_build_object('quelle', z.quelle, 'name', z.name, 'driver', z.driver_id, 'immer', z.week = date '1900-01-01') order by z.week desc)
      from fuhrpark_private.abr_zuordnung z where z.firm_id = v and z.week in (p_week, date '1900-01-01')), '[]'),
    'fertig', coalesce((select jsonb_agg(jsonb_build_object('driver', f.driver_id, 'stand', f.stand, 'am', f.fertig_am))
      from fuhrpark_private.abr_fertig f join public.drivers d on d.id = f.driver_id where d.firm_id = v and f.week = p_week), '[]'));
end $$;
