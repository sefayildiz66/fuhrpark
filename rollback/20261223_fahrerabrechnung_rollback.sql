-- Macht 20261223_fahrerabrechnung.sql rückgängig. Achtung: löscht alle Regeln, Einträge und erledigten Abrechnungen.
drop function if exists public.abr_laden(date), public.abr_regel_set(uuid, bigint, bigint, numeric, text[]), public.abr_eintrag_neu(date, uuid, text, bigint, date, text, text),
  public.abr_eintrag_weg(uuid), public.abr_zuordnen(text, text, date, uuid), public.abr_erledigt(date, uuid, jsonb), fuhrpark_private.abr_pruefe(uuid), fuhrpark_private.abr_offen(date, uuid);
drop table if exists fuhrpark_private.abr_regel, fuhrpark_private.abr_eintrag, fuhrpark_private.abr_zuordnung, fuhrpark_private.abr_fertig;
