-- Account-level Detail Cost Estimate subscription and ToyyibPay payment ledger.
CREATE TABLE IF NOT EXISTS tw_detail_subscriptions (
  account_id TEXT PRIMARY KEY REFERENCES tw_accounts(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_payment_order_id TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tw_detail_subscriptions_expiry
  ON tw_detail_subscriptions(expires_at);
CREATE TABLE IF NOT EXISTS tw_detail_subscription_payments (
  order_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES tw_accounts(id) ON DELETE CASCADE,
  bill_code TEXT UNIQUE,
  amount_sen INTEGER NOT NULL CHECK(amount_sen = 990),
  gateway_mode TEXT NOT NULL CHECK(gateway_mode IN ('sandbox','live')),
  status TEXT NOT NULL CHECK(status IN ('pending','paid','failed')),
  transaction_reference TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tw_detail_subscription_payments_account
  ON tw_detail_subscription_payments(account_id, created_at);
