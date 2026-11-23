CREATE TABLE evaluation_invitation_tokens (
  token_hash TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT
);

CREATE INDEX evaluation_invitation_tokens_case ON evaluation_invitation_tokens (case_id);

CREATE TABLE evaluation_candidate_sessions (
  token_hash TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX evaluation_candidate_sessions_case ON evaluation_candidate_sessions (case_id);

CREATE TABLE evaluation_candidate_decision (
  case_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_case(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  response TEXT NOT NULL CHECK (response IN ('accept', 'decline')),
  disclosure_version TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE TABLE evaluation_reaccess_limit (
  bucket_key TEXT NOT NULL PRIMARY KEY,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0),
  last_request_id TEXT NOT NULL
);

CREATE INDEX evaluation_reaccess_limit_expiry ON evaluation_reaccess_limit (expires_at);

CREATE TRIGGER evaluation_revoke_candidate_credentials
AFTER UPDATE OF candidate_user_id, participation ON evaluation_case
WHEN (OLD.candidate_user_id IS NULL AND NEW.candidate_user_id IS NOT NULL)
  OR (OLD.participation <> 'withdrawn' AND NEW.participation = 'withdrawn')
BEGIN
  UPDATE evaluation_invitation_tokens SET revoked_at = NEW.updated_at
  WHERE case_id = NEW.id AND revoked_at IS NULL;
  UPDATE evaluation_candidate_sessions SET revoked_at = NEW.updated_at
  WHERE case_id = NEW.id AND revoked_at IS NULL;
END;
