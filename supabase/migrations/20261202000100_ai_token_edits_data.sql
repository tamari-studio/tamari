-- Connection tokens that may change shared records (the MCP tools create_record and update_record,
-- app/server/mcp-record-tools.ts).
--
-- A token made before this, or made without the switch, stays read-only for records: the column
-- defaults to false. A token with it on writes as its member, in that member's own session, so
-- row level security on miso.records decides what they may change, as it does in the app.
--
--  * miso.ai_tokens.edits_data: set once, when the token is made, by any member for their own
--    token (ai_tokens_insert_own); nobody can change it later (no update grant).
--  * miso.ai_token_edits_data(hash): whether a token has it, for the vault account only, like
--    miso.ai_token_edits_spaces().
--
-- Adds a column and a function. Nothing is dropped or renamed.

alter table miso.ai_tokens add column edits_data boolean not null default false;

comment on column miso.ai_tokens.edits_data is
  'The token may add and change shared records over MCP (Settings, "May change data").';

grant select (edits_data) on miso.ai_tokens to authenticated;
grant insert (edits_data) on miso.ai_tokens to authenticated;

create function miso.ai_token_edits_data(p_hash text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if not miso.is_service() then
    raise exception 'only the miso service account can look up connection tokens' using errcode = '42501';
  end if;
  return coalesce((select t.edits_data from miso.ai_tokens t where t.token_hash = p_hash), false);
end
$fn$;

comment on function miso.ai_token_edits_data(text) is
  'Whether the connection token with this SHA-256 may change shared records. For the vault account only.';

revoke all on function miso.ai_token_edits_data(text) from public, anon;
grant execute on function miso.ai_token_edits_data(text) to authenticated;
