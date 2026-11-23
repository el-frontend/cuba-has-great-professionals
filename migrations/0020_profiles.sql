CREATE TABLE professional_profile (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES user(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  visibility TEXT NOT NULL CHECK(visibility IN ('private','visible','paused')),
  contact_allowed INTEGER NOT NULL CHECK(contact_allowed IN (0,1)),
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  filters_json TEXT NOT NULL CHECK(json_valid(filters_json)),
  mutation_id TEXT NOT NULL,
  removal_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX profile_visible ON professional_profile(id) WHERE visibility='visible' AND removal_id IS NULL;
CREATE VIEW searchable_profile_fields AS
SELECT p.id AS profile_id, json_extract(filters_json,'$.primaryRole') AS primary_role,
  json_extract(filters_json,'$.level') AS level, json_extract(filters_json,'$.skills') AS skills_json,
  json_extract(filters_json,'$.languages') AS languages_json, json_extract(filters_json,'$.availableFrom') AS available_from,
  json_extract(filters_json,'$.timeZone') AS time_zone, json_extract(filters_json,'$.modalities') AS modalities_json
FROM professional_profile p JOIN user u ON u.id=p.user_id
WHERE p.visibility='visible' AND p.removal_id IS NULL AND u.status='active' AND u.emailVerified=1;
