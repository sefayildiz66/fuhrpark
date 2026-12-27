-- Zurück zu 40100 nur nach Kennzeichen. Danach t40100_get und t40100_save aus migrations/20261215_taxi40100.sql neu anlegen.
drop function if exists public.abr_modus(date), public.abr_modus_set(date, text);
drop table if exists fuhrpark_private.abr_modus;
alter table fuhrpark_private.t40100_woche drop column if exists fahrer;
