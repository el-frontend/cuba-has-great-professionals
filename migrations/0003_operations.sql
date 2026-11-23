CREATE TABLE audit_event (
  id TEXT NOT NULL PRIMARY KEY,
  actor_id TEXT REFERENCES "user" (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX audit_event_entity ON audit_event (entity_type, entity_id, at);

CREATE TABLE mail_outbox (
  id TEXT NOT NULL PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  ciphertext TEXT,
  iv TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  available_at TEXT NOT NULL,
  retry_until TEXT,
  claim_token TEXT,
  delivery_uncertain INTEGER NOT NULL DEFAULT 0 CHECK (delivery_uncertain IN (0, 1)),
  provider_id TEXT,
  failure_code TEXT,
  CHECK ((ciphertext IS NOT NULL) = (status IN ('pending', 'sending'))),
  CHECK ((iv IS NOT NULL) = (ciphertext IS NOT NULL)),
  CHECK ((claim_token IS NOT NULL) = (status = 'sending')),
  CHECK ((provider_id IS NOT NULL) = (status = 'sent')),
  CHECK ((failure_code IS NOT NULL) = (status = 'failed'))
);

CREATE INDEX mail_outbox_available ON mail_outbox (available_at, id) WHERE status IN ('pending', 'sending');
