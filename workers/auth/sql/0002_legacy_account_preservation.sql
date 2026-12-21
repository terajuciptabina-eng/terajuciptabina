ALTER TABLE tw_accounts ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tw_accounts ADD COLUMN legacy_record_json TEXT;
ALTER TABLE tw_accounts ADD COLUMN legacy_status TEXT NOT NULL DEFAULT 'new';
CREATE INDEX IF NOT EXISTS tw_accounts_legacy_status ON tw_accounts(legacy_status,role);
