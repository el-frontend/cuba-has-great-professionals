CREATE TABLE profile_evidence (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES professional_profile(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  value TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  scope TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  operator_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  consent INTEGER NOT NULL DEFAULT 0 CHECK(consent IN(0,1)),
  invalidated_at TEXT
);
CREATE INDEX profile_evidence_profile ON profile_evidence(profile_id,verified_at);
CREATE TABLE profile_removal (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL UNIQUE,
  requested_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES user(id) ON DELETE SET NULL
);
CREATE INDEX profile_removal_queue ON profile_removal(resolved_at,requested_at);
