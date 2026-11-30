-- Space proposals: why one was turned down as a code, who made it, and what it rests on.
--
--  * reason_code: one of a short list, next to the free-text reason. An admin picks it with one
--    click when rejecting; a planner can count "duplicate" or "wrong data" without reading prose.
--  * origin: 'person' or 'agent'. A label only: it grants nothing and no policy reads it. An
--    agent says so itself when it sends a proposal, so reviewers can tell the two apart.
--  * evidence: for an agent's proposal, the rows it rests on (short lines of text), so the
--    reviewer sees why it was made. At most 20 lines and 8,000 characters.
--
-- Row level security and the grants stay as they are: admins and owners read every row, an author
-- their own, and only the service account writes (20261124000200_space_proposals). Adds three
-- columns; nothing is dropped or renamed.

SET LOCAL lock_timeout = '10s';

alter table miso.space_proposals
  add column reason_code text
    constraint space_proposals_reason_code_check check (reason_code in ('duplicate', 'not_needed', 'wrong_data', 'access', 'quality', 'other')),
  add column origin text not null default 'person'
    constraint space_proposals_origin_check check (origin in ('person', 'agent')),
  add column evidence jsonb
    constraint space_proposals_evidence_shape check (
      evidence is null
      or (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) between 1 and 20 and char_length(evidence::text) <= 8000)
    );

comment on column miso.space_proposals.reason_code is 'Why it was rejected, as one of a fixed list; the free-text reason says the rest. Null when not rejected, or rejected with words only.';
comment on column miso.space_proposals.origin is 'person or agent, as the sender said. A label for reviewers; it grants nothing.';
comment on column miso.space_proposals.evidence is 'For an agent''s proposal: the lines of evidence it rests on, a JSON array of strings.';
