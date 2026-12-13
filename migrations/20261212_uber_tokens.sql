-- Uber-Ziel: Tabelle für Uber-Tokens (im Supabase-Dashboard angelegt, hier nachgetragen)
-- RLS ist aktiv und es gibt keine Policies: anon/authenticated können keine Zeilen lesen.
create table if not exists public.uber_tokens (
  id text primary key,
  access_token text,
  refresh_token text,
  expires_at bigint default 0
);
alter table public.uber_tokens enable row level security;
