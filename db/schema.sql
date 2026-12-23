PRAGMA foreign_keys = ON;

-- =============================================
-- BRANCHES (single restaurant for now, but schema supports multi-branch)
-- =============================================
CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  timezone TEXT DEFAULT 'UTC',
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- =============================================
-- USERS (unified — customers + staff roles)
-- =============================================
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  name TEXT NOT NULL,  -- display name: first_name + last_name
  role TEXT NOT NULL DEFAULT 'customer',  -- admin|manager|kitchen|waiter|host|cashier|customer
  phone TEXT,
  is_active INTEGER DEFAULT 1,
  points INTEGER DEFAULT 0,
  total_spent INTEGER DEFAULT 0,  -- lifetime spend in currency units
  last_login_at TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_branch ON users(branch_id);

-- =============================================
-- SESSIONS (token → user_id, also backed by KV for fast lookups)
-- =============================================
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- =============================================
-- MENU CATEGORIES
-- =============================================
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

-- =============================================
-- MENU ITEMS (dishes)
-- =============================================
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  price INTEGER NOT NULL,  -- in kyat (no decimals)
  image_url TEXT,
  ingredients TEXT,  -- JSON array
  allergens TEXT,     -- JSON array
  dietary TEXT,       -- JSON array
  is_available INTEGER DEFAULT 1,
  is_featured INTEGER DEFAULT 0,
  preparation_time INTEGER DEFAULT 15,
  cost_price INTEGER,
  points_value INTEGER DEFAULT 0,
  display_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (category_id) REFERENCES categories(id)
);
CREATE INDEX IF NOT EXISTS idx_dishes_category ON dishes(category_id);
CREATE INDEX IF NOT EXISTS idx_dishes_branch ON dishes(branch_id);
CREATE INDEX IF NOT EXISTS idx_dishes_slug ON dishes(slug);

-- =============================================
-- TABLES
-- =============================================
CREATE TABLE IF NOT EXISTS tables (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  number INTEGER NOT NULL,
  capacity INTEGER NOT NULL,
  experience TEXT DEFAULT 'main',  -- window|bar|private|patio|main
  status TEXT DEFAULT 'available', -- available|reserved|seated|waiting|cleaning
  location TEXT,
  is_active INTEGER DEFAULT 1,
  -- Floor plan coordinates
  x INTEGER DEFAULT 0,
  y INTEGER DEFAULT 0,
  width INTEGER DEFAULT 80,
  height INTEGER DEFAULT 60,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_tables_number ON tables(number);
CREATE INDEX IF NOT EXISTS idx_tables_branch ON tables(branch_id);

-- =============================================
-- RESERVATIONS / BOOKINGS
-- =============================================
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  confirmation_code TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  party_size INTEGER NOT NULL,
  table_number INTEGER,
  experience TEXT DEFAULT 'main',
  special_requests TEXT,
  status TEXT DEFAULT 'confirmed',  -- pending|confirmed|seated|completed|cancelled|no-show
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_reservations_date ON reservations(date);
CREATE INDEX IF NOT EXISTS idx_reservations_email ON reservations(customer_email);
CREATE INDEX IF NOT EXISTS idx_reservations_branch ON reservations(branch_id);

-- =============================================
-- ORDERS
-- =============================================
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  order_number TEXT UNIQUE NOT NULL,
  user_id TEXT,
  table_number INTEGER,
  subtotal INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  service_charge INTEGER NOT NULL DEFAULT 0,
  delivery_fee INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending|accepted|preparing|plating|ready|served|completed|cancelled
  payment_status TEXT DEFAULT 'pending',   -- pending|paid|failed|refunded
  special_instructions TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_branch ON orders(branch_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_table_payment ON orders(table_number, payment_status);

-- A table bill is anonymous until a cashier attaches a Royal account at the
-- till; `opened_by` records which waiter opened it.
ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN coupon_code TEXT;
ALTER TABLE orders ADD COLUMN opened_by TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_payment ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_table_open ON orders(table_number, payment_status);

-- Delivery / takeaway (migration 013)
ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'dine-in';
ALTER TABLE orders ADD COLUMN delivery_address TEXT;
ALTER TABLE orders ADD COLUMN delivery_fee INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN delivery_status TEXT; -- pending|preparing|out_for_delivery|delivered|failed|cancelled
CREATE INDEX IF NOT EXISTS idx_orders_type ON orders(order_type);

-- Delivery tracking timestamp (migration 016)
ALTER TABLE orders ADD COLUMN delivery_status_updated_at TEXT;

-- Refund metadata (migration 008)
ALTER TABLE orders ADD COLUMN refunded_at TEXT;
ALTER TABLE orders ADD COLUMN refunded_by TEXT;
ALTER TABLE orders ADD COLUMN refund_reason TEXT;

-- =============================================
-- ORDER ITEMS
-- =============================================
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  price INTEGER NOT NULL,
  variants TEXT,  -- JSON array
  addons TEXT,    -- JSON array
  special_instructions TEXT,
  status TEXT DEFAULT 'pending',  -- pending|preparing|ready|served|cancelled
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (menu_item_id) REFERENCES dishes(id)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_menuitem ON order_items(menu_item_id);

-- Serving is a per-dish event: the kitchen stops at `ready` and the waiter
-- records the handover. `served_at` is what makes ordered -> served measurable.
ALTER TABLE order_items ADD COLUMN served_at TEXT;
ALTER TABLE order_items ADD COLUMN served_by TEXT;
CREATE INDEX IF NOT EXISTS idx_order_items_status ON order_items(status);
CREATE INDEX IF NOT EXISTS idx_order_items_served_at ON order_items(served_at);

-- =============================================
-- KITCHEN ORDERS (derived/synced from orders table for KDS display)
-- =============================================
CREATE TABLE IF NOT EXISTS kitchen_orders (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  order_number TEXT NOT NULL,
  table_number INTEGER,
  priority TEXT DEFAULT 'normal',  -- normal|urgent|delayed
  status TEXT DEFAULT 'pending',   -- pending|preparing|plating|ready|served|completed
  elapsed INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_kitchen_orders_status ON kitchen_orders(status);
CREATE INDEX IF NOT EXISTS idx_kitchen_orders_order ON kitchen_orders(order_id);
CREATE INDEX IF NOT EXISTS idx_kitchen_orders_branch ON kitchen_orders(branch_id);

-- =============================================
-- STAFF (admin subset — also tracked in users table, this is for admin-specific metadata)
-- =============================================
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  user_id TEXT,  -- linked to users table
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,  -- admin|manager|kitchen|waiter|host|cashier
  phone TEXT,
  is_active INTEGER DEFAULT 1,
  shift TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_staff_branch ON staff(branch_id);

-- =============================================
-- INVENTORY / SUPPLIES
-- =============================================
CREATE TABLE IF NOT EXISTS supplies (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  name TEXT NOT NULL,
  unit TEXT NOT NULL,  -- kg|g|pcs|btl|L
  current_stock REAL DEFAULT 0,
  minimum_stock REAL DEFAULT 0,
  cost REAL DEFAULT 0,
  supplier TEXT,
  status TEXT DEFAULT 'healthy',  -- healthy|low|critical
  last_updated TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_supplies_branch ON supplies(branch_id);

-- =============================================
-- SUPPLY TRANSACTIONS (ingredients register — usage/restock/adjustment log)
-- =============================================
CREATE TABLE IF NOT EXISTS supply_transactions (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  supply_id TEXT NOT NULL,
  type TEXT NOT NULL,  -- purchase|usage|adjustment|waste
  quantity REAL NOT NULL,  -- signed: positive adds stock, negative removes stock
  unit_cost REAL,
  total_cost REAL,
  reference TEXT,       -- e.g. order number, invoice number
  notes TEXT,
  created_by TEXT,      -- staff name or user id
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (supply_id) REFERENCES supplies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_supply_tx_supply ON supply_transactions(supply_id);
CREATE INDEX IF NOT EXISTS idx_supply_tx_created ON supply_transactions(created_at);


-- =============================================
-- COUNTERS (for confirmation codes, order numbers)
-- =============================================
CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

-- =============================================
-- DAILY SALES (for analytics)
-- =============================================
CREATE TABLE IF NOT EXISTS daily_sales (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  date TEXT NOT NULL,
  total_orders INTEGER DEFAULT 0,
  total_revenue INTEGER DEFAULT 0,
  total_customers INTEGER DEFAULT 0,
  average_order_value INTEGER DEFAULT 0,
  peak_hour INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(branch_id, date)
);

-- =============================================
-- RECEIPTS (POS — E-receipts & physical receipts)
-- A receipt is created at POS checkout and is the source of truth for
-- revenue + receipt counts in the admin dashboard (daily/weekly/monthly).
-- =============================================
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  receipt_no TEXT UNIQUE NOT NULL,
  order_id TEXT,
  order_number TEXT,
  customer_name TEXT,
  table_number INTEGER,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  coupon_code TEXT,
  tax INTEGER NOT NULL DEFAULT 0,
  service_charge INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT DEFAULT 'cash',  -- cash|card|qr
  receipt_type TEXT DEFAULT 'e',       -- e|physical
  created_by TEXT,
  -- Lifecycle (migration 006): unpaid|paid|void. Existing receipts were paid.
  status TEXT NOT NULL DEFAULT 'paid',
  billed_at TEXT,
  paid_at TEXT,
  issued_by TEXT,
  voided_at TEXT,
  void_reason TEXT,
  points_earned INTEGER NOT NULL DEFAULT 0,
  points_balance INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_receipts_created ON receipts(created_at);
CREATE INDEX IF NOT EXISTS idx_receipts_branch ON receipts(branch_id);
CREATE INDEX IF NOT EXISTS idx_receipts_order ON receipts(order_id);
CREATE INDEX IF NOT EXISTS idx_receipts_status_table ON receipts(status, table_number);
CREATE INDEX IF NOT EXISTS idx_receipts_table ON receipts(table_number, created_at);

-- =============================================
-- PAYMENTS (partial/full payments against a receipt, migration 012/014)
-- =============================================
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  receipt_id TEXT NOT NULL,
  amount INTEGER NOT NULL,            -- kyat
  method TEXT NOT NULL DEFAULT 'cash', -- cash|card|qr|giftcard
  tip_amount INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_id);

-- =============================================
-- REFUNDS (migration 008)
-- =============================================
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  order_id TEXT NOT NULL,
  receipt_id TEXT,
  amount INTEGER NOT NULL,            -- kyat, the total refunded
  reason TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_created ON refunds(created_at);

-- =============================================
-- WAITLIST (guests who arrive when no table is free)
-- =============================================
CREATE TABLE IF NOT EXISTS waitlist (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  name TEXT NOT NULL,
  phone TEXT,
  party_size INTEGER NOT NULL DEFAULT 2,
  preferred_time TEXT,
  experience TEXT DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'waiting',
  seated_table INTEGER,
  seated_at TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_waitlist_status ON waitlist(status);
CREATE INDEX IF NOT EXISTS idx_waitlist_created ON waitlist(created_at);

-- =============================================
-- COUPONS (auto-generated from points milestones)
-- =============================================
CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  user_id TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  amount INTEGER NOT NULL DEFAULT 1000,  -- in currency units (e.g. 10.00 USD)
  is_used INTEGER DEFAULT 0,
  expires_at TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_coupons_user ON coupons(user_id);
CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(code);

-- =============================================
-- LOYALTY EVENTS (audit trail for points & coupons)
-- =============================================
CREATE TABLE IF NOT EXISTS loyalty_events (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  user_id TEXT NOT NULL,
  order_id TEXT,
  points_earned INTEGER DEFAULT 0,
  points_redeemed INTEGER DEFAULT 0,
  coupon_code TEXT,
  reason TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_loyalty_user ON loyalty_events(user_id);

-- =============================================
-- ADDONS (server-priced extras)
-- The client sends an id and a quantity; the price is always read from here,
-- so a payment endpoint never accepts a price from the browser.
-- =============================================
CREATE TABLE IF NOT EXISTS addons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,      -- kyat, no decimals
  is_available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_addons_available ON addons(is_available);

-- =============================================
-- RECIPES (dish -> supply links)
-- =============================================
CREATE TABLE IF NOT EXISTS dish_supplies (
  dish_id TEXT NOT NULL,
  supply_id TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (dish_id, supply_id),
  FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
  FOREIGN KEY (supply_id) REFERENCES supplies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_dish_supplies_dish ON dish_supplies(dish_id);
CREATE INDEX IF NOT EXISTS idx_dish_supplies_supply ON dish_supplies(supply_id);

INSERT OR IGNORE INTO addons (id, name, price) VALUES
  ('addon-egg',         'Extra egg',               1500),
  ('addon-rare',        'Rare finish',             2500),
  ('addon-caviar',      'Oscietra caviar',         8500),
  ('addon-truffle',     'Black truffle',           6500),
  ('addon-sub',         'Substitute starch',        500),
  ('addon-sauce',       'Sauce on the side',        800),
  ('addon-gluten-free', 'Gluten-free preparation',  1200),
  ('addon-no-onion',    'No onion',                   0);

-- =============================================
-- MENU SETS (named sets of dishes — tasting menus / combos)
-- =============================================
CREATE TABLE IF NOT EXISTS menu_sets (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  price INTEGER NOT NULL DEFAULT 0,  -- 0 = computed from set items
  image_url TEXT,
  is_available INTEGER DEFAULT 1,
  is_featured INTEGER DEFAULT 0,
  display_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_menu_sets_branch ON menu_sets(branch_id);

-- =============================================
-- MENU SET ITEMS (dishes inside a menu set)
-- =============================================
CREATE TABLE IF NOT EXISTS menu_set_items (
  id TEXT PRIMARY KEY,
  menu_set_id TEXT NOT NULL,
  dish_id TEXT NOT NULL,
  quantity INTEGER DEFAULT 1,
  display_order INTEGER DEFAULT 0,
  FOREIGN KEY (menu_set_id) REFERENCES menu_sets(id) ON DELETE CASCADE,
  FOREIGN KEY (dish_id) REFERENCES dishes(id)
);
CREATE INDEX IF NOT EXISTS idx_menu_set_items_set ON menu_set_items(menu_set_id);
CREATE INDEX IF NOT EXISTS idx_menu_set_items_dish ON menu_set_items(dish_id);

-- Gift cards (migration 015, void/audit columns migration 017)
CREATE TABLE IF NOT EXISTS gift_cards (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  code TEXT NOT NULL UNIQUE,
  balance INTEGER NOT NULL DEFAULT 0,
  original_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',   -- active|redeemed|expired|voided
  purchaser_name TEXT,
  purchaser_email TEXT,
  purchased_at TEXT,
  redeemed_at TEXT,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);
CREATE INDEX IF NOT EXISTS idx_gift_cards_code ON gift_cards(code);
CREATE INDEX IF NOT EXISTS idx_gift_cards_status ON gift_cards(status);

-- Gift card audit ledger (migration 017)
CREATE TABLE IF NOT EXISTS gift_card_events (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  gift_card_id TEXT NOT NULL,
  event_type TEXT NOT NULL,           -- sold|redeemed|voided
  amount INTEGER NOT NULL DEFAULT 0,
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


-- Tips (migration 014)
CREATE TABLE IF NOT EXISTS tips (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'default-branch',
  receipt_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_by TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tips_receipt ON tips(receipt_id);
CREATE INDEX IF NOT EXISTS idx_tips_created ON tips(created_at);
