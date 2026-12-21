-- Macht migrations/20261221_firmen.sql rückgängig. ACHTUNG: löscht alle Kundenfirmen samt deren Fahrern.
-- YILDIZ-Daten, auch nach der Umstellung angelegte, bleiben erhalten.
begin;
drop function if exists public.platform_firm_delete(uuid), public.operator_uber_set(uuid, text, uuid);
delete from public.drivers where firm_id <> public.main_firm();
delete from public.admins where firm_id <> public.main_firm();
delete from public.pin_attempts where firm_id <> public.main_firm();
delete from vault.secrets where id in (select secret_id from fuhrpark_private.bolt_config where firm_id <> public.main_firm());
delete from fuhrpark_private.bolt_config where firm_id <> public.main_firm();
update fuhrpark_private.bolt_config c set client_secret = s.decrypted_secret from vault.decrypted_secrets s where s.id = c.secret_id;
delete from vault.secrets where id in (select secret_id from fuhrpark_private.bolt_config);
delete from vault.secrets where id in (select secret_id from fuhrpark_private.uber_firm);
drop table fuhrpark_private.uber_firm;
drop function if exists fuhrpark_private.uber_firm_own();
drop policy "chef drivers" on public.drivers;
drop policy "eigene abos anlegen" on public.push_subscriptions;
drop index public.drivers_bolt_driver_uuid_uq;
alter table public.drivers drop column firm_id;
alter table public.admins drop column firm_id;
alter table public.pin_attempts drop column firm_id;
alter table fuhrpark_private.bolt_config drop constraint bolt_config_pkey, drop column firm_id, drop column secret_id, alter column refresh_key drop default;
update fuhrpark_private.bolt_config set id = 1;
alter table fuhrpark_private.bolt_config alter column id set default 1, alter column id set not null, add primary key (id), add constraint bolt_config_id_check check (id = 1);
create unique index drivers_bolt_driver_uuid_uq on public.drivers(bolt_driver_uuid) where bolt_driver_uuid is not null;
drop function public.bolt_cfg_get(uuid), public.bolt_cfg_set(jsonb, uuid), public.bolt_kick(uuid), public.ziel_login(text, text),
  public.firm_uber_set(text, uuid, boolean), public.firm_uber_delete(), public.firm_uber_status(), public.uber_access(uuid), public.uber_session(uuid), public.firm_has_uber(uuid),
  public.firm_me(), public.firm_rename(text), public.firm_invite_info(text, text), public.firm_invite_use(text, uuid), public.platform_firms(),
  public.platform_firm_create(text, text), public.platform_firm_invite(uuid), public.platform_firm_update(uuid, text, text, boolean);
do $$ declare f record; begin
  for f in select * from backup_20261221.functions loop
    if f.sig = 'claim_admin()' or f.sig = 'public.claim_admin()' then drop function public.claim_admin(); end if;
    execute f.def;
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.g_anon then execute format('grant execute on function %s to anon', f.sig); end if;
    if f.g_auth then execute format('grant execute on function %s to authenticated', f.sig); end if;
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
drop function public.is_platform_admin(), public.my_firm(), public.main_firm(), fuhrpark_private.new_firm_code();
drop table fuhrpark_private.firm_invites, fuhrpark_private.platform_admins, public.firms;
create policy "chef drivers" on public.drivers for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "eigene abos anlegen" on public.push_subscriptions for insert to authenticated with check (user_id = (select auth.uid()));
commit;
