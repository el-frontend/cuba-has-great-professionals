ALTER TABLE professional_profile ADD COLUMN cv_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE professional_profile ADD COLUMN cv_id TEXT;
CREATE UNIQUE INDEX profile_current_document ON professional_profile(cv_id) WHERE cv_id IS NOT NULL;
CREATE TABLE profile_document (
  id TEXT PRIMARY KEY,
  profile_id TEXT REFERENCES professional_profile(id) ON DELETE SET NULL,
  upload_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE CHECK (object_key LIKE 'profile-cvs/%'),
  file_name TEXT NOT NULL,
  content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
  expected_version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('preparing','current','detached')),
  created_at TEXT NOT NULL,
  retry_after TEXT NOT NULL DEFAULT '',
  UNIQUE(profile_id, upload_id)
);
CREATE INDEX profile_document_cleanup ON profile_document(state,retry_after,created_at);
CREATE INDEX profile_orphan_document ON profile_document(state) WHERE profile_id IS NULL;
