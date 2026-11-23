CREATE TABLE evaluation_offer (
  case_id TEXT NOT NULL REFERENCES evaluation_case (id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  scope TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  delivery_target TEXT NOT NULL,
  offered_at TEXT NOT NULL,
  offered_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  approved_at TEXT,
  approved_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  PRIMARY KEY (case_id, version),
  CHECK (approved_by IS NULL OR approved_at IS NOT NULL)
);

CREATE TABLE evaluation_payment (
  case_id TEXT NOT NULL PRIMARY KEY,
  offer_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested', 'paid', 'refund_pending', 'refunded', 'retained', 'cancelled')),
  invoice_reference TEXT,
  requested_at TEXT NOT NULL,
  requested_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  payment_reference TEXT UNIQUE,
  paid_at TEXT,
  recorded_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  refund_reference TEXT,
  resolution_reason TEXT,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  FOREIGN KEY (case_id, offer_version) REFERENCES evaluation_offer (case_id, version) ON DELETE CASCADE,
  CHECK ((payment_reference IS NOT NULL) = (paid_at IS NOT NULL)),
  CHECK ((paid_at IS NOT NULL) = (status IN ('paid', 'refund_pending', 'refunded', 'retained'))),
  CHECK (recorded_by IS NULL OR paid_at IS NOT NULL),
  CHECK ((refund_reference IS NOT NULL) = (status = 'refunded')),
  CHECK ((resolution_reason IS NOT NULL) = (resolved_at IS NOT NULL)),
  CHECK ((resolved_at IS NOT NULL) = (status IN ('refunded', 'retained'))),
  CHECK (resolved_by IS NULL OR resolved_at IS NOT NULL)
);

CREATE TABLE evaluation_cancellation (
  case_id TEXT NOT NULL PRIMARY KEY REFERENCES evaluation_case (id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  cancelled_at TEXT NOT NULL,
  cancelled_by TEXT REFERENCES "user" (id) ON DELETE SET NULL
);
