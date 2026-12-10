CREATE TABLE evaluation_invitation_usage (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  recipient_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX evaluation_invitation_usage_org ON evaluation_invitation_usage (org_id, created_at);
CREATE INDEX evaluation_invitation_usage_recipient ON evaluation_invitation_usage (org_id, recipient_key, created_at);
CREATE INDEX evaluation_invitation_usage_expiry ON evaluation_invitation_usage (created_at);
