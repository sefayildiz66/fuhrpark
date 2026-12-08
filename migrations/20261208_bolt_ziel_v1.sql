-- Bolt-Ziel: Ersatzbetrieb über die ältere Bolt-Schnittstelle (v1, getFleetStateLogs)
alter table fuhrpark_private.bolt_config add column if not exists api_version text not null default 'v2';
alter table fuhrpark_private.bolt_config add column if not exists v1_states jsonb;
alter table fuhrpark_private.bolt_config add column if not exists v1_until bigint;
-- bolt_cfg_set und bolt_status wurden um api_version / v1_states / v1_until erweitert (Supabase-Migration bolt_ziel_v1_mode)

-- PIN-Verwaltung für den Chef (Funktionen prüfen selbst is_admin())
grant execute on function public.set_driver_pin(uuid, text) to authenticated;
grant execute on function public.drivers_with_pin() to authenticated;

-- Gemeinsamer Live-Stand (Supabase-Migration bolt_ziel_shared_live):
-- Apps lesen über ziel_poll / bolt_live (Datenbank); bolt_kick stößt höchstens alle 7 s per pg_net die Edge Function (action refresh) an.
