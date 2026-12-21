-- Betreiber kann eine gesperrte Kundenfirma endgültig löschen:
-- Fahrer samt PINs und Anmeldungen, Chef-Konten, Einladungen, Bolt- und Uber-Schlüssel.
-- Die Hauptfirma und offene Firmen sind geschützt.
create function public.platform_firm_delete(p_firm uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare f record; v_sec uuid[]; v_chefs uuid[];
begin
  if not public.is_platform_admin() then raise exception 'not_platform_admin'; end if;
  select * into f from public.firms where id = p_firm for update;
  if not found then raise exception 'firm_not_found'; end if;
  if f.is_main then raise exception 'main_firm'; end if;
  if f.active then raise exception 'firm_active'; end if;
  select array_agg(x.secret_id) into v_sec from (
    select secret_id from fuhrpark_private.bolt_config where firm_id = p_firm and secret_id is not null
    union all select secret_id from fuhrpark_private.uber_firm where firm_id = p_firm) x;
  select array_agg(a.user_id) into v_chefs from public.admins a
    where a.firm_id = p_firm and not exists (select 1 from fuhrpark_private.platform_admins p where p.user_id = a.user_id);
  delete from public.drivers where firm_id = p_firm;
  delete from public.firms where id = p_firm;
  delete from vault.secrets where id = any(v_sec);
  delete from auth.users where id = any(v_chefs);
end $$;
revoke execute on function public.platform_firm_delete(uuid) from public, anon, authenticated;
grant execute on function public.platform_firm_delete(uuid) to authenticated;
