-- Gift card audit ledger + void support.
--
-- Records who sold/redeemed/voided a gift card so revenue and balances are
-- auditable. Voided cards cannot be redeemed.
--
-- Run: npx wrangler d1 execute futurebite-db --local --command="<contents>"
-- (see db/REMOTE-MIGRATION.md -- `--file` does not work in this environment)

CREATE TABLE IF NOT EXISTS gift_card_events (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  gift_card_id TEXT NOT NULL,
  event_type TEXT NOT NULL,           -- sold|redeemed|voided
  amount INTEGER NOT NULL DEFAULT 0,  -- kyat
  receipt_id TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (gift_card_id) REFERENCES gift_cards(id) ON DELETE CASCADE,
  FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_gift_card_events_card ON gift_card_events(gift_card_id);
CREATE INDEX IF NOT EXISTS idx_gift_card_events_created ON gift_card_events(created_at);

ALTER TABLE gift_cards ADD COLUMN voided_at TEXT;
ALTER TABLE gift_cards ADD COLUMN voided_by TEXT;
ALTER TABLE gift_cards ADD COLUMN void_reason TEXT;
ALTER TABLE gift_cards ADD COLUMN created_by TEXT;
