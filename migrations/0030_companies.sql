CREATE TABLE organization (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  country_code TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'suspended')),
  modalities TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(modalities) AND json_type(modalities) = 'array'),
  review_reason TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  directory_id TEXT REFERENCES directory_company (id) ON DELETE SET NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX organization_review_queue ON organization ((status <> 'pending'), updated_at DESC, id);

CREATE TABLE organization_member (
  org_id TEXT NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'recruiter')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE UNIQUE INDEX organization_one_owner ON organization_member (org_id) WHERE role = 'owner';
CREATE INDEX organization_member_by_user ON organization_member (user_id, org_id);

CREATE TABLE organization_invite (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_by TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  CHECK (expires_at > created_at),
  CHECK (accepted_by IS NULL OR accepted_at IS NOT NULL),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX organization_invite_by_recipient ON organization_invite (org_id, email, created_at DESC, id);
CREATE INDEX organization_invite_by_creator ON organization_invite (created_by, created_at);
CREATE INDEX organization_invite_by_org ON organization_invite (org_id, created_at);

CREATE TABLE organization_review (
  audit_id TEXT NOT NULL PRIMARY KEY REFERENCES audit_event (id),
  org_id TEXT NOT NULL REFERENCES organization (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  status TEXT NOT NULL CHECK (status IN ('verified', 'suspended')),
  reason TEXT NOT NULL,
  directory_id TEXT REFERENCES directory_company (id) ON DELETE SET NULL,
  UNIQUE (org_id, revision)
);
