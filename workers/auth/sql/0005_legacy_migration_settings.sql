CREATE TABLE IF NOT EXISTS tw_legacy_migration_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO tw_legacy_migration_settings(key, value)
VALUES ('notifications_paused', 'false');
