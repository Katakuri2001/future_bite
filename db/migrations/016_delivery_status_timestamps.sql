-- Delivery status timestamp for customer/admin tracking.
-- Run: npx wrangler d1 execute futurebite-db --local --command="<contents>"
-- (see db/REMOTE-MIGRATION.md -- `--file` does not work in this environment)

ALTER TABLE orders ADD COLUMN delivery_status_updated_at TEXT;
