ALTER TABLE professional_profile ADD COLUMN public_portfolio_at TEXT;

CREATE INDEX profile_public_portfolio_latest
  ON professional_profile (public_portfolio_at DESC, id DESC)
  WHERE public_portfolio_at IS NOT NULL AND visibility = 'visible' AND removal_id IS NULL;
