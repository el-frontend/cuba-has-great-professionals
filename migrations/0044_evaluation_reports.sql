CREATE TABLE evaluation_report_draft (
  case_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_case(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (json_valid(body) AND json_type(body) = 'object'),
  updated_at TEXT NOT NULL
);

CREATE TABLE evaluation_report_notes (
  case_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_case(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE evaluation_report (
  case_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_case(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (json_valid(body) AND json_type(body) = 'object'),
  published_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  published_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE evaluation_report_fact (
  case_id TEXT NOT NULL REFERENCES evaluation_report(case_id) ON DELETE CASCADE,
  fact_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  body TEXT NOT NULL,
  PRIMARY KEY (case_id, fact_id)
);

CREATE TABLE evaluation_outcome (
  case_id TEXT NOT NULL REFERENCES evaluation_case(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('next_round', 'offer', 'hired')),
  recorded_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (case_id, outcome)
);

CREATE TABLE evaluation_privacy_request (
  id TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('correction', 'deletion')),
  fact_id TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'denied')),
  requested_at TEXT NOT NULL,
  resolution_note TEXT,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  CHECK ((kind = 'correction') = (fact_id IS NOT NULL)),
  CHECK ((status = 'pending') = (resolved_at IS NULL))
);

CREATE INDEX evaluation_privacy_request_case ON evaluation_privacy_request(case_id, requested_at DESC, id);
CREATE UNIQUE INDEX evaluation_privacy_pending ON evaluation_privacy_request(case_id, kind, COALESCE(fact_id, ''))
WHERE status = 'pending';

CREATE TABLE evaluation_report_rectification (
  request_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_privacy_request(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES evaluation_report(case_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 1),
  previous_text TEXT NOT NULL,
  corrected_text TEXT NOT NULL,
  rectified_at TEXT NOT NULL,
  UNIQUE(case_id, revision)
);

ALTER TABLE evaluation_case ADD COLUMN invitation_purged_at TEXT;
CREATE INDEX evaluation_case_invitation_retention ON evaluation_case(invitation_expires_at, id)
WHERE invitation_purged_at IS NULL AND participation IN ('invited', 'expired');
