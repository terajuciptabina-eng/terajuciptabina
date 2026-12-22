-- Lossless staging store for moving legacy application JSON out of GitHub Contents.
-- Large source records are stored as bounded chunks; never assume one D1 row per file.
CREATE TABLE IF NOT EXISTS tw_app_records (
  source_path TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  owner_account_id TEXT,
  owner_role TEXT CHECK(owner_role IS NULL OR owner_role IN ('homeowner','contractor')),
  planner_type TEXT CHECK(planner_type IS NULL OR planner_type IN ('build','renovation')),
  country TEXT,
  source_commit_sha TEXT,
  source_sha256 TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  payload_bytes INTEGER NOT NULL CHECK(payload_bytes >= 0),
  chunk_count INTEGER NOT NULL CHECK(chunk_count > 0),
  migration_status TEXT NOT NULL DEFAULT 'staged'
    CHECK(migration_status IN ('staged','verified','active','failed')),
  imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(owner_account_id) REFERENCES tw_accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS tw_app_records_owner
  ON tw_app_records(owner_account_id, record_type, planner_type);
CREATE INDEX IF NOT EXISTS tw_app_records_status
  ON tw_app_records(migration_status, record_type);

CREATE TABLE IF NOT EXISTS tw_app_record_chunks (
  source_path TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
  chunk_count INTEGER NOT NULL CHECK(chunk_count > 0),
  payload TEXT NOT NULL,
  PRIMARY KEY(source_path, chunk_index),
  FOREIGN KEY(source_path) REFERENCES tw_app_records(source_path) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS tw_app_record_chunks_lookup
  ON tw_app_record_chunks(source_path, chunk_index);

CREATE TABLE IF NOT EXISTS tw_data_migration_runs (
  run_id TEXT PRIMARY KEY,
  source_ref TEXT NOT NULL,
  source_commit_sha TEXT,
  status TEXT NOT NULL CHECK(status IN ('planned','running','verified','failed','rolled_back')),
  planned_records INTEGER NOT NULL DEFAULT 0,
  imported_records INTEGER NOT NULL DEFAULT 0,
  verified_records INTEGER NOT NULL DEFAULT 0,
  failed_records INTEGER NOT NULL DEFAULT 0,
  counts_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  last_error TEXT
);
