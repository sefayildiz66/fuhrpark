-- Taxi 40100 zusätzlich pro Fahrernummer und pro Woche wählbar: Abrechnung nach Kennzeichen ('auto') oder nach Fahrer ('fahrer').
-- Nur Ergänzungen: ohne Auswahl bleibt alles wie bisher (nach Kennzeichen). Rückgängig: rollback/20261227_40100_nach_fahrer_rollback.sql
alter table fuhrpark_private.t40100_woche add column if not exists fahrer jsonb; -- [{nr, counts, values}], null = nicht erfasst

create or replace function public.t40100_get(p_week date)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('final', s.final, 'fetched_at', s.fetched_at, 'note', s.note,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('name', w.fahrzeug,
        'counts', jsonb_build_object('card', w.card_count, 'invoice', w.invoice_count),
        'values', jsonb_build_object('card', w.card_cents, 'invoice', w.invoice_cents), 'fahrer', w.fahrer)
      order by length(w.fahrzeug), w.fahrzeug) from fuhrpark_private.t40100_woche w where w.week = p_week), '[]'::jsonb))
  from fuhrpark_private.t40100_stand s where s.week = p_week
$$;
create or replace function public.t40100_save(p_week date, p_final boolean, p_rows jsonb, p_note text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from fuhrpark_private.t40100_woche where week = p_week;
  insert into fuhrpark_private.t40100_woche (week, fahrzeug, card_count, card_cents, invoice_count, invoice_cents, fahrer)
  select p_week, r->>'name', (r->'counts'->>'card')::int, (r->'values'->>'card')::bigint,
         (r->'counts'->>'invoice')::int, (r->'values'->>'invoice')::bigint, nullif(r->'fahrer', 'null'::jsonb)
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  insert into fuhrpark_private.t40100_stand (week, final, fetched_at, note) values (p_week, p_final, now(), p_note)
  on conflict (week) do update set final = excluded.final, fetched_at = excluded.fetched_at, note = excluded.note;
end $$;

create table if not exists fuhrpark_private.abr_modus (
  firm_id uuid not null references public.firms(id) on delete cascade,
  week date not null check (extract(isodow from week) = 1),
  t40100 text not null check (t40100 in ('auto','fahrer')),
  primary key (firm_id, week)
);
alter table fuhrpark_private.abr_modus enable row level security;
revoke all on fuhrpark_private.abr_modus from public, anon, authenticated;

create or replace function public.abr_modus(p_week date) returns text language plpgsql stable security definer set search_path to '' as $$
declare v uuid := fuhrpark_private.abr_pruefe(null);
begin return coalesce((select m.t40100 from fuhrpark_private.abr_modus m where m.firm_id = v and m.week = p_week), 'auto'); end $$;
create or replace function public.abr_modus_set(p_week date, p_modus text) returns void language plpgsql security definer set search_path to '' as $$
declare v uuid := fuhrpark_private.abr_pruefe(null);
begin
  insert into fuhrpark_private.abr_modus (firm_id, week, t40100) values (v, p_week, p_modus)
  on conflict (firm_id, week) do update set t40100 = excluded.t40100;
end $$;
revoke execute on function public.abr_modus(date), public.abr_modus_set(date, text) from public, anon;
grant execute on function public.abr_modus(date), public.abr_modus_set(date, text) to authenticated;
