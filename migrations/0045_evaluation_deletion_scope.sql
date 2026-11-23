ALTER TABLE evaluation_privacy_request ADD COLUMN scope TEXT
  CHECK (scope IS NULL OR (kind = 'deletion' AND scope IN ('materials', 'case')));

UPDATE evaluation_privacy_request
SET scope = CASE WHEN status = 'accepted' THEN 'case' ELSE 'materials' END
WHERE kind = 'deletion';

DROP INDEX evaluation_privacy_pending;
CREATE UNIQUE INDEX evaluation_privacy_pending ON evaluation_privacy_request(
  case_id, kind, COALESCE(fact_id, ''), COALESCE(scope, '')
) WHERE status = 'pending';

CREATE TRIGGER evaluation_privacy_scope_insert
BEFORE INSERT ON evaluation_privacy_request
WHEN (NEW.kind = 'deletion') <> (NEW.scope IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'evaluation_privacy_scope_required');
END;

CREATE TRIGGER evaluation_privacy_scope_update
BEFORE UPDATE OF scope, kind ON evaluation_privacy_request
WHEN (NEW.kind = 'deletion') <> (NEW.scope IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'evaluation_privacy_scope_required');
END;

CREATE TABLE evaluation_material_deletion (
  object_key TEXT NOT NULL PRIMARY KEY,
  request_id TEXT REFERENCES evaluation_privacy_request(id) ON DELETE SET NULL,
  available_at TEXT NOT NULL
);

CREATE INDEX evaluation_material_deletion_available ON evaluation_material_deletion(available_at, object_key);

INSERT INTO evaluation_material_deletion (object_key, request_id, available_at)
SELECT m.object_key, p.id, max(COALESCE(m.reservation_expires_at, p.resolved_at), p.resolved_at)
FROM evaluation_material m JOIN evaluation_privacy_request p ON p.id = (
  SELECT id FROM evaluation_privacy_request WHERE case_id = m.case_id AND scope = 'case' AND status = 'accepted'
  ORDER BY resolved_at DESC, id LIMIT 1
)
WHERE m.state = 'abandoned' AND m.object_key IS NOT NULL;

DELETE FROM evaluation_material
WHERE state = 'abandoned' AND EXISTS (
  SELECT 1 FROM evaluation_privacy_request p
  WHERE p.case_id = evaluation_material.case_id AND p.scope = 'case' AND p.status = 'accepted'
);

ALTER TABLE evaluation_report_rectification ADD COLUMN company_amendment TEXT
  CHECK (company_amendment IS NULL OR length(company_amendment) BETWEEN 1 AND 3000);
