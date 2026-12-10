ALTER TABLE evaluation_material ADD COLUMN attachment_bytes INTEGER
  CHECK (attachment_bytes IS NULL OR attachment_bytes > 0);
