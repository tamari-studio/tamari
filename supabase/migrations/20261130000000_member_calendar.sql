-- A member's calendar connection from before personal connectors (mirrors miso-workspace
-- db/migrations/0183_member_calendar.sql, which an org that ran it already has).
--
-- Kept for one reason: a calendar connected this way keeps working. A new calendar connection is a
-- personal google-calendar connector (20261130000100_connector_scope); the shell reads this table
-- only when a member has no such connector (app/server/connector-tokens.ts), and drops a member's
-- row once Google no longer accepts its token.
--
--  * app.member_calendar says who is connected and holds no credentials. Each member reads only
--    their own row.
--  * The refresh token is in Vault under 'member_calendar:<user_id>'. Only the service account
--    (miso.is_service()) writes, reads or clears it.
--  * Deleting the row (by hand, or the auth.users cascade) deletes the Vault secret (trigger).
--
-- Written with `if not exists` and `create or replace`, so on a database that already has 0183 it
-- changes nothing. Only adds.

SET LOCAL lock_timeout = '10s';

create table if not exists app.member_calendar (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  connected_at timestamptz not null default now()
);
comment on table app.member_calendar is
  'Which members connected Google Calendar (read-only) before personal connectors. Each member '
  'reads only their own row; written only by miso.set_member_calendar / '
  'miso.clear_member_calendar. NO credentials: the refresh token is in Vault under '
  '''member_calendar:<user_id>''.';

-- Default privileges may hand new tables to the API roles; take them back, then grant select only.
revoke all on app.member_calendar from public, authenticated;
alter table app.member_calendar enable row level security;
grant select on app.member_calendar to authenticated;
drop policy if exists app_member_calendar_select_own on app.member_calendar;
create policy app_member_calendar_select_own on app.member_calendar for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function miso.set_member_calendar(p_user_id uuid, p_email text, p_refresh_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_name      text := 'member_calendar:' || p_user_id::text;
  v_secret_id uuid;
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can write member calendar credentials'
      using errcode = '42501';
  end if;
  if p_user_id is null or nullif(btrim(p_email), '') is null
     or nullif(btrim(p_refresh_token), '') is null then
    raise exception 'user, email and refresh token are all required';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user % not found', p_user_id using errcode = 'P0002';
  end if;

  select s.id into v_secret_id from vault.secrets s where s.name = v_name;
  if v_secret_id is null then
    perform vault.create_secret(p_refresh_token, v_name, 'member Google Calendar refresh token');
  else
    perform vault.update_secret(v_secret_id, p_refresh_token);
  end if;

  insert into app.member_calendar (user_id, email, connected_at)
  values (p_user_id, lower(btrim(p_email)), now())
  on conflict (user_id) do update
    set email = excluded.email, connected_at = excluded.connected_at;
end
$fn$;

-- The decrypted refresh token for one member, or null when none is stored.
create or replace function miso.member_calendar_secret(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_secret text;
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can read member calendar credentials'
      using errcode = '42501';
  end if;
  select s.decrypted_secret into v_secret
    from vault.decrypted_secrets s
   where s.name = 'member_calendar:' || p_user_id::text;
  return v_secret;
end
$fn$;

-- Disconnect, or Google said the token is dead: drop the row (the trigger deletes the secret).
create or replace function miso.clear_member_calendar(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can clear member calendar credentials'
      using errcode = '42501';
  end if;
  delete from app.member_calendar where user_id = p_user_id;
  -- A secret without a row (should not happen) goes too.
  delete from vault.secrets s where s.name = 'member_calendar:' || p_user_id::text;
end
$fn$;

-- Trigger function only: no execute grant, can't be called directly.
create or replace function miso.drop_member_calendar_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  delete from vault.secrets s where s.name = 'member_calendar:' || old.user_id::text;
  return old;
end
$fn$;
create or replace trigger member_calendar_drop_secret after delete on app.member_calendar
  for each row execute function miso.drop_member_calendar_secret();

revoke all on function miso.set_member_calendar(uuid, text, text) from public;
revoke all on function miso.member_calendar_secret(uuid) from public;
revoke all on function miso.clear_member_calendar(uuid) from public;
revoke all on function miso.drop_member_calendar_secret() from public;
grant execute on function miso.set_member_calendar(uuid, text, text) to authenticated;
grant execute on function miso.member_calendar_secret(uuid) to authenticated;
grant execute on function miso.clear_member_calendar(uuid) to authenticated;
