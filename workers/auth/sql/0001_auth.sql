CREATE TABLE IF NOT EXISTS tw_accounts (
 id TEXT PRIMARY KEY,
 legacy_account_id TEXT UNIQUE,
 role TEXT NOT NULL CHECK(role IN ('homeowner','contractor')),
 full_name TEXT NOT NULL,
 email TEXT NOT NULL COLLATE NOCASE UNIQUE,
 phone TEXT DEFAULT '',
 country TEXT DEFAULT 'MY',
 password_hash TEXT,
 password_salt TEXT,
 password_iterations INTEGER NOT NULL DEFAULT 100000,
 email_verified_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tw_sessions (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES tw_accounts(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tw_sessions_expiry ON tw_sessions(expires_at);
CREATE TABLE IF NOT EXISTS tw_auth_tokens (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES tw_accounts(id) ON DELETE CASCADE,
 purpose TEXT NOT NULL CHECK(purpose IN ('verify_email','reset_password','legacy_activation')),
 token_hash TEXT NOT NULL UNIQUE,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tw_auth_tokens_lookup ON tw_auth_tokens(token_hash,purpose);
CREATE TABLE IF NOT EXISTS tw_oauth_states (
 state_hash TEXT PRIMARY KEY,
 provider TEXT NOT NULL,
 nonce TEXT NOT NULL,
 code_verifier TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('homeowner','contractor')),
 expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tw_oauth_identities (
 provider TEXT NOT NULL,
 provider_user_id TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES tw_accounts(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(provider,provider_user_id)
);
CREATE TABLE IF NOT EXISTS tw_rate_limits (
 id TEXT PRIMARY KEY,
 key_hash TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tw_rate_limits_window ON tw_rate_limits(key_hash,created_at);
