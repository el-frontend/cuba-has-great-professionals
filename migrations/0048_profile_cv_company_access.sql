ALTER TABLE profile_document ADD COLUMN share_with_companies INTEGER NOT NULL DEFAULT 0
  CHECK (share_with_companies IN (0, 1));
