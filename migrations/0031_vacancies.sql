CREATE TABLE vacancy (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  data_json TEXT NOT NULL CHECK (json_valid(data_json) AND json_type(data_json) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX vacancy_org_updated_idx ON vacancy (org_id, updated_at DESC, id);
