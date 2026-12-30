CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  paypal_order_id TEXT UNIQUE,
  capture_id TEXT UNIQUE,
  album_id TEXT NOT NULL CHECK (album_id IN ('pizzo', 'sila', 'tropea', 'vibo')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'redeemed', 'failed')),
  code TEXT UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  paid_at INTEGER,
  redeemed_at INTEGER
);

CREATE INDEX IF NOT EXISTS orders_status_created_at
  ON orders (status, created_at);
