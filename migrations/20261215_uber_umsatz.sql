-- Uber-Umsätze direkt aus dem Fleet Hub (statt Floot): pro Woche und Fahrer nur Umsatz und Netto
create table if not exists fuhrpark_private.uber_umsatz_woche (
  week date not null,
  earner_uuid text not null,
  name text not null,
  revenue_cents bigint not null,
  net_cents bigint not null,
  primary key (week, earner_uuid)
);
create table if not exists fuhrpark_private.uber_umsatz_stand (
  week date primary key,
  final boolean not null default false,
  fetched_at timestamptz not null default now()
);
revoke all on fuhrpark_private.uber_umsatz_woche, fuhrpark_private.uber_umsatz_stand from public, anon, authenticated;

-- Gespeicherte Woche lesen (nur Edge Function)
create or replace function public.uber_umsatz_get(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'final', s.final,
    'fetched_at', s.fetched_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('name', w.name, 'revenue', w.revenue_cents, 'net', w.net_cents) order by w.name)
                      from fuhrpark_private.uber_umsatz_woche w where w.week = p_week), '[]'::jsonb))
  from fuhrpark_private.uber_umsatz_stand s where s.week = p_week
$$;

-- Woche speichern: alte Zeilen der Woche ersetzen (nur Edge Function)
create or replace function public.uber_umsatz_save(p_week date, p_final boolean, p_rows jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from fuhrpark_private.uber_umsatz_woche where week = p_week;
  insert into fuhrpark_private.uber_umsatz_woche (week, earner_uuid, name, revenue_cents, net_cents)
  select p_week, r->>'id', r->>'name', (r->>'revenue')::bigint, (r->>'net')::bigint
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  insert into fuhrpark_private.uber_umsatz_stand (week, final, fetched_at) values (p_week, p_final, now())
  on conflict (week) do update set final = excluded.final, fetched_at = excluded.fetched_at;
end $$;

revoke execute on function public.uber_umsatz_get(date), public.uber_umsatz_save(date, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.uber_umsatz_get(date), public.uber_umsatz_save(date, boolean, jsonb) to service_role;

-- Jeden Montag 04:17 UTC (05:17 Winter / 06:17 Sommer, Wien): abgeschlossene Vorwoche speichern
select cron.schedule('uber-umsatz-woche', '17 4 * * 1', $cron$
  select net.http_post(
    url := 'https://kckxddllyfuhzchdqxyx.supabase.co/functions/v1/uber-umsatz',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-secret', (select value from public.app_secrets where key = 'cron_secret')),
    body := '{"lastWeek":true}'::jsonb,
    timeout_milliseconds := 30000);
$cron$);
