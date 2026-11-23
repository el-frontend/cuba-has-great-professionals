CREATE TABLE contact_thread (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES professional_profile(id) ON DELETE CASCADE,
  vacancy_id TEXT REFERENCES vacancy(id) ON DELETE SET NULL,
  organization_name TEXT NOT NULL,
  professional_name TEXT NOT NULL,
  start_request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  last_professional_notice_at INTEGER NOT NULL,
  last_company_notice_at INTEGER,
  UNIQUE (org_id, profile_id),
  UNIQUE (org_id, start_request_id)
);

CREATE INDEX contact_thread_by_org ON contact_thread (org_id, updated_at DESC, id);
CREATE INDEX contact_thread_by_profile ON contact_thread (profile_id, updated_at DESC, id);

CREATE TABLE contact_message (
  sequence INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL REFERENCES contact_thread(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('company', 'professional')),
  request_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL,
  UNIQUE (thread_id, author, request_id)
);

CREATE INDEX contact_message_by_thread ON contact_message (thread_id, sequence);

CREATE TABLE contact_daily_usage (
  org_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  started INTEGER NOT NULL CHECK (started BETWEEN 1 AND 10),
  PRIMARY KEY (org_id, day)
);

CREATE TABLE contact_report (
  id TEXT PRIMARY KEY NOT NULL,
  thread_id TEXT NOT NULL UNIQUE REFERENCES contact_thread(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'suspended')),
  created_at INTEGER NOT NULL,
  review_reason TEXT,
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  CHECK ((status = 'pending') = (reviewed_at IS NULL)),
  CHECK ((review_reason IS NULL) = (reviewed_at IS NULL))
);

CREATE INDEX contact_report_queue ON contact_report ((status <> 'pending'), created_at DESC, id);
