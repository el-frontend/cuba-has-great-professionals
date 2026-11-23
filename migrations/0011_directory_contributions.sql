CREATE TABLE directory_contribution (
  id TEXT NOT NULL PRIMARY KEY,
  submission_id TEXT NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('remote_cuba', 'visa_sponsorship')),
  source_url TEXT,
  source_domain TEXT,
  explanation TEXT,
  follow_up_email TEXT,
  rate_key TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'grouped', 'discarded')),
  company_id TEXT REFERENCES directory_company (id),
  grouped_into_id TEXT REFERENCES directory_contribution (id),
  resolution_note TEXT,
  closed_at TEXT,
  CHECK (source_url IS NOT NULL OR explanation IS NOT NULL),
  CHECK ((status = 'accepted') = (company_id IS NOT NULL)),
  CHECK ((status = 'grouped') = (grouped_into_id IS NOT NULL)),
  CHECK ((status = 'pending') = (closed_at IS NULL))
);

CREATE INDEX directory_contribution_rate ON directory_contribution (rate_key, created_at) WHERE rate_key IS NOT NULL;
CREATE INDEX directory_contribution_queue ON directory_contribution ((status <> 'pending'), created_at DESC, id);
CREATE INDEX directory_contribution_contact_expiry ON directory_contribution (closed_at) WHERE follow_up_email IS NOT NULL;
