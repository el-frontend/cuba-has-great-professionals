CREATE TABLE evaluation_case (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  organization_name TEXT NOT NULL,
  vacancy_id TEXT NOT NULL REFERENCES vacancy(id),
  vacancy_snapshot TEXT NOT NULL CHECK (json_valid(vacancy_snapshot) AND json_type(vacancy_snapshot) = 'object'),
  criteria TEXT NOT NULL CHECK (json_valid(criteria) AND json_type(criteria) = 'array'),
  candidate_origin TEXT NOT NULL CHECK (candidate_origin IN ('profile', 'external')),
  candidate_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  candidate_profile_id TEXT REFERENCES professional_profile(id) ON DELETE SET NULL,
  candidate_contact_email TEXT,
  candidate_name TEXT,
  candidate_reference_url TEXT,
  case_status TEXT NOT NULL CHECK (case_status IN ('open', 'cancelled', 'delivered')),
  participation TEXT NOT NULL CHECK (participation IN ('invited', 'accepted', 'declined', 'expired', 'withdrawn')),
  invitation_expires_at TEXT NOT NULL,
  evaluator_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  last_command_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX evaluation_case_company ON evaluation_case (org_id, updated_at DESC, id);
CREATE INDEX evaluation_case_candidate ON evaluation_case (candidate_user_id, updated_at DESC, id);
CREATE INDEX evaluation_case_operator ON evaluation_case (evaluator_user_id, updated_at DESC, id);

CREATE TABLE evaluation_command_receipt (
  command_id TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  created_at TEXT NOT NULL,
  UNIQUE (scope, idempotency_key)
);

CREATE TRIGGER evaluation_command_must_apply
BEFORE INSERT ON evaluation_command_receipt
WHEN NOT EXISTS (
  SELECT 1 FROM evaluation_case
  WHERE id = NEW.case_id AND last_command_id = NEW.command_id AND version = NEW.version
)
BEGIN
  SELECT RAISE(ABORT, 'evaluation_command_not_applied');
END;
