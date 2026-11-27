CREATE TABLE directory_reference_approval (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL,
  contribution_id TEXT REFERENCES directory_contribution(id) ON DELETE SET NULL,
  reviewed_by TEXT REFERENCES user(id) ON DELETE SET NULL,
  approved_at TEXT NOT NULL,
  FOREIGN KEY (company_id, revision, kind) REFERENCES directory_modality(company_id, revision, kind) ON DELETE CASCADE
);

CREATE INDEX directory_reference_revision ON directory_reference_approval(company_id, revision, kind);
CREATE INDEX directory_reference_contribution ON directory_reference_approval(contribution_id, revision);
ALTER TABLE directory_publication ADD COLUMN reason TEXT;
