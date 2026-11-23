CREATE TABLE directory_company (
  id TEXT NOT NULL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  status_version INTEGER NOT NULL DEFAULT 0 CHECK (status_version >= 0),
  current_revision INTEGER NOT NULL CHECK (current_revision > 0),
  published_revision INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status <> 'published' OR published_revision IS NOT NULL),
  CHECK (published_revision IS NULL OR published_revision <= current_revision)
);

CREATE INDEX directory_company_public ON directory_company (slug) WHERE status = 'published';

CREATE TABLE directory_revision (
  company_id TEXT NOT NULL REFERENCES directory_company (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  name TEXT NOT NULL,
  country_code TEXT NOT NULL,
  sector TEXT NOT NULL,
  site_url TEXT NOT NULL,
  site_domain TEXT NOT NULL,
  careers_url TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, revision)
);

CREATE INDEX directory_revision_domain ON directory_revision (site_domain, company_id, revision);

CREATE TABLE directory_modality (
  company_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('remote_cuba', 'visa_sponsorship')),
  basis TEXT NOT NULL CHECK (basis IN ('declared', 'prior_hire')),
  source_url TEXT,
  source_public INTEGER NOT NULL DEFAULT 0 CHECK (source_public IN (0, 1)),
  public_summary TEXT,
  reviewed_at TEXT,
  roles_json TEXT NOT NULL DEFAULT '[]',
  destination_countries_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (company_id, revision, kind),
  FOREIGN KEY (company_id, revision) REFERENCES directory_revision (company_id, revision) ON DELETE CASCADE
);

CREATE TABLE directory_vacancy (
  company_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (company_id, revision, kind, position),
  FOREIGN KEY (company_id, revision, kind) REFERENCES directory_modality (company_id, revision, kind) ON DELETE CASCADE
);

CREATE TABLE directory_careers_click (
  company_id TEXT NOT NULL REFERENCES directory_company (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (company_id, day)
);

CREATE TABLE directory_publication (
  audit_id TEXT NOT NULL PRIMARY KEY REFERENCES audit_event (id),
  company_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('published', 'archived')),
  FOREIGN KEY (company_id, revision) REFERENCES directory_revision (company_id, revision) ON DELETE CASCADE
);

CREATE INDEX directory_publication_company ON directory_publication (company_id, revision);
