-- Fahrerabrechnung: Regeln pro Fahrer (Autopauschale, Prozent ab einer Umsatzgrenze), Einträge, Zuordnung, erledigte Wochen.
-- Jede Firma sieht nur ihre eigenen Daten (public.my_firm()). Bestehende Tabellen und Funktionen bleiben unverändert.
-- Rückgängig: siehe rollback/20261223_fahrerabrechnung_rollback.sql
create table fuhrpark_private.abr_regel (
  driver_id uuid primary key references public.drivers(id) on delete cascade,
  auto_cents bigint not null default 0 check (auto_cents between 0 and 10000000),
  grenze_cents bigint not null default 0 check (grenze_cents between 0 and 100000000),
  prozent numeric(5,2) not null default 0 check (prozent between 0 and 100),
  quellen text[] not null default '{uber,bolt}' check (quellen <@ array['uber','bolt','40100','mypos','pauschal']),
  updated_at timestamptz not null default now()
);
create table fuhrpark_private.abr_eintrag (
  id uuid primary key default gen_random_uuid(),
  week date not null check (extract(isodow from week) = 1),
  driver_id uuid not null references public.drivers(id) on delete restrict,
  art text not null check (art in ('pauschal','mypos','40100','ticket','abzug')),
  betrag_cents bigint not null check (betrag_cents between 1 and 10000000),
  tag date not null, notiz text check (length(notiz) <= 80),
  kasse text not null default 'firma' check (kasse in ('firma','fahrer')),
  created_at timestamptz not null default now(),
  check (tag between week and week + 6), check (kasse = 'firma' or art = 'pauschal')
);
create index on fuhrpark_private.abr_eintrag (week, driver_id);
create table fuhrpark_private.abr_zuordnung (
  firm_id uuid not null references public.firms(id) on delete cascade,
  quelle text not null check (quelle in ('uber','bolt','40100','mypos')),
  name text not null check (length(name) between 1 and 120),
  week date not null,                       -- 1900-01-01 = gilt für alle Wochen (Fahrernamen)
  driver_id uuid not null references public.drivers(id) on delete cascade,
  primary key (firm_id, quelle, name, week)
);
create table fuhrpark_private.abr_fertig (
  week date not null, driver_id uuid not null references public.drivers(id) on delete restrict,
  stand jsonb not null, fertig_am timestamptz not null default now(),
  primary key (week, driver_id)
);
alter table fuhrpark_private.abr_regel enable row level security;
alter table fuhrpark_private.abr_eintrag enable row level security;
alter table fuhrpark_private.abr_zuordnung enable row level security;
alter table fuhrpark_private.abr_fertig enable row level security;
revoke all on fuhrpark_private.abr_regel, fuhrpark_private.abr_eintrag, fuhrpark_private.abr_zuordnung, fuhrpark_private.abr_fertig from public, anon, authenticated;

-- Chef angemeldet und Fahrer aus der eigenen Firma? Sonst Fehler
create function fuhrpark_private.abr_pruefe(p_driver uuid) returns uuid language plpgsql stable security definer set search_path to '' as $$
declare v uuid := public.my_firm();
begin
  if v is null then raise exception 'not_admin'; end if;
  if p_driver is not null and not exists (select 1 from public.drivers d where d.id = p_driver and d.firm_id = v) then raise exception 'not_admin'; end if;
  return v;
end $$;
create function fuhrpark_private.abr_offen(p_week date, p_driver uuid) returns void language plpgsql stable security definer set search_path to '' as $$
begin if exists (select 1 from fuhrpark_private.abr_fertig where week = p_week and driver_id = p_driver) then raise exception 'abr_erledigt'; end if; end $$;
revoke execute on function fuhrpark_private.abr_pruefe(uuid), fuhrpark_private.abr_offen(date, uuid) from public, anon, authenticated;

create function public.abr_laden(p_week date) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v uuid := fuhrpark_private.abr_pruefe(null);
begin
  return jsonb_build_object(
    'regeln', coalesce((select jsonb_agg(jsonb_build_object('driver', r.driver_id, 'auto', r.auto_cents, 'grenze', r.grenze_cents, 'prozent', r.prozent, 'quellen', r.quellen))
      from fuhrpark_private.abr_regel r join public.drivers d on d.id = r.driver_id where d.firm_id = v), '[]'),
    'eintraege', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'driver', e.driver_id, 'art', e.art, 'betrag', e.betrag_cents, 'tag', e.tag, 'notiz', e.notiz, 'kasse', e.kasse) order by e.tag, e.created_at)
      from fuhrpark_private.abr_eintrag e join public.drivers d on d.id = e.driver_id where d.firm_id = v and e.week = p_week), '[]'),
    'zuordnung', coalesce((select jsonb_agg(jsonb_build_object('quelle', z.quelle, 'name', z.name, 'driver', z.driver_id))
      from fuhrpark_private.abr_zuordnung z where z.firm_id = v and z.week in (p_week, date '1900-01-01')), '[]'),
    'fertig', coalesce((select jsonb_agg(jsonb_build_object('driver', f.driver_id, 'stand', f.stand, 'am', f.fertig_am))
      from fuhrpark_private.abr_fertig f join public.drivers d on d.id = f.driver_id where d.firm_id = v and f.week = p_week), '[]'));
end $$;
create function public.abr_regel_set(p_driver uuid, p_auto bigint, p_grenze bigint, p_prozent numeric, p_quellen text[]) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform fuhrpark_private.abr_pruefe(p_driver);
  insert into fuhrpark_private.abr_regel (driver_id, auto_cents, grenze_cents, prozent, quellen) values (p_driver, p_auto, p_grenze, p_prozent, p_quellen)
  on conflict (driver_id) do update set auto_cents = excluded.auto_cents, grenze_cents = excluded.grenze_cents, prozent = excluded.prozent, quellen = excluded.quellen, updated_at = now();
end $$;
create function public.abr_eintrag_neu(p_week date, p_driver uuid, p_art text, p_betrag bigint, p_tag date, p_notiz text, p_kasse text) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform fuhrpark_private.abr_pruefe(p_driver); perform fuhrpark_private.abr_offen(p_week, p_driver);
  insert into fuhrpark_private.abr_eintrag (week, driver_id, art, betrag_cents, tag, notiz, kasse) values (p_week, p_driver, p_art, p_betrag, p_tag, nullif(btrim(p_notiz), ''), p_kasse);
end $$;
create function public.abr_eintrag_weg(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare e record;
begin
  select week, driver_id into e from fuhrpark_private.abr_eintrag where id = p_id;
  if not found then return; end if;
  perform fuhrpark_private.abr_pruefe(e.driver_id); perform fuhrpark_private.abr_offen(e.week, e.driver_id);
  delete from fuhrpark_private.abr_eintrag where id = p_id;
end $$;
-- p_week null = gilt immer; p_driver null = Zuordnung entfernen
create function public.abr_zuordnen(p_quelle text, p_name text, p_week date, p_driver uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v uuid := fuhrpark_private.abr_pruefe(p_driver); w date := coalesce(p_week, date '1900-01-01');
begin
  delete from fuhrpark_private.abr_zuordnung where firm_id = v and quelle = p_quelle and name = p_name and week = w;
  if p_driver is not null then insert into fuhrpark_private.abr_zuordnung (firm_id, quelle, name, week, driver_id) values (v, p_quelle, p_name, w, p_driver); end if;
end $$;
-- p_stand null = wieder öffnen
create function public.abr_erledigt(p_week date, p_driver uuid, p_stand jsonb) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform fuhrpark_private.abr_pruefe(p_driver);
  if p_stand is null then delete from fuhrpark_private.abr_fertig where week = p_week and driver_id = p_driver; return; end if;
  if pg_column_size(p_stand) > 20000 or extract(isodow from p_week) <> 1 then raise exception 'abr_stand'; end if;
  insert into fuhrpark_private.abr_fertig (week, driver_id, stand) values (p_week, p_driver, p_stand)
  on conflict (week, driver_id) do nothing;
end $$;
revoke execute on function public.abr_laden(date), public.abr_regel_set(uuid, bigint, bigint, numeric, text[]), public.abr_eintrag_neu(date, uuid, text, bigint, date, text, text),
  public.abr_eintrag_weg(uuid), public.abr_zuordnen(text, text, date, uuid), public.abr_erledigt(date, uuid, jsonb) from public, anon;
grant execute on function public.abr_laden(date), public.abr_regel_set(uuid, bigint, bigint, numeric, text[]), public.abr_eintrag_neu(date, uuid, text, bigint, date, text, text),
  public.abr_eintrag_weg(uuid), public.abr_zuordnen(text, text, date, uuid), public.abr_erledigt(date, uuid, jsonb) to authenticated;
