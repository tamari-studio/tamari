-- Connector grants: a member lets one space use their personal connector when they aren't there.
--
-- A personal connector normally reaches only calls the member makes themself. Some work runs
-- without them: a space's cron job that sends the mail a member approved, through that member's
-- own Gmail. A grant row says "space S may use my connector C", and only then can S's cron or
-- server functions ask for C's access token by naming its owner (connectorToken(kind, { member })
-- in @miso/caller, app/server/connector-tokens.ts) from its cron functions. A member's own calls,
-- public functions and drafts never can.
--
--  * Only the connector's owner (or the service account) sees, adds and removes its grants. An admin
--    can't grant someone else's connector. Only personal connectors are granted: a shared one already
--    reaches every space.
--  * A grant goes when its connector goes (on delete cascade), so disconnecting, or the owner's
--    account being erased (which deletes their personal connectors), ends every grant.
--  * A grant goes when its space is deleted.
--  * A member can only name a space they can see (miso.sees_space). Only the space's cron functions
--    use a grant, under the space whose folder holds the code; a subspace or a space that borrows a
--    view gets nothing from it.
--
-- Only adds: one table, its policies and grants.

SET LOCAL lock_timeout = '10s';

create table if not exists miso.connector_grants (
  connector_id uuid not null references miso.connectors (id) on delete cascade,
  space_id     text not null references miso.spaces (id) on delete cascade,
  granted_at   timestamptz not null default now(),
  primary key (connector_id, space_id)
);
create index if not exists connector_grants_space_idx on miso.connector_grants (space_id);
comment on table miso.connector_grants is
  'A member lets one space use their personal connector from its cron and server functions when '
  'they are not the caller. Written only by the connector''s owner (or the service account).';

revoke all on miso.connector_grants from public, anon, authenticated;
alter table miso.connector_grants enable row level security;
grant select, insert, delete on miso.connector_grants to authenticated;
grant all on miso.connector_grants to service_role;

-- The owner of a personal connector, or the service account.
create or replace function miso.owns_personal_connector(p_connector uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select miso.is_service() or exists (
    select 1 from miso.connectors c
     where c.id = p_connector and c.scope = 'personal' and c.created_by = auth.uid()
  )
$$;
revoke all on function miso.owns_personal_connector(uuid) from public, anon;
grant execute on function miso.owns_personal_connector(uuid) to authenticated;

drop policy if exists "owners read connector grants" on miso.connector_grants;
drop policy if exists "owners add connector grants" on miso.connector_grants;
drop policy if exists "owners remove connector grants" on miso.connector_grants;

create policy "owners read connector grants" on miso.connector_grants for select to authenticated
  using ((select miso.is_member()) and miso.owns_personal_connector(connector_id));
create policy "owners add connector grants" on miso.connector_grants for insert to authenticated
  with check ((select miso.is_member()) and miso.owns_personal_connector(connector_id) and miso.sees_space(space_id));
create policy "owners remove connector grants" on miso.connector_grants for delete to authenticated
  using ((select miso.is_member()) and miso.owns_personal_connector(connector_id));
