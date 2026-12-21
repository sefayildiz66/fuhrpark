-- Betreiber trägt den Uber-Zugang einer Kundenfirma in deren Auftrag ein (nur Edge Function betreiber-zugang).
-- by_operator hält fest, ob der Chef selbst oder der Betreiber den Hinweis bestätigt hat.
alter table fuhrpark_private.uber_firm add column by_operator boolean not null default false;

create function public.operator_uber_set(p_firm uuid, p_cookie text, p_org uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.firms where id = p_firm and not is_main) then raise exception 'firm_not_found'; end if;
  if p_org is null then raise exception 'uber_org'; end if;
  if length(coalesce(p_cookie, '')) not between 20 and 20000 then raise exception 'uber_cookie'; end if;
  select secret_id into v_id from fuhrpark_private.uber_firm where firm_id = p_firm;
  if v_id is not null and exists (select 1 from vault.secrets where id = v_id) then
    perform vault.update_secret(v_id, p_cookie);
  else
    v_id := vault.create_secret(p_cookie, 'uber_firm_' || gen_random_uuid()::text, 'Uber-Verbindung einer Kundenfirma');
  end if;
  insert into fuhrpark_private.uber_firm(firm_id, org_id, secret_id, consent_at, by_operator) values (p_firm, p_org, v_id, now(), true)
    on conflict (firm_id) do update set org_id = excluded.org_id, secret_id = excluded.secret_id, consent_at = now(), updated_at = now(), by_operator = true;
end $$;

-- Trägt der Chef später selbst ein, gilt wieder seine eigene Bestätigung
create function fuhrpark_private.uber_firm_own() returns trigger
language plpgsql set search_path to '' as $$
begin
  if auth.uid() is not null then new.by_operator := false; end if;
  return new;
end $$;
create trigger uber_firm_own before insert or update on fuhrpark_private.uber_firm for each row execute function fuhrpark_private.uber_firm_own();

revoke execute on function public.operator_uber_set(uuid, text, uuid), fuhrpark_private.uber_firm_own() from public, anon, authenticated;
grant execute on function public.operator_uber_set(uuid, text, uuid) to service_role;
