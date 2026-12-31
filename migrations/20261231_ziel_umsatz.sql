-- Ziel-App: Wochenumsatz des angemeldeten Fahrers (nur YILDIZ). Gleiche Zuordnung wie in der Fahrerabrechnung:
-- zuerst die von Hand gesetzte (diese Woche vor dauerhaft), sonst der Name. Uber = Netto-Umsatz, Bolt = Netto, beide vor Bargeld.
create function fuhrpark_private.abr_fold(p text) returns text
language sql stable set search_path to '' as $$
  select coalesce(string_agg(w, ' ' order by w collate "C"), '') from regexp_split_to_table(
    regexp_replace(upper(regexp_replace(normalize(translate(replace(coalesce(p, ''), 'ß', 'ss'), 'ıİđĐłŁ', 'iIdDlL'), NFD), U&'[\0300-\036F]', '', 'g')), '[^A-Z ]', ' ', 'g'), '\s+') w where w <> ''
$$;

create table fuhrpark_private.umsatz_abruf (id int primary key default 1 check (id = 1), at timestamptz not null default 'epoch');
insert into fuhrpark_private.umsatz_abruf default values;
alter table fuhrpark_private.umsatz_abruf enable row level security;
revoke all on fuhrpark_private.umsatz_abruf from public, anon, authenticated;

-- Holt die laufende Woche höchstens alle 20 Minuten neu, und nur wenn ein Fahrer hineinschaut. Letzte Woche, bis sie abgeschlossen ist.
create function fuhrpark_private.umsatz_kick() returns boolean
language plpgsql security definer set search_path to '' as $$
declare k text; h jsonb; v_mo date := date_trunc('week', now() at time zone 'Europe/Vienna')::date; u text := 'https://kckxddllyfuhzchdqxyx.supabase.co/functions/v1/';
begin
  update fuhrpark_private.umsatz_abruf set at = now() where id = 1 and at < now() - interval '20 minutes';
  if not found then return false; end if;
  select value into k from public.app_secrets where key = 'cron_secret';
  if k is null then return false; end if;
  h := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', k);
  perform net.http_post(url := u || 'uber-umsatz', body := jsonb_build_object('week', v_mo), headers := h, timeout_milliseconds := 60000);
  perform net.http_post(url := u || 'bolt-umsatz', body := jsonb_build_object('week', v_mo), headers := h, timeout_milliseconds := 60000);
  if not exists (select 1 from fuhrpark_private.uber_umsatz_stand where week = v_mo - 7 and final) then
    perform net.http_post(url := u || 'uber-umsatz', body := jsonb_build_object('week', v_mo - 7), headers := h, timeout_milliseconds := 60000);
  end if;
  if not exists (select 1 from fuhrpark_private.bolt_umsatz_stand where week = v_mo - 7 and final) then
    perform net.http_post(url := u || 'bolt-umsatz', body := jsonb_build_object('week', v_mo - 7), headers := h, timeout_milliseconds := 60000);
  end if;
  return true;
end $$;

create function public.ziel_umsatz(p_token uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare s jsonb := public.ziel_session(p_token); v_drv uuid; v_firm uuid := public.main_firm(); v_neu boolean; v_wochen jsonb;
  v_mo date := date_trunc('week', now() at time zone 'Europe/Vienna')::date;
begin
  if s is null then return jsonb_build_object('error', 'session'); end if;
  v_drv := (s->>'driver_id')::uuid;
  v_neu := fuhrpark_private.umsatz_kick();
  with namen as materialized (
    select fuhrpark_private.abr_fold(d.name) f, (array_agg(d.id))[1] id from public.drivers d where d.firm_id = v_firm group by 1 having count(*) = 1
  ), zeilen as materialized (
    select 'uber' q, w.week, w.name, w.revenue_cents c from fuhrpark_private.uber_umsatz_woche w where w.week >= v_mo - 28
    union all select 'bolt', w.week, w.name, w.net_cents from fuhrpark_private.bolt_umsatz_woche w where w.week >= v_mo - 28
  ), meine as (
    select z.week, z.q, z.c from zeilen z
    where coalesce((select a.driver_id from fuhrpark_private.abr_zuordnung a join public.drivers d on d.id = a.driver_id and d.firm_id = v_firm
                    where a.firm_id = v_firm and a.quelle = z.q and a.name = z.name and a.week in (z.week, date '1900-01-01') order by a.week desc limit 1),
                   (select n.id from namen n where n.f = fuhrpark_private.abr_fold(z.name))) = v_drv
  ), wochen as (
    select week from fuhrpark_private.uber_umsatz_stand where week between v_mo - 28 and v_mo
    union select week from fuhrpark_private.bolt_umsatz_stand where week between v_mo - 28 and v_mo union select v_mo
  )
  select jsonb_agg(jsonb_build_object('week', w.week,
      'uber', coalesce((select sum(m.c) from meine m where m.week = w.week and m.q = 'uber'), 0),
      'bolt', coalesce((select sum(m.c) from meine m where m.week = w.week and m.q = 'bolt'), 0)) order by w.week) into v_wochen from wochen w;
  return jsonb_build_object('wochen', v_wochen, 'laedt', v_neu,
    'uber_stand', (select fetched_at from fuhrpark_private.uber_umsatz_stand where week = v_mo),
    'bolt_stand', (select fetched_at from fuhrpark_private.bolt_umsatz_stand where week = v_mo));
end $$;
revoke execute on function fuhrpark_private.abr_fold(text), fuhrpark_private.umsatz_kick(), public.ziel_umsatz(uuid) from public, anon, authenticated;
grant execute on function public.ziel_umsatz(uuid) to anon, authenticated;
