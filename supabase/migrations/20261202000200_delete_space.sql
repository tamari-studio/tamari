-- Delete a space that was made in the app (20261117000100_manual_spaces): an admin or owner takes a
-- test space out of the sidebar again on Settings → Organisation. Only such a space: one from
-- spaces.json would come back with the next sync (miso.sync_spaces), and a subspace has its own
-- function (miso.delete_subspace).
--
--   miso.space_deletion(space)  what a delete would take along, for the confirm dialog.
--   miso.delete_space(space)    the delete, in one transaction.
--
-- What goes with the space:
--   * its tabs, widget layout and Space access rule, and the grants that let it use someone's
--     personal connector (miso.tabs, space_layouts, space_access, connector_grants: on delete cascade);
--   * its subspaces, with their tabs and widget layouts (miso.spaces.parent_id: on delete cascade);
--   * its id in every connector's "off for these spaces" list (connectors.disabled_space_ids has no
--     foreign key, so it is taken out here);
--   * proposals that name it (space_proposals: on delete cascade). There are none in practice: a
--     proposal is about a folder's code, and this space has no folder.
--
-- What stays:
--   * Shared records. The delete is refused while the space or one of its subspaces holds any:
--     records.space_id is "on delete set null", and a record with no space is every member's, so a
--     delete would hand a limited space's data to everyone. Nothing is deleted or moved for the
--     caller; they are told how many records there are and in which collections.
--   * The change history (no foreign key on purpose, see 20261123000200_change_history). The delete
--     itself is logged there by the spaces_history trigger, one row for the space and one for each
--     subspace. Rows of a space that no longer exists are read by owners only.
--   * Usage events (no foreign key). They leave the Usage page with the space and are trimmed after
--     90 days like all the others.
--
-- The slug is free again at once: miso.create_space() and miso.create_subspace() only look at rows
-- that exist, and miso.sync_spaces() has no row left to move to `freed-…`.
--
-- Members still have no delete on miso.spaces (row level security and the grants are unchanged);
-- these two functions check the caller themselves. Adds two functions, nothing else.

-- The top-level, folderless, app-made space with this id, or nothing. With p_lock, the row and its
-- subspaces are locked: a record saved on one of them at the same moment waits (its foreign key
-- takes a key share lock on the space row) and is then counted, or fails because the space is gone.
create function miso.app_made_space(p_space text, p_lock boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if not (miso.is_member() and app.has_at_least('admin'::app.tier) and miso.sees_space(p_space)) then
    raise exception 'only admins and owners delete a space they see' using errcode = '42501';
  end if;
  if p_lock then
    perform 1 from miso.spaces s
      where s.id = p_space and s.id ~ '^space-[0-9a-f]{32}$' and s.folder is null and s.parent_id is null
        for update;
  else
    perform 1 from miso.spaces s
      where s.id = p_space and s.id ~ '^space-[0-9a-f]{32}$' and s.folder is null and s.parent_id is null;
  end if;
  if not found then
    raise exception 'no such space made in the app' using errcode = 'P0002';
  end if;
  if p_lock then
    perform 1 from miso.spaces c where c.parent_id = p_space for update;
  end if;
  -- A space with a folder under it (a draft copy) can't happen: a copy hangs under the space whose
  -- folder it copies. Refused all the same, so code is never deleted from the database alone.
  if exists (select 1 from miso.spaces c where c.parent_id = p_space and c.folder is not null) then
    raise exception 'a space under it has a folder' using errcode = '0A000';
  end if;
  return true;
end
$fn$;

revoke all on function miso.app_made_space(text, boolean) from public, anon, authenticated;

create function miso.space_deletion(p_space text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ids text[];
begin
  perform miso.app_made_space(p_space, false);
  select array_agg(s.id) into v_ids from miso.spaces s where s.id = p_space or s.parent_id = p_space;
  return jsonb_build_object(
    'subspaces', cardinality(v_ids) - 1,
    'tabs', (select count(*) from miso.tabs t where t.space_id = any (v_ids)),
    'widgets', (select coalesce(sum(jsonb_array_length(l.widgets)), 0) from miso.space_layouts l where l.space_id = any (v_ids)),
    'records', (select count(*) from miso.records r where r.space_id = any (v_ids)),
    -- The biggest first; the dialog names a few.
    'collections', (
      select coalesce(jsonb_agg(jsonb_build_object('name', c.collection, 'records', c.n) order by c.n desc, c.collection), '[]'::jsonb)
        from (
          select r.collection, count(*) as n from miso.records r
           where r.space_id = any (v_ids)
           group by r.collection
           order by n desc, r.collection
           limit 20
        ) c
    )
  );
end
$fn$;

comment on function miso.space_deletion(text) is
  'What deleting a space made in the app would take along (tabs, widgets, subspaces) and the shared records that block it. Admins and owners.';

create function miso.delete_space(p_space text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ids text[];
  v_records bigint;
begin
  perform miso.app_made_space(p_space, true);
  select array_agg(s.id) into v_ids from miso.spaces s where s.id = p_space or s.parent_id = p_space;
  select count(*) into v_records from miso.records r where r.space_id = any (v_ids);
  if v_records > 0 then
    raise exception 'the space still holds % shared records', v_records
      using errcode = '23503', detail = v_records::text;
  end if;
  update miso.connectors c
     set disabled_space_ids = array(select x from unnest(c.disabled_space_ids) as x where x <> all (v_ids))
   where c.disabled_space_ids && v_ids;
  delete from miso.spaces where id = p_space;
end
$fn$;

comment on function miso.delete_space(text) is
  'Deletes a space made in the app with its tabs, widget layout, access rule and subspaces. Refused (23503, the count in the detail) while it holds shared records. Admins and owners.';

revoke all on function miso.space_deletion(text) from public, anon;
grant execute on function miso.space_deletion(text) to authenticated;
revoke all on function miso.delete_space(text) from public, anon;
grant execute on function miso.delete_space(text) to authenticated;
