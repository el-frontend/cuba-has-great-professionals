CREATE TABLE evaluation_interview (
  id TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case (id) ON DELETE CASCADE,
  case_version INTEGER NOT NULL CHECK (case_version > 0),
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'change_requested', 'completed', 'cancelled')),
  starts_at TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  meeting_url TEXT,
  requested_change_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  scheduled_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  UNIQUE (case_id, case_version),
  CHECK (status <> 'change_requested' OR requested_change_at IS NOT NULL),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);

CREATE UNIQUE INDEX evaluation_interview_current
  ON evaluation_interview (case_id) WHERE status IN ('scheduled', 'change_requested', 'completed');

CREATE TABLE evaluation_material (
  id TEXT NOT NULL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES evaluation_case (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pdf', 'reference', 'text', 'cv')),
  state TEXT NOT NULL CHECK (state IN ('reserved', 'available', 'abandoned')),
  object_key TEXT UNIQUE,
  file_name TEXT,
  reference_url TEXT,
  body_text TEXT,
  source_cv_id TEXT,
  source_cv_version INTEGER CHECK (source_cv_version IS NULL OR source_cv_version > 0),
  consent_version TEXT NOT NULL,
  consent_recorded_at TEXT NOT NULL,
  reservation_expires_at TEXT,
  created_at TEXT NOT NULL,
  available_at TEXT,
  shared_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  CHECK (state <> 'reserved' OR (object_key IS NOT NULL AND reservation_expires_at IS NOT NULL AND available_at IS NULL)),
  CHECK (state <> 'available' OR available_at IS NOT NULL),
  CHECK (state = 'abandoned' OR (
    (kind IN ('pdf', 'cv')) = (object_key IS NOT NULL)
    AND (file_name IS NOT NULL) = (object_key IS NOT NULL)
    AND (kind = 'reference') = (reference_url IS NOT NULL)
    AND (kind = 'text') = (body_text IS NOT NULL)
    AND (kind = 'cv') = (source_cv_id IS NOT NULL)
    AND (source_cv_id IS NOT NULL) = (source_cv_version IS NOT NULL)
  ))
);

CREATE INDEX evaluation_material_by_case ON evaluation_material (case_id, state, created_at, id);
CREATE INDEX evaluation_material_cleanup ON evaluation_material (state, reservation_expires_at, id);

CREATE TRIGGER evaluation_close_interview_on_case_end
AFTER UPDATE OF case_status, participation ON evaluation_case
WHEN (OLD.case_status <> 'cancelled' AND NEW.case_status = 'cancelled')
  OR (OLD.participation <> 'withdrawn' AND NEW.participation = 'withdrawn')
BEGIN
  UPDATE evaluation_interview SET status = 'cancelled', cancelled_at = NEW.updated_at
  WHERE case_id = NEW.id AND status IN ('scheduled', 'change_requested');
END;

CREATE TRIGGER evaluation_reconcile_on_withdrawal
AFTER UPDATE OF participation ON evaluation_case
WHEN OLD.participation <> 'withdrawn' AND NEW.participation = 'withdrawn'
BEGIN
  UPDATE evaluation_payment
  SET status = CASE WHEN status = 'paid' THEN 'refund_pending' ELSE 'cancelled' END
  WHERE case_id = NEW.id AND status IN ('paid', 'requested');
END;
