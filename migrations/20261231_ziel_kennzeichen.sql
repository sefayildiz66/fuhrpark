-- Ziel-App: Kennzeichen des angemeldeten Fahrers (YILDIZ und Kundenfirmen, nur lesend).
-- Zuerst das Auto, das er gerade bei Bolt gewählt hat (immer nur aus der Bolt-Liste der eigenen Firma),
-- bei YILDIZ sonst die heutige Zuteilung im Fuhrpark. Mehrere Autos zugeteilt: lieber keines als ein falsches.
create function public.ziel_auto(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare s record; v text; v_tag date := (now() at time zone 'Europe/Vienna')::date;
begin
  select d.id, d.bolt_driver_uuid, d.firm_id into s
    from fuhrpark_private.ziel_sessions ss join public.drivers d on d.id = ss.driver_id join public.firms f on f.id = d.firm_id
    where ss.token = p_token and ss.last_seen > now() - interval '30 days' and d.active and f.active;
  if not found then return jsonb_build_object('error', 'session'); end if;
  if s.bolt_driver_uuid is not null then
    select e#>>'{vehicle,registration_number}' into v
      from fuhrpark_private.bolt_config c,
           jsonb_array_elements(case when jsonb_typeof(c.online_cache) = 'array' then c.online_cache else '[]'::jsonb end) e
      where c.firm_id = s.firm_id and c.online_cached_at > now() - interval '3 minutes'
        and coalesce(e->>'uuid', e->>'driver_uuid') = s.bolt_driver_uuid::text limit 1;
  end if;
  if v is null and s.firm_id = public.main_firm() then
    select case when count(distinct x.plate) = 1 then min(x.plate) end into v
      from public.assignments a join public.vehicles x on x.id = a.vehicle_id
      where a.driver_id = s.id and a.from_date <= v_tag and (a.to_date is null or a.to_date >= v_tag);
  end if;
  return jsonb_build_object('kennzeichen', v);
end $$;
revoke execute on function public.ziel_auto(uuid) from public, anon, authenticated;
grant execute on function public.ziel_auto(uuid) to anon, authenticated;
