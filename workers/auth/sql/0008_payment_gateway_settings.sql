-- Admin-controlled ToyyibPay environment for Detail Cost Estimate only.
-- Archicad Class payments continue using their existing independent payment handler.
CREATE TABLE IF NOT EXISTS tw_payment_gateway_settings (
  setting_key TEXT PRIMARY KEY CHECK (setting_key = 'detail_estimate'),
  mode TEXT NOT NULL CHECK (mode IN ('sandbox','live')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by TEXT NOT NULL
);
INSERT OR IGNORE INTO tw_payment_gateway_settings (setting_key, mode, updated_by)
VALUES ('detail_estimate', 'sandbox', 'system-default');
