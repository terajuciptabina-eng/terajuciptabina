-- Preserve legacy owner identifiers even when an account row is absent.
-- This lets orphaned project-control records be imported losslessly without
-- inventing an account or violating the D1 account foreign key.
ALTER TABLE tw_app_records ADD COLUMN owner_legacy_id TEXT;
CREATE INDEX IF NOT EXISTS tw_app_records_owner_legacy
  ON tw_app_records(owner_legacy_id, record_type, planner_type);
