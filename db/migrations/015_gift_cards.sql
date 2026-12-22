-- Gift cards: sellable, redeemable store credit.
--
-- A gift card has a code, a balance, and a status. Selling a gift card creates
-- the card and a receipt; redeeming one applies its balance as payment toward
-- a bill (partial redemptions allowed; the balance carries over).
--
-- Run: npx wrangler d1 execute futurebite-db --local --command="<contents>"
-- (see db/REMOTE-MIGRATION.md -- `--file` does not work in this environment)

CREATE TABLE IF NOT EXISTS gift_cards (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  code TEXT NOT NULL UNIQUE,
  balance INTEGER NOT NULL DEFAULT 0,
  original_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',   -- active|redeemed|expired
  purchaser_name TEXT,
  purchaser_email TEXT,
  purchased_at TEXT,
  redeemed_at TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

CREATE INDEX IF NOT EXISTS idx_gift_cards_code ON gift_cards(code);
CREATE INDEX IF NOT EXISTS idx_gift_cards_status ON gift_cards(status);