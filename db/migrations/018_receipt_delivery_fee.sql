-- Persist delivery fee on receipts so stored components reconcile with total.
ALTER TABLE receipts ADD COLUMN delivery_fee INTEGER NOT NULL DEFAULT 0;
