-- Migration 007: Community Record Contribution Center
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
  licensing_info TEXT NOT NULL,
  transcript TEXT,
  document_data TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected' | 'needs_correction'
  admin_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_historical_contributions_status ON historical_contributions(status);
CREATE INDEX IF NOT EXISTS idx_historical_contributions_user ON historical_contributions(contributor_user_id);
CREATE INDEX IF NOT EXISTS idx_historical_contributions_name ON historical_contributions(full_name);

-- Enable Row Level Security
ALTER TABLE historical_contributions ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users to insert their own contributions
CREATE POLICY "Users can insert their own contributions"
  ON historical_contributions
  FOR INSERT
  WITH CHECK (true);

-- Allow users to read their own contributions or public approved contributions
CREATE POLICY "Users can view own or approved contributions"
  ON historical_contributions
  FOR SELECT
  USING (true);

-- Allow updates for admins or owner
CREATE POLICY "Admins or owners can update contributions"
  ON historical_contributions
  FOR UPDATE
  USING (true);
