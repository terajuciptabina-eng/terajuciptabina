CREATE TABLE IF NOT EXISTS tw_legacy_record_chunks (
 account_id TEXT NOT NULL REFERENCES tw_accounts(id) ON DELETE CASCADE,
 chunk_index INTEGER NOT NULL,
 chunk_count INTEGER NOT NULL,
 payload TEXT NOT NULL,
 PRIMARY KEY(account_id,chunk_index)
);
CREATE INDEX IF NOT EXISTS tw_legacy_record_chunks_account ON tw_legacy_record_chunks(account_id,chunk_index);
