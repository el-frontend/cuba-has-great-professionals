CREATE TABLE saved_profile (
  org_id TEXT NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES professional_profile (id) ON DELETE CASCADE,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (org_id, profile_id)
);

CREATE INDEX saved_profile_by_profile ON saved_profile (profile_id);
