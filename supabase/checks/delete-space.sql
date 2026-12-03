-- Delete a space made in the app (20261202000200_delete_space): admins and owners delete one through
-- miso.delete_space(), never a spaces.json space or a subspace, and never while it holds shared
-- records. Runs in one transaction and rolls it back, so it changes nothing.
--
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f supabase/checks/delete-space.sql
--
-- Expected: every line starts with `ok`. A line starting with `FAIL` names what broke.
begin;

insert into auth.users (id, email, email_confirmed_at, aud, role, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000007d0', 'owner@delete.test',  now(), 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-0000-0000-0000000007d1', 'admin@delete.test',  now(), 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-0000-0000-0000000007d2', 'member@delete.test', now(), 'authenticated', 'authenticated', '{}');
set local app.actor_id = '00000000-0000-0000-0000-0000000007d0';
update app.app_user set tier = 'owner',  status = 'active' where email = 'owner@delete.test';
update app.app_user set tier = 'admin',  status = 'active' where email = 'admin@delete.test';
update app.app_user set tier = 'member', status = 'active' where email = 'member@delete.test';
-- A spaces.json space, and a row that only looks app-made by its id.
insert into miso.spaces (id, slug, name, folder, "position") values
  ('ds-cat', 'ds-cat', 'Catalog', 'ds-cat', 9000),
  ('space-000000000000000000000000000000f0', 'ds-folder', 'Has a folder', 'ds-folder', 9001);

create function pg_temp.as_user(uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true) $$;
create function pg_temp.ok(label text, cond boolean) returns text language sql as $$
  select case when cond is true then 'ok   ' else 'FAIL ' end || label $$;
-- The row count, or the error's SQLSTATE.
create function pg_temp.try(stmt text) returns text language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n::text;
exception when others then return sqlstate;
end $$;
create temp table made (label text primary key, id text, slug text) on commit drop;
grant all on made to authenticated;

-- An admin adds two spaces; an owner puts a subspace under the first.
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
insert into made select 'test', s.id, s.slug from miso.create_space('DS Test', null) s;
insert into made select 'data', s.id, s.slug from miso.create_space('DS Data', null) s;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d0');
insert into made select 'sub', s.id, s.slug from miso.create_subspace((select id from made where label = 'test'), 'Inner') s;
reset role;

-- What hangs on the first: tabs, a layout, an access rule, a connector that is off for it, usage.
insert into miso.tabs (space_id, ref) select id, 'widgets' from made where label in ('test', 'sub');
insert into miso.tabs (space_id, ref) select id, 'view:ds-cat/list' from made where label = 'test';
insert into miso.space_layouts (space_id, widgets) select id, '[{"ref": "ds-cat/a"}, {"ref": "ds-cat/b"}]' from made where label = 'test';
insert into miso.space_access (space_id, tiers) select id, array['admin', 'member']::app.tier[] from made where label = 'test';
insert into miso.connectors (id, kind, name, disabled_space_ids) values
  ('00000000-0000-0000-0000-0000000007c0', 'airtable', 'DS base',
   array['ds-cat', (select id from made where label = 'test'), (select id from made where label = 'sub')]);
insert into miso.usage_events (user_id, session_id, kind, space_id, target)
  select '00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000007e0', 'view', id, 'widgets' from made where label = 'test';
-- A record on the first space's subspace, and one on the second space.
insert into miso.records (collection, key, data, space_id) select 'ds-notes', 'n1', '{"title": "Keep me"}', id from made where label = 'sub';
insert into miso.records (collection, key, data, space_id) select 'ds-notes', 'n2', '{"title": "Me too"}', id from made where label = 'data';

-- Who.
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d2');
select pg_temp.ok('a member cannot delete a space', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'data'))) = '42501');
select pg_temp.ok('nor ask what a delete would take', pg_temp.try(format('select miso.space_deletion(%L)', (select id from made where label = 'data'))) = '42501');
select pg_temp.ok('nor with a direct delete', pg_temp.try(format('delete from miso.spaces where id = %L', (select id from made where label = 'data'))) in ('0', '42501'));
reset role;
select pg_temp.ok('the space is still there', exists (select 1 from miso.spaces where id = (select id from made where label = 'data')));

-- Which.
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
select pg_temp.ok('a spaces.json space is not deleted', pg_temp.try($$select miso.delete_space('ds-cat')$$) = 'P0002');
select pg_temp.ok('nor one with a folder, whatever its id', pg_temp.try($$select miso.delete_space('space-000000000000000000000000000000f0')$$) = 'P0002');
select pg_temp.ok('nor a space that is not there', pg_temp.try($$select miso.delete_space('space-00000000000000000000000000000000')$$) = 'P0002');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d0');
select pg_temp.ok('nor a subspace, for an owner either', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'sub'))) = 'P0002');
reset role;

-- Records block it, on the space or on a subspace, and nothing is touched.
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
select pg_temp.ok('the dialog is told what goes and what blocks',
  (select d = '{"subspaces": 1, "tabs": 3, "widgets": 2, "records": 1, "collections": [{"name": "ds-notes", "records": 1}]}'::jsonb
     from miso.space_deletion((select id from made where label = 'test')) d));
select pg_temp.ok('a record on a subspace blocks the delete', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'test'))) = '23503');
select pg_temp.ok('a record on the space blocks it', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'data'))) = '23503');
reset role;
select pg_temp.ok('the refused delete changed nothing',
  (select count(*) from miso.spaces where id in (select id from made)) = 3
  and (select count(*) from miso.records where collection = 'ds-notes' and space_id is not null) = 2
  and (select cardinality(disabled_space_ids) from miso.connectors where id = '00000000-0000-0000-0000-0000000007c0') = 3);

-- Without records it goes, with everything that hangs on it.
delete from miso.records where collection = 'ds-notes' and key = 'n1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
select pg_temp.ok('an admin deletes a space with no records', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'test'))) = '1');
reset role;
select pg_temp.ok('the space and its subspace are gone', not exists (select 1 from miso.spaces where id in (select id from made where label in ('test', 'sub'))));
select pg_temp.ok('with their tabs, layout and access rule',
  not exists (select 1 from miso.tabs where space_id in (select id from made where label in ('test', 'sub')))
  and not exists (select 1 from miso.space_layouts where space_id in (select id from made where label in ('test', 'sub')))
  and not exists (select 1 from miso.space_access where space_id in (select id from made where label in ('test', 'sub'))));
select pg_temp.ok('connectors no longer name them, and keep the others',
  (select disabled_space_ids = '{ds-cat}' from miso.connectors where id = '00000000-0000-0000-0000-0000000007c0'));
select pg_temp.ok('no record lost its space', not exists (select 1 from miso.records where collection = 'ds-notes' and space_id is null));
select pg_temp.ok('the other space and its record are untouched',
  (select count(*) from miso.records r join made m on m.id = r.space_id where m.label = 'data') = 1);
select pg_temp.ok('usage events stay', exists (select 1 from miso.usage_events where session_id = '00000000-0000-0000-0000-0000000007e0'));
select pg_temp.ok('the change history says who deleted it, and the subspace',
  (select count(*) from miso.change_history h
    where h.source = 'space' and h.action = 'delete' and h.actor = '00000000-0000-0000-0000-0000000007d1'
      and h.key in (select id from made where label in ('test', 'sub'))) = 2);
select pg_temp.ok('and no tab rows for the tabs that went with it',
  not exists (select 1 from miso.change_history h where h.source = 'tab' and h.action = 'delete' and h.space_id in (select id from made where label in ('test', 'sub'))));

-- The slug is free again.
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
select pg_temp.ok('a new space takes the old slug', (select s.slug = (select slug from made where label = 'test') from miso.create_space('DS Test', null) s));
reset role;

-- An admin cannot delete a space only owners see.
delete from miso.records where collection = 'ds-notes';
insert into miso.space_access (space_id, tiers) select id, '{}'::app.tier[] from made where label = 'data';
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d1');
select pg_temp.ok('an admin cannot delete a space only owners see', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'data'))) = '42501');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000007d0');
select pg_temp.ok('its owner can', pg_temp.try(format('select miso.delete_space(%L)', (select id from made where label = 'data'))) = '1');
reset role;
rollback;
