-- Shared and personal connectors (mirrors miso-workspace db/migrations/0185_connector_scope.sql,
-- which an org that ran it already has).
--
-- Until now every row in miso.connectors reached every member and every space. A shared connector
-- stays that way: an admin connects Airtable once and everybody's spaces use it. A personal
-- connector (someone's own mailbox or calendar) belongs to the member who connected it, and nobody
-- else sees it, changes it or gets its values:
--
--  * scope: 'shared' (the default, so every existing row keeps working) or 'personal'. It never
--    changes after insert; to move a connection between the two, connect it again.
--  * created_by is the owner. A member always inserts as themself; only the service account (the
--    sign-in callback, app/server/connectors-oauth.ts) writes it for someone else. It can't be
--    handed to another member later, only cleared, as auth.users' on delete set null does when an
--    account is erased.
--  * A personal connector whose owner is cleared is deleted with its Vault secret
--    (connectors_drop_secret), so an erased member's token never lingers ownerless.
--  * Row level security: everyone reads shared rows and their own personal rows. Admins and owners
--    create, change and delete shared rows. Only the service account creates a personal row (after
--    the member signed in), and only for the sign-in kinds; its owner then changes and deletes it.
--    Admins don't see other people's personal rows. The service account sees and writes all rows.
--  * miso.connector_secret_keys() (key names, never values) lists only the rows the caller can see.
--  * miso.connector_secrets() (service only) now returns shared connectors only, so a personal
--    value never reaches anyone else's call. A personal connector's values come only from the new
--    miso.personal_connector_secrets(owner), which the app calls for the signed-in caller.
--
-- Written so that on a database that already has 0185 it changes nothing: `if not exists`, `create
-- or replace`, and each policy dropped (if there) and created again the same. Only adds: the old
-- admin-only policies are replaced by ones that allow the same and more.

SET LOCAL lock_timeout = '10s';

alter table miso.connectors
  add column if not exists scope text not null default 'shared';

alter table miso.connectors drop constraint if exists connectors_scope_check;
alter table miso.connectors
  add constraint connectors_scope_check check (scope in ('shared', 'personal'));

-- A personal connector only ever comes from signing in, so only the kinds that connect that way
-- can be personal.
alter table miso.connectors drop constraint if exists connectors_personal_kind_check;
alter table miso.connectors
  add constraint connectors_personal_kind_check
    check (scope = 'shared' or kind in ('gmail', 'google-calendar', 'google-drive', 'airtable-oauth'));

create or replace function miso.guard_connector_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not miso.is_service() then
      new.created_by := auth.uid();
    end if;
    if new.scope = 'personal' and new.created_by is null then
      raise exception 'a personal connector needs an owner' using errcode = '23502';
    end if;
  else
    new.scope := old.scope;
    -- Cleared (account erased) is allowed for anyone; handed to someone else only by the service.
    if new.created_by is not null and new.created_by is distinct from old.created_by
       and not miso.is_service() then
      new.created_by := old.created_by;
    end if;
  end if;
  return new;
end
$$;

create or replace trigger connectors_guard_owner before insert or update on miso.connectors
  for each row execute function miso.guard_connector_owner();

create or replace function miso.drop_ownerless_personal_connector()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from miso.connectors where id = new.id;
  return null;
end
$$;

create or replace trigger connectors_drop_ownerless after update of created_by on miso.connectors
  for each row when (new.scope = 'personal' and new.created_by is null)
  execute function miso.drop_ownerless_personal_connector();

revoke all on function miso.guard_connector_owner() from public, anon;
revoke all on function miso.drop_ownerless_personal_connector() from public, anon, authenticated;

drop policy if exists "members read connectors" on miso.connectors;
drop policy if exists "admins insert connectors" on miso.connectors;
drop policy if exists "admins update connectors" on miso.connectors;
drop policy if exists "admins delete connectors" on miso.connectors;
drop policy if exists "members insert connectors" on miso.connectors;
drop policy if exists "members update connectors" on miso.connectors;
drop policy if exists "members delete connectors" on miso.connectors;

create policy "members read connectors" on miso.connectors for select to authenticated
  using ((select miso.is_member())
    and (scope = 'shared' or created_by = (select auth.uid()) or (select miso.is_service())));

create policy "members insert connectors" on miso.connectors for insert to authenticated
  with check ((select miso.is_member()) and (
    (scope = 'shared' and ((select app.has_at_least('admin'::app.tier)) or (select miso.is_service())))
    or (scope = 'personal' and (select miso.is_service()))));

create policy "members update connectors" on miso.connectors for update to authenticated
  using ((select miso.is_member()) and (
    (scope = 'shared' and ((select app.has_at_least('admin'::app.tier)) or (select miso.is_service())))
    or (scope = 'personal' and (created_by = (select auth.uid()) or (select miso.is_service())))))
  with check ((select miso.is_member()) and (
    (scope = 'shared' and ((select app.has_at_least('admin'::app.tier)) or (select miso.is_service())))
    or (scope = 'personal' and (created_by = (select auth.uid()) or (select miso.is_service())))));

create policy "members delete connectors" on miso.connectors for delete to authenticated
  using ((select miso.is_member()) and (
    (scope = 'shared' and ((select app.has_at_least('admin'::app.tier)) or (select miso.is_service())))
    or (scope = 'personal' and (created_by = (select auth.uid()) or (select miso.is_service())))));

-- Shared connectors only.
create or replace function miso.connector_secrets()
returns table (connector_id uuid, secret jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can read connector secrets' using errcode = '42501';
  end if;
  return query
    select c.id, s.decrypted_secret::jsonb
      from miso.connectors c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.scope = 'shared';
end
$$;

-- One member's personal connectors' values. Service only: the app passes the verified caller.
create or replace function miso.personal_connector_secrets(p_owner uuid)
returns table (connector_id uuid, secret jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can read connector secrets' using errcode = '42501';
  end if;
  return query
    select c.id, s.decrypted_secret::jsonb
      from miso.connectors c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.scope = 'personal' and c.created_by = p_owner;
end
$$;

revoke all on function miso.personal_connector_secrets(uuid) from public, anon;
grant execute on function miso.personal_connector_secrets(uuid) to authenticated;

-- Plus the visibility rule above (it is security definer, so row level security doesn't apply).
create or replace function miso.connector_secret_keys()
returns table (connector_id uuid, keys text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not miso.is_member() then
    raise exception 'not a miso member' using errcode = '42501';
  end if;
  return query
    select c.id,
           coalesce(
             (select array_agg(k order by k)
                from jsonb_each_text(s.decrypted_secret::jsonb) as e(k, v)
               where coalesce(v, '') <> ''),
             '{}'
           )
      from miso.connectors c
      join vault.decrypted_secrets s on s.id = c.secret_id
     where c.scope = 'shared' or c.created_by = auth.uid() or miso.is_service();
end
$$;
