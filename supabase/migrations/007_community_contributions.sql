-- Migration 007: Community Record Contribution Center (Hardened & Complete)
CREATE TABLE IF NOT EXISTS historical_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contributor_user_id TEXT NOT NULL,
  contributor_name TEXT NOT NULL,
  module_type TEXT NOT NULL DEFAULT 'ancestor',
  full_name TEXT NOT NULL,
  first_name TEXT,
  middle_name TEXT,
  surname TEXT,
  maiden_name TEXT,
  birth_date TEXT,
  birth_place TEXT,
  death_date TEXT,
  death_place TEXT,
  event_date TEXT,
  event_location TEXT,
  source_title TEXT NOT NULL,
  source_url TEXT,
  original_location TEXT NOT NULL,
  description TEXT,
  licensing_info TEXT NOT NULL,
  rights_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  transcript TEXT,
  document_data TEXT,
  document_name TEXT,
  document_mime_type TEXT,
  document_size_bytes INTEGER,
  dedupe_hash TEXT,
  published_record_id UUID,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'needs_correction')),
  admin_notes TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Upgrade existing installations cleanly if table already existed from an earlier draft
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS rights_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS privacy_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS document_name TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS document_mime_type TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS document_size_bytes INTEGER;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS dedupe_hash TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS published_record_id UUID;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS source_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS source_verified_by TEXT;
ALTER TABLE historical_contributions ADD COLUMN IF NOT EXISTS source_verified_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_historical_contributions_status ON historical_contributions(status);
CREATE INDEX IF NOT EXISTS idx_historical_contributions_user ON historical_contributions(contributor_user_id);
CREATE INDEX IF NOT EXISTS idx_historical_contributions_name ON historical_contributions(full_name);
CREATE INDEX IF NOT EXISTS idx_historical_contributions_dedupe ON historical_contributions(dedupe_hash);

-- Enable Row Level Security and lock down direct public access.
-- All reads/writes go through the authenticated Express server using the service_role key
-- so unapproved submissions and contributor metadata are never exposed directly.
ALTER TABLE historical_contributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can insert their own contributions" ON historical_contributions;
DROP POLICY IF EXISTS "Users can view own or approved contributions" ON historical_contributions;
DROP POLICY IF EXISTS "Admins or owners can update contributions" ON historical_contributions;
DROP POLICY IF EXISTS "Service role full access to contributions" ON historical_contributions;

CREATE POLICY "Service role full access to contributions"
  ON historical_contributions
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
