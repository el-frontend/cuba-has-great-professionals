CREATE TABLE portfolio_review (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL REFERENCES professional_profile(id) ON DELETE CASCADE,
  profile_revision INTEGER NOT NULL CHECK (profile_revision > 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  submitted_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending','approved','changes_requested','rejected','withdrawn','superseded')
  ),
  decided_at TEXT,
  reviewed_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  reason TEXT,
  withdrawn_at TEXT,
  withdrawal_reason TEXT
);

CREATE UNIQUE INDEX portfolio_review_one_pending ON portfolio_review(profile_id) WHERE status = 'pending';
CREATE INDEX portfolio_review_queue ON portfolio_review(status, submitted_at DESC, id DESC);
CREATE INDEX portfolio_review_history ON portfolio_review(profile_id, submitted_at DESC, id DESC);

CREATE TABLE portfolio_publication (
  profile_id TEXT PRIMARY KEY NOT NULL REFERENCES professional_profile(id) ON DELETE CASCADE,
  review_id TEXT NOT NULL UNIQUE REFERENCES portfolio_review(id) ON DELETE CASCADE,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  published_at TEXT NOT NULL
);

CREATE INDEX portfolio_publication_latest ON portfolio_publication(published_at DESC, profile_id DESC);

INSERT INTO portfolio_review (id, profile_id, profile_revision, snapshot_json, submitted_at)
SELECT p.id, p.id, p.revision, json_object(
  'displayName', json_extract(p.data_json, '$.displayName'),
  'primaryRole', json_extract(p.data_json, '$.primaryRole'),
  'skills', json(json_extract(p.data_json, '$.skills')),
  'projects', json(CASE WHEN json_extract(p.data_json, '$.shareProjects') = 1
    THEN json_extract(p.data_json, '$.projects') ELSE '[]' END),
  'links', json(CASE WHEN json_extract(p.data_json, '$.shareLinks') = 1
    THEN json_extract(p.data_json, '$.links') ELSE '[]' END)
), p.public_portfolio_at
FROM professional_profile p JOIN searchable_profile_fields s ON s.profile_id = p.id
WHERE p.public_portfolio_at IS NOT NULL;

UPDATE professional_profile SET public_portfolio_at = NULL WHERE public_portfolio_at IS NOT NULL;
