import { getCloudflareContext } from "@opennextjs/cloudflare";
import { canIssueBill } from "./receipt-lifecycle";
import { newPublicId, isLegacyPublicId } from "./public-id";
import { computeTotals } from "./pricing";
import { canCancelOrder } from "./order-cancel";
import {
  SESSION_MAX_AGE_SECONDS,
  isSessionExpired,
  sessionTtlSeconds,
} from "./auth-security";

export type UserRole =
  | "admin"
  | "manager"
  | "kitchen"
  | "waiter"
  | "host"
  | "cashier"
  | "customer";

export interface DbUser {
  id: string;
  branch_id: string;
  email: string;
  password_hash: string;
  first_name: string;
  last_name: string;
  name: string;
  role: UserRole;
  phone: string;
  is_active: number;
  points: number;
  created_at: string;
}

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone: string;
  createdAt: string;
}

export interface DbReservation {
  id: string;
  confirmation_code: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  date: string;
  time: string;
  party_size: number;
  table_number: number;
  experience: string;
  special_requests: string;
  status: string;
  created_at: string;
}

export interface DbOrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  name: string;
  quantity: number;
  price: number;
  variants: string;
  addons: string;
  special_instructions: string;
  status: string;
}

export interface DbOrder {
  id: string;
  order_number: string;
  table_number: number;
  subtotal: number;
  tax: number;
  service_charge: number;
  total: number;
  status: string;
  payment_status: string;
  special_instructions: string;
  created_at: string;
  updated_at: string;
  items?: DbOrderItem[];
}

export interface DbDish {
  id: string;
  category_id: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  image_url: string;
  ingredients: string;
  allergens: string;
  dietary: string;
  is_available: number;
  is_featured: number;
  preparation_time: number;
}

export interface DbTable {
  id: string;
  number: string | number;
  capacity: number;
  experience: string;
  status: string;
  location: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DbKitchenOrder {
  id: string;
  order_id: string;
  order_number: string;
  table_number: number;
  priority: string;
  status: string;
  elapsed: number;
  created_at: string;
  items?: DbOrderItem[];
}

export interface SessionRecord {
  userId: string;
  role: string;
  email: string;
  name: string;
  expiresAt: string;
}

export function getDB(): D1Database {
  const { env } = getCloudflareContext();
  if (!env.DB) {
    throw new Error("D1 binding `DB` is not configured");
  }
  return env.DB;
}

export function getKV(): KVNamespace {
  const { env } = getCloudflareContext();
  if (!env.SESSIONS) {
    throw new Error("KV binding `SESSIONS` is not configured");
  }
  return env.SESSIONS;
}

async function notifyRealtime(payload?: unknown): Promise<void> {
  let realtime;
  let httpUrl;
  try {
    const env = getCloudflareContext().env;
    realtime = env.REALTIME;
    httpUrl = env.REALTIME_HTTP_URL;
  } catch {
    return;
  }
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || { type: "updated" }),
  };
  try {
    if (realtime) {
      await realtime.fetch("https://realtime.local/notify", init);
    } else if (httpUrl) {
      await fetch(`${httpUrl.replace(/\/$/, "")}/notify`, init);
    }
  } catch {
    // realtime worker not available (local dev) — degrade gracefully
  }
}

export function generateToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function sanitizeUser(user: DbUser): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    phone: user.phone,
    createdAt: user.created_at,
  };
}

export const DEMO_ACCOUNTS = [
  { email: "admin@futurebite.com", password: "admin123", role: "admin", name: "Alex Kim" },
  { email: "manager@futurebite.com", password: "manager123", role: "manager", name: "Maya Thompson" },
  { email: "kitchen@futurebite.com", password: "kitchen123", role: "kitchen", name: "Chef Nakamura" },
  { email: "cashier@futurebite.com", password: "cashier123", role: "cashier", name: "Nina Park" },
  { email: "customer@futurebite.com", password: "guest123", role: "customer", name: "Guest" },
];

// ---- Password hashing (PBKDF2 via WebCrypto, format: pbkdf2:sha256:<iters>:<salt-hex>:<hash-hex>) ----
export function loadHash(password: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await loadHash(password);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as BufferSource, iterations: 100000 },
    key,
    256
  );
  const hex = Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const saltHex = Array.from(salt)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `pbkdf2:sha256:100000:${saltHex}:${hex}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [scheme, algo, itersStr, saltHex, hashHex] = stored.split(":");
    if (scheme !== "pbkdf2" || !algo || !itersStr || !saltHex || !hashHex) return false;
    const iterations = parseInt(itersStr, 10);
    const salt = Uint8Array.from(saltHex.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
    const key = await loadHash(password);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as BufferSource, iterations },
      key,
      256
    );
    const hex = Array.from(new Uint8Array(bits))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return hex === hashHex;
  } catch {
    return false;
  }
}

// ---- Sessions (KV primary, D1 durable) ----
export async function createSession(user: DbUser): Promise<string> {
  const token = generateToken();
  const expiresAt = new Date(
    Date.now() + SESSION_MAX_AGE_SECONDS * 1000
  ).toISOString();
  const record: SessionRecord = {
    userId: user.id,
    role: user.role,
    email: user.email,
    name: user.name,
    expiresAt,
  };
  await getKV().put(`session:${token}`, JSON.stringify(record), {
    expirationTtl: SESSION_MAX_AGE_SECONDS,
  });
  await getDB()
    .prepare(
      "INSERT OR IGNORE INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)"
    )
    .bind(token, user.id, expiresAt)
    .run();
  return token;
}

export async function getSession(token: string): Promise<SessionRecord | null> {
  if (!token) return null;
  const kv = getKV();
  const cached = await kv.get(`session:${token}`);
  if (cached) {
    try {
      const record = JSON.parse(cached) as SessionRecord;
      if (record.expiresAt && isSessionExpired(record.expiresAt)) {
        await kv.delete(`session:${token}`);
        return null;
      }
      if (record.expiresAt && !isSessionExpired(record.expiresAt)) {
        // D1 is the revocation source of truth. A KV delete can fail after
        // logout/logout-all removes D1 rows, so confirm the durable row exists
        // before trusting a non-expired KV cache hit.
        const row = await getDB()
          .prepare(
            "SELECT token FROM sessions WHERE token = ? AND expires_at > ?"
          )
          .bind(token, new Date().toISOString())
          .first<{ token: string }>();
        if (!row) {
          await kv.delete(`session:${token}`);
          return null;
        }
        return record;
      }
      // missing expiresAt: fall through to D1
    } catch {
      // malformed cache entry — fall through to D1
    }
  }

  const row = await getDB()
    .prepare(
      "SELECT u.*, s.expires_at as session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?"
    )
    .bind(token, new Date().toISOString())
    .first<DbUser & { session_expires_at: string }>();
  if (row) {
    const expiresAt = row.session_expires_at;
    if (isSessionExpired(expiresAt)) return null;
    const record: SessionRecord = {
      userId: row.id,
      role: row.role,
      email: row.email,
      name: row.name,
      expiresAt,
    };
    const ttl = sessionTtlSeconds(expiresAt);
    if (ttl > 0) {
      await kv.put(`session:${token}`, JSON.stringify(record), {
        expirationTtl: ttl,
      });
    }
    return record;
  }
  return null;
}

export async function deleteSession(token: string): Promise<void> {
  await getKV().delete(`session:${token}`);
  await getDB().prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
}

/** Invalidate all sessions for a user (logout-all-devices). */
export async function deleteSessionsForUser(userId: string): Promise<number> {
  const db = getDB();
  const { results } = await db
    .prepare("SELECT token FROM sessions WHERE user_id = ?")
    .bind(userId)
    .all<{ token: string }>();
  const tokens = (results || []).map((r) => r.token);

  // Delete D1 first (source of truth). If this fails, KV entries may still be
  // removed below on retry, but we must not leave durable D1 rows behind that a
  // cache miss could rehydrate into KV.
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();

  const kv = getKV();
  await Promise.all(
    tokens.map(async (t) => {
      try {
        await kv.delete(`session:${t}`);
      } catch {
        // Best-effort: getSession() verifies D1 on KV hits, so a missed KV
        // delete does not resurrect a revoked session (D1 row is already gone).
      }
    })
  );
  return tokens.length;
}

/**
 * Delete expired sessions from D1. KV entries self-expire via TTL, but D1
 * needs explicit cleanup. Safe to call from an admin/scheduled route.
 */
export async function cleanupExpiredSessions(
  now = new Date().toISOString()
): Promise<number> {
  const res = await getDB()
    .prepare("DELETE FROM sessions WHERE expires_at <= ?")
    .bind(now)
    .run();
  return (res.meta?.changes as number | undefined) ?? 0;
}

// ---- Users ----
export async function findUserByEmail(email: string): Promise<DbUser | null> {
  const normalized = email.toLowerCase();
  const row = await getDB()
    .prepare(
      "SELECT * FROM users WHERE email = ? AND is_active = 1 LIMIT 1"
    )
    .bind(normalized)
    .first<DbUser>();
  return row || null;
}

export async function findUserById(id: string): Promise<DbUser | null> {
  return getDB().prepare("SELECT * FROM users WHERE id = ?").bind(id).first<DbUser>();
}

export async function createUser(data: {
  email: string;
  password: string;
  name: string;
  phone?: string;
  role?: UserRole;
}): Promise<DbUser> {
  const id = `user-${generateToken().slice(0, 8)}`;
  const hash = await hashPassword(data.password);
  await getDB()
    .prepare(
      `INSERT INTO users (id, branch_id, email, password_hash, first_name, last_name, name, role, phone)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.email.toLowerCase(),
      hash,
      data.name,
      "",
      data.name,
      data.role || "customer",
      data.phone || ""
    )
    .run();
  return (await findUserById(id))!;
}

// ---- Menu ----
export async function listCategories() {
  const { results } = await getDB()
    .prepare(
      "SELECT id, name, slug, description, display_order FROM categories WHERE is_active = 1 ORDER BY display_order ASC"
    )
    .all();
  return results.map((c: any) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    displayOrder: c.display_order,
  }));
}

export async function listDishes() {
  const { results } = await getDB()
    .prepare(
      "SELECT d.*, c.name as category, c.slug as category_slug FROM dishes d JOIN categories c ON c.id = d.category_id WHERE d.is_available = 1 ORDER BY d.display_order ASC, d.name ASC"
    )
    .all();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    category: d.category,
    categorySlug: d.category_slug,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
  }));
}

export async function getAllDishes() {
  const { results } = await getDB()
    .prepare("SELECT d.*, c.name as category_name FROM dishes d LEFT JOIN categories c ON c.id = d.category_id")
    .all();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    category: d.category_name || "",
    categoryId: d.category_id,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
    costPrice: d.cost_price,
    pointsValue: d.points_value,
    displayOrder: d.display_order,
    createdAt: d.created_at,
  }));
}

export async function getDishBySlug(slug: string) {
  const row = await getDB()
    .prepare("SELECT d.*, c.name as category, c.slug as category_slug FROM dishes d JOIN categories c ON c.id = d.category_id WHERE d.slug = ?")
    .bind(slug)
    .first<any>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    category: row.category,
    categorySlug: row.category_slug,
    imageUrl: row.image_url,
    ingredients: safeJson(row.ingredients),
    allergens: safeJson(row.allergens),
    dietary: safeJson(row.dietary),
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    preparationTime: row.preparation_time,
  };
}

export async function getDishById(id: string) {
  const row = await getDB()
    .prepare("SELECT d.*, c.name as category_name FROM dishes d LEFT JOIN categories c ON c.id = d.category_id WHERE d.id = ?")
    .bind(id)
    .first<any>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    category: row.category_name || "",
    categoryId: row.category_id,
    imageUrl: row.image_url,
    ingredients: safeJson(row.ingredients),
    allergens: safeJson(row.allergens),
    dietary: safeJson(row.dietary),
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    preparationTime: row.preparation_time,
    costPrice: row.cost_price,
    pointsValue: row.points_value,
    displayOrder: row.display_order,
  };
}

/** Fetch full rows for a set of dish ids (POS checkout price validation). */
/**
 * Resolve addons by id for checkout.
 *
 * The client sends ids and quantities only; every price comes from here, so a
 * tampered request cannot set its own amounts at the point of payment.
 */
export async function getAddonsByIds(ids: string[]): Promise<any[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const { results } = await getDB()
    .prepare(
      `SELECT id, name, price, is_available FROM addons
        WHERE id IN (${placeholders}) AND is_available = 1`
    )
    .bind(...unique)
    .all<any>();
  return results.map((a: any) => ({
    id: a.id,
    name: a.name,
    price: a.price,
  }));
}

export async function getDishesByIds(ids: string[]): Promise<any[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const { results } = await getDB()
    .prepare(`SELECT * FROM dishes WHERE id IN (${placeholders})`)
    .bind(...unique)
    .all<any>();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    categoryId: d.category_id,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
  }));
}

export async function createDish(data: any): Promise<any> {
  const id = data.id || `dish-${Date.now()}`;
  await getDB()
    .prepare(
      `INSERT INTO dishes (id, branch_id, category_id, name, slug, description, price, image_url, ingredients, allergens, dietary, is_available, is_featured, preparation_time, cost_price, points_value, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      (typeof data.category_id === "string" && data.category_id) ||
        (typeof data.categoryId === "string" && data.categoryId) ||
        "cat-1",
      data.name,
      data.slug || slugify(data.name),
      data.description || "",
      parseInt(data.price) || 0,
      data.imageUrl || data.image_url || "",
      JSON.stringify(data.ingredients || []),
      JSON.stringify(data.allergens || []),
      JSON.stringify(data.dietary || []),
      data.isAvailable === undefined ? 1 : data.isAvailable ? 1 : 0,
      data.isFeatured === undefined ? 0 : data.isFeatured ? 1 : 0,
      parseInt(data.preparationTime) || 15,
      parseInt(data.costPrice) || 0,
      parseInt(data.pointsValue) || 0,
      parseInt(data.displayOrder) || 0
    )
    .run();
  return { id, ...data, createdAt: new Date().toISOString() };
}

export async function updateDish(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, any> = {
    name: "name",
    description: "description",
    price: "price",
    isAvailable: "is_available",
    isFeatured: "is_featured",
    slug: "slug",
    category: "category_id",
    categoryId: "category_id",
    imageUrl: "image_url",
    ingredients: "ingredients",
    allergens: "allergens",
    dietary: "dietary",
    preparationTime: "preparation_time",
    costPrice: "cost_price",
    pointsValue: "points_value",
    displayOrder: "display_order",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      if (key === "isAvailable" || key === "isFeatured") {
        params.push(updates[key] ? 1 : 0);
      } else if (
        key === "ingredients" ||
        key === "allergens" ||
        key === "dietary"
      ) {
        params.push(JSON.stringify(updates[key] || []));
      } else {
        params.push(updates[key]);
      }
    }
  }
  if (sets.length === 0) return null;
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE dishes SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  return getDishById(id);
}

/**
 * Remove a dish from the menu without destroying its history.
 *
 * A hard DELETE cannot work here: `order_items.menu_item_id` and
 * `menu_set_items.dish_id` both reference `dishes(id)` with no ON DELETE, and
 * `PRAGMA foreign_keys` is ON, so deleting any dish that has ever been ordered
 * fails with a FOREIGN KEY constraint error and the route returns a bare 500
 * while the dish silently remains.
 *
 * Soft-deleting keeps every past receipt and kitchen ticket intact — which is
 * what a receipt register needs — while removing the dish from the customer
 * menu, which `/api/menu` already does by filtering on `is_available`.
 *
 * Also detaches the dish from any menu set so a retired dish stops appearing
 * in current tasting menus.
 */
export async function deleteDish(id: string): Promise<boolean> {
  const result: any = await getDB().batch([
    getDB()
      .prepare(
        `UPDATE dishes SET is_available = 0,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`
      )
      .bind(id),
    getDB()
      .prepare("DELETE FROM menu_set_items WHERE dish_id = ?")
      .bind(id),
  ]);

  // D1 batch results are per-statement; the UPDATE is first, so a miss shows
  // up as zero changes and the caller can report "not found" honestly.
  const changed = Number(result?.[0]?.meta?.changes ?? 0);
  return changed > 0;
}

// ---- Menu Sets (named sets of dishes — tasting menus / combos) ----
function decorateMenuSet(row: any, itemRows: any[]): any {
  const set = {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    imageUrl: row.image_url,
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    displayOrder: row.display_order,
    createdAt: row.created_at,
  };
  const computed = itemRows.reduce(
    (sum, e) => sum + (e.dish_price || 0) * (e.quantity || 1),
    0
  );
  return {
    ...set,
    items: itemRows.map((e) => ({
      dishId: e.dish_id,
      name: e.dish_name,
      quantity: e.quantity,
      price: e.dish_price,
      imageUrl: e.dish_image,
      displayOrder: e.display_order,
    })),
    computedPrice: computed,
    effectivePrice: set.price > 0 ? set.price : computed,
  };
}

export async function listMenuSets(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM menu_sets ORDER BY display_order ASC, name ASC")
    .all<any>();
  if (results.length === 0) return [];
  // Attach item listings + computed prices.
  const ids = results.map((s) => s.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: items } = await getDB()
    .prepare(
      `SELECT msi.menu_set_id, msi.quantity, msi.display_order, d.id as dish_id, d.name as dish_name,
              d.price as dish_price, d.image_url as dish_image
       FROM menu_set_items msi
       JOIN dishes d ON d.id = msi.dish_id
       WHERE msi.menu_set_id IN (${placeholders})
       ORDER BY msi.display_order ASC`
    )
    .bind(...ids)
    .all<any>();
  const grouped: Record<string, any[]> = {};
  for (const it of items) {
    (grouped[it.menu_set_id] ||= []).push(it);
  }
  return results.map((s) => decorateMenuSet(s, grouped[s.id] || []));
}

export async function getMenuSetById(id: string): Promise<any | null> {
  const row = await getDB()
    .prepare("SELECT * FROM menu_sets WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row) return null;
  const { results: items } = await getDB()
    .prepare(
      `SELECT msi.quantity, msi.display_order, d.id as dish_id, d.name as dish_name,
              d.price as dish_price, d.image_url as dish_image
       FROM menu_set_items msi
       JOIN dishes d ON d.id = msi.dish_id
       WHERE msi.menu_set_id = ?
       ORDER BY msi.display_order ASC`
    )
    .bind(id)
    .all<any>();
  return decorateMenuSet(row, items);
}

export async function createMenuSet(data: any): Promise<any> {
  const id = data.id || `set-${Date.now()}`;
  const slug = data.slug || slugify(data.name);
  await getDB()
    .prepare(
      `INSERT INTO menu_sets (id, branch_id, name, slug, description, price, image_url, is_available, is_featured, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      slug,
      data.description || "",
      parseInt(data.price) || 0,
      data.imageUrl || "",
      data.isAvailable === undefined ? 1 : data.isAvailable ? 1 : 0,
      data.isFeatured === undefined ? 0 : data.isFeatured ? 1 : 0,
      parseInt(data.displayOrder) || 0
    )
    .run();
  await replaceMenuSetItems(id, data.items || []);
  await notifyRealtime({ type: "menu" });
  return getMenuSetById(id);
}

export async function updateMenuSet(id: string, updates: any): Promise<any> {
  const current = await getDB()
    .prepare("SELECT * FROM menu_sets WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!current) return null;
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    name: "name",
    slug: "slug",
    description: "description",
    price: "price",
    imageUrl: "image_url",
    isAvailable: "is_available",
    isFeatured: "is_featured",
    displayOrder: "display_order",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(
        key === "isAvailable" || key === "isFeatured"
          ? updates[key]
            ? 1
            : 0
          : updates[key]
      );
    }
  }
  if (sets.length > 0) {
    sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
    params.push(id);
    await getDB()
      .prepare(`UPDATE menu_sets SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...params)
      .run();
  }
  if (updates.items !== undefined) {
    await replaceMenuSetItems(id, updates.items);
  }
  await notifyRealtime({ type: "menu" });
  return getMenuSetById(id);
}

async function replaceMenuSetItems(menuSetId: string, items: any[]): Promise<void> {
  const db = getDB();
  await db
    .prepare("DELETE FROM menu_set_items WHERE menu_set_id = ?")
    .bind(menuSetId)
    .run();
  if (items.length === 0) return;
  await db.batch(
    items.map((it: any, i: number) =>
      db
        .prepare(
          `INSERT INTO menu_set_items (id, menu_set_id, dish_id, quantity, display_order)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(
          `msi-${menuSetId}-${i}`,
          menuSetId,
          it.dishId,
          parseInt(it.quantity) || 1,
          i
        )
    )
  );
}

export async function deleteMenuSet(id: string): Promise<boolean> {
  await getDB().prepare("DELETE FROM menu_sets WHERE id = ?").bind(id).run();
  await notifyRealtime({ type: "menu" });
  return true;
}

// ---- Tables ----
export async function listTables(): Promise<DbTable[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM tables WHERE is_active = 1 ORDER BY number ASC")
    .all<any>();
  return results.map((t) => ({
    id: t.id,
    number: t.number,
    capacity: t.capacity,
    experience: t.experience,
    status: t.status,
    location: t.location || "",
    x: t.x || 0,
    y: t.y || 0,
    width: t.width || 80,
    height: t.height || 60,
  }));
}

export async function createTable(data: any): Promise<any> {
  const id = data.id || `tbl-${Date.now()}`;
  const number =
    data.number !== undefined && data.number !== null
      ? parseInt(data.number)
      : await nextTableNumber();
  await getDB()
    .prepare(
      `INSERT INTO tables (id, branch_id, number, capacity, experience, status, location, x, y, width, height, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .bind(
      id,
      "default-branch",
      number,
      parseInt(data.capacity) || 2,
      data.experience || "main",
      data.status || "available",
      data.location || "",
      data.x !== undefined ? parseInt(data.x) : 0,
      data.y !== undefined ? parseInt(data.y) : 0,
      data.width !== undefined ? parseInt(data.width) : 80,
      data.height !== undefined ? parseInt(data.height) : 60
    )
    .run();
  const created = await listTables();
  return created.find((t: any) => t.id === id) || { id, number, ...data };
}

export async function updateTable(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    number: "number",
    capacity: "capacity",
    experience: "experience",
    status: "status",
    location: "location",
    x: "x",
    y: "y",
    width: "width",
    height: "height",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(updates[key]);
    }
  }
  if (sets.length === 0) return null;
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE tables SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  const all = await listTables();
  return all.find((t: any) => t.id === id) || null;
}

export async function deleteTable(id: string): Promise<boolean> {
  await getDB()
    .prepare("UPDATE tables SET is_active = 0 WHERE id = ?")
    .bind(id)
    .run();
  return true;
}

async function nextTableNumber(): Promise<number> {
  const row = await getDB()
    .prepare("SELECT COALESCE(MAX(number), 0) as max FROM tables")
    .first<any>();
  return (row?.max || 0) + 1;
}

// ---- Counters ----
export async function nextCounter(name: string): Promise<number> {
  // Self-seeding upsert: an unseeded counter (e.g. `receipt`) starts at 1 and
  // increments atomically on every call — no separate seed row required.
  const row = await getDB()
    .prepare(
      `INSERT INTO counters (name, value) VALUES (?, 1)
       ON CONFLICT(name) DO UPDATE SET value = value + 1
       RETURNING value`
    )
    .bind(name)
    .first<any>();
  return row ? row.value : 1;
}

/**
 * Allocate a human-readable document number (e.g. `#1042`, `R-2026-0007`)
 * that is guaranteed not to already exist.
 *
 * `nextCounter` increments atomically, but the counter can drift behind reality
 * (manually inserted rows, a failed batch, a restored backup). Without this
 * guard the next insert hits a UNIQUE constraint and the request 500s — which
 * for a customer means their order is rejected for a reason they cannot see.
 * Reserving the number against the live table makes the drift self-healing.
 */
export async function nextUniqueNumber(
  counterName: string,
  table: string,
  column: string,
  format: (n: number) => string
): Promise<string> {
  const db = getDB();
  for (let attempt = 0; attempt < 25; attempt++) {
    const n = await nextCounter(counterName);
    const candidate = format(n);
    const taken = await db
      .prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`)
      .bind(candidate)
      .first<any>();
    if (!taken) return candidate;
  }
  // Extremely unlikely; fall back to a value no counter can reach.
  return format(await nextCounter(counterName) + 1_000_000);
}

// ---- Reservations ----
export async function createReservation(data: any): Promise<any> {
  const counter = await nextCounter("reservation");
  const confirmationCode =
    data.confirmationCode || `FB-${new Date().getFullYear()}-${String(counter).padStart(4, "0")}`;
  const id = data.id || `res-${generateToken().slice(0, 8)}`;
  const tableNumber =
    data.tableNumber !== undefined ? data.tableNumber : data.table?.number || 1;
  const status = data.status || "confirmed";
  const reservation = {
    id,
    confirmationCode,
    customerName: data.customerName || data.name || "Guest",
    customerEmail: data.customerEmail || data.email || "",
    customerPhone: data.customerPhone || data.phone || "",
    date: data.date,
    time: data.time,
    partySize: data.partySize,
    tableNumber,
    experience: data.experience || "main",
    specialRequests: data.specialRequests || data.preferences?.join(", ") || "",
    preferences: data.preferences || [],
    status,
    createdAt: new Date().toISOString(),
  };
  await getDB()
    .prepare(
      `INSERT INTO reservations (id, branch_id, confirmation_code, customer_name, customer_email, customer_phone, date, time, party_size, table_number, experience, special_requests, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      confirmationCode,
      reservation.customerName,
      reservation.customerEmail,
      reservation.customerPhone,
      data.date,
      data.time,
      data.partySize,
      tableNumber,
      reservation.experience,
      reservation.specialRequests,
      status
    )
    .run();
  await notifyRealtime({ type: "reservations" });
  return reservation;
}

export async function listReservations(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM reservations ORDER BY created_at DESC")
    .all<any>();
  return results.map((r: any) => ({
    id: r.id,
    confirmationCode: r.confirmation_code,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerPhone: r.customer_phone,
    date: r.date,
    time: r.time,
    partySize: r.party_size,
    tableNumber: r.table_number,
    experience: r.experience,
    specialRequests: r.special_requests,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function reservationsOn(date: string, time?: string): Promise<any[]> {
  // Filtering used to happen in JS over an unbounded `SELECT * FROM
  // reservations`, which scaled linearly with reservation count and was
  // trivially DoS-able on the public availability endpoint. Push it into SQL.
  const db = getDB();
  const params: any[] = [date];
  let sql = `SELECT * FROM reservations
              WHERE date = ? AND status NOT IN ('cancelled', 'no-show')`;
  if (time) {
    sql += " AND time = ?";
    params.push(time);
  }
  const { results } = await db.prepare(sql).bind(...params).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    branchId: r.branch_id,
    confirmationCode: r.confirmation_code,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerPhone: r.customer_phone,
    date: r.date,
    time: r.time,
    partySize: r.party_size,
    tableNumber: r.table_number,
    experience: r.experience,
    specialRequests: r.special_requests,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

// ---- Orders ----
/**
 * Flip a table's status. Best-effort: a missing table (walk-in, takeaway,
 * or a table that was deleted from the floor plan) must not break the order
 * path that called it.
 */
// ---- Waitlist ----

export async function joinWaitlist(data: {
  name: string;
  phone?: string;
  partySize: number;
  preferredTime?: string;
  experience?: string;
}): Promise<any> {
  const db = getDB();
  const id = `wl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO waitlist (id, branch_id, name, phone, party_size, preferred_time, experience, status)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?, 'waiting')`
    )
    .bind(
      id,
      data.name,
      data.phone || null,
      Math.max(1, Math.min(50, data.partySize || 2)),
      data.preferredTime || null,
      data.experience || "standard"
    )
    .run();
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

export async function listWaitlist(status?: string): Promise<any[]> {
  const db = getDB();
  const sql = status
    ? "SELECT * FROM waitlist WHERE status = ? ORDER BY created_at ASC"
    : "SELECT * FROM waitlist ORDER BY created_at ASC";
  const { results } = status
    ? await db.prepare(sql).bind(status).all<any>()
    : await db.prepare(sql).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    partySize: r.party_size,
    preferredTime: r.preferred_time,
    experience: r.experience,
    status: r.status,
    seatedTable: r.seated_table,
    seatedAt: r.seated_at,
    createdAt: r.created_at,
  }));
}

export async function seatWaitlistedGuest(
  id: string,
  tableNumber: number
): Promise<any | null> {
  const db = getDB();
  const row = await db
    .prepare("SELECT * FROM waitlist WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row || row.status !== "waiting") return null;

  await db
    .prepare(
      `UPDATE waitlist SET status = 'seated', seated_table = ?,
              seated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
    )
    .bind(tableNumber, id)
    .run();

  await setTableStatusByNumber(tableNumber, "seated");
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

export async function cancelWaitlistEntry(id: string): Promise<any | null> {
  const db = getDB();
  const row = await db
    .prepare("SELECT * FROM waitlist WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row || row.status !== "waiting") return null;

  await db
    .prepare(
      `UPDATE waitlist SET status = 'cancelled',
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
    )
    .bind(id)
    .run();
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

// ---- Recipes (dish -> supply links) ----

export async function getRecipe(dishId: string): Promise<any[]> {
  const db = getDB();
  const { results } = await db
    .prepare(
      `SELECT ds.supply_id, ds.quantity, s.name, s.unit, s.current_stock
         FROM dish_supplies ds
         JOIN supplies s ON s.id = ds.supply_id
        WHERE ds.dish_id = ?`
    )
    .bind(dishId)
    .all<any>();
  return (results || []).map((r: any) => ({
    supplyId: r.supply_id,
    name: r.name,
    unit: r.unit,
    quantity: r.quantity,
    currentStock: r.current_stock,
  }));
}

export async function setRecipe(
  dishId: string,
  supplies: { supplyId: string; quantity: number }[]
): Promise<void> {
  const db = getDB();
  const statements = [
    db.prepare("DELETE FROM dish_supplies WHERE dish_id = ?").bind(dishId),
    ...supplies.map((s) =>
      db
        .prepare(
          "INSERT INTO dish_supplies (dish_id, supply_id, quantity) VALUES (?, ?, ?)"
        )
        .bind(dishId, s.supplyId, s.quantity)
    ),
  ];
  await db.batch(statements);
}

/**
 * Decrement stock for every dish in a paid order, using the recipe links.
 *
 * A dish with no recipe decrements nothing — the feature is opt-in, so
 * existing catalogues keep working unchanged. Each movement is logged as a
 * `usage` transaction with the order number as its reference, so the stock
 * ledger stays auditable.
 */
export async function decrementStockForOrder(
  orderId: string,
  orderNumber?: string
): Promise<void> {
  const db = getDB();
  const { results: items } = await db
    .prepare("SELECT menu_item_id, quantity FROM order_items WHERE order_id = ?")
    .bind(orderId)
    .all<any>();

  if (!items || items.length === 0) return;

  // Collect the recipe lines for every dish in this order.
  const dishIds = [...new Set(items.map((i: any) => i.menu_item_id))];
  const placeholders = dishIds.map(() => "?").join(",");
  const { results: recipes } = await db
    .prepare(
      `SELECT dish_id, supply_id, quantity FROM dish_supplies
        WHERE dish_id IN (${placeholders})`
    )
    .bind(...dishIds)
    .all<any>();

  if (!recipes || recipes.length === 0) return;

  const recipeByDish = new Map<string, { supplyId: string; quantity: number }[]>();
  for (const r of recipes) {
    if (!recipeByDish.has(r.dish_id)) recipeByDish.set(r.dish_id, []);
    recipeByDish.get(r.dish_id)!.push({
      supplyId: r.supply_id,
      quantity: r.quantity,
    });
  }

  // Aggregate the total quantity to remove per supply, across all dishes.
  const toRemove = new Map<string, number>();
  for (const item of items) {
    const recipe = recipeByDish.get(item.menu_item_id);
    if (!recipe) continue;
    for (const line of recipe) {
      const current = toRemove.get(line.supplyId) || 0;
      toRemove.set(line.supplyId, current + line.quantity * item.quantity);
    }
  }

  if (toRemove.size === 0) return;

  const statements: any[] = [];
  for (const [supplyId, qty] of toRemove) {
    statements.push(
      db
        .prepare(
          `UPDATE supplies SET current_stock = current_stock - ?,
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ?`
        )
        .bind(qty, supplyId)
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO supply_transactions (id, branch_id, supply_id, type, quantity, total_cost, reference, notes, created_by)
           VALUES (?, 'default-branch', ?, 'usage', ?, 0, ?, ?, 'system')`
        )
        .bind(
          `tx-${Date.now()}-${supplyId}`,
          supplyId,
          -qty,
          orderNumber || orderId,
          `Auto-decremented by paid order ${orderNumber || orderId}`
        )
    );
  }

  await db.batch(statements);

  // A dish whose recipe depends on a supply that just ran out is no longer
  // sellable. Mark it unavailable so it drops off the customer menu and the
  // kitchen cannot keep plating it. A dish with no recipe is unaffected.
  await autoHideSoldOutDishes();
}

/**
 * Mark any dish unavailable when one of its recipe supplies has run out.
 *
 * Runs after stock decrement. Dishes with no recipe link are never touched,
 * so the feature is opt-in and backward-compatible.
 */
export async function autoHideSoldOutDishes(): Promise<void> {
  const db = getDB();
  const { results } = await db
    .prepare(
      `SELECT DISTINCT ds.dish_id
         FROM dish_supplies ds
         JOIN supplies s ON s.id = ds.supply_id
        WHERE s.current_stock <= 0`
    )
    .all<any>();

  if (!results || results.length === 0) return;

  const placeholders = results.map(() => "?").join(",");
  await db
    .prepare(
      `UPDATE dishes SET is_available = 0,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id IN (${placeholders}) AND is_available = 1`
    )
    .bind(...results.map((r: any) => r.dish_id))
    .run();
}

// ---- Expenses ----

export async function listExpenses(opts: { from?: string; to?: string } = {}): Promise<any[]> {
  const db = getDB();
  const params: any[] = [];
  let sql = "SELECT * FROM expenses WHERE 1=1";
  if (opts.from) { sql += " AND date >= ?"; params.push(opts.from); }
  if (opts.to) { sql += " AND date <= ?"; params.push(opts.to); }
  sql += " ORDER BY date DESC, created_at DESC";
  const { results } = await db.prepare(sql).bind(...params).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    category: r.category,
    amount: r.amount,
    description: r.description,
    date: r.date,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export async function createExpense(data: {
  category: string;
  amount: number;
  description?: string;
  date: string;
  createdBy?: string;
}): Promise<any> {
  const db = getDB();
  const id = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO expenses (id, branch_id, category, amount, description, date, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?)`
    )
    .bind(id, data.category, data.amount, data.description || null, data.date, data.createdBy || null)
    .run();
  return db.prepare("SELECT * FROM expenses WHERE id = ?").bind(id).first<any>();
}

export async function deleteExpense(id: string): Promise<boolean> {
  const db = getDB();
  const result: any = await db
    .prepare("DELETE FROM expenses WHERE id = ?")
    .bind(id)
    .run();
  return (result?.meta?.changes ?? 0) > 0;
}

export async function listPayments(receiptId: string): Promise<any[]> {
  const db = getDB();
  const { results } = await db
    .prepare(
      "SELECT id, amount, method, created_by, created_at FROM payments WHERE receipt_id = ? ORDER BY created_at ASC"
    )
    .bind(receiptId)
    .all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    amount: r.amount,
    method: r.method,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export async function setTableStatusByNumber(
  tableNumber: number | null | undefined,
  status: string
): Promise<void> {
  if (!tableNumber) return;
  try {
    await getDB()
      .prepare("UPDATE tables SET status = ? WHERE number = ?")
      .bind(status, tableNumber)
      .run();
  } catch {
    // Table may not exist (takeaway, deleted). Never fail the order path.
  }
}

export async function createOrder(data: any): Promise<any> {
  const id = data.id || `ord-${generateToken().slice(0, 8)}`;
  const orderNumber =
    data.orderNumber ||
    (await nextUniqueNumber("order", "orders", "order_number", (n) => `#${n}`));
  const requestedStatus = data.status || "pending";
  const requestedPayment = data.paymentStatus || "pending";
  const validatedItems = (data.items || []).map((item: any, i: number) => ({
    id: item.id || `oi-${id}-${i}`,
    menuItemId: item.menuItemId || item.id || "dish-001",
    name: item.name || "Unknown",
    quantity: Math.max(1, parseInt(item.quantity) || 1),
    price: Math.max(0, parseInt(item.price) || 0),
    variants: item.variants || [],
    addons: item.addons || [],
    specialInstructions: item.specialInstructions || "",
  }));

  const subtotal = validatedItems.reduce(
    (s: number, it: any) => s + it.price * it.quantity,
    0
  );
  const { tax, serviceCharge, total } = computeTotals(subtotal, 0);
  const now = new Date().toISOString();

  const orderType = data.orderType || "dine-in";
  const deliveryFee = Math.max(0, parseInt(data.deliveryFee) || 0);
  const fullTotal = total + deliveryFee;
  const deliveryStatus = orderType === "delivery" ? normalizeDeliveryStatus(data.deliveryStatus) : null;
  const deliveryStatusUpdatedAt = deliveryStatus ? now : null;

  const order = {
    id,
    orderNumber,
    tableId: data.tableId,
    tableNumber: data.tableNumber,
    items: validatedItems.map((it: any) => ({
      ...it,
      // Completed POS sales are served immediately, so kitchen items reflect that.
      status: requestedStatus === "completed" ? "served" : "pending",
    })),
    subtotal,
    tax,
    serviceCharge,
    total: fullTotal,
    orderType,
    deliveryAddress: data.deliveryAddress || null,
    deliveryFee,
    deliveryStatus,
    deliveryStatusUpdatedAt,
    status: requestedStatus,
    paymentStatus: requestedPayment,
    specialInstructions: data.specialInstructions || "",
    createdAt: now,
    updatedAt: now,
  };

  const db = getDB();
  const statements = [
    db
      .prepare(
        `INSERT INTO orders (id, branch_id, order_number, user_id, table_number, subtotal, tax, service_charge, total, status, payment_status, special_instructions, order_type, delivery_address, delivery_fee, delivery_status, delivery_status_updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        "default-branch",
        orderNumber,
        data.userId || null,
        data.tableNumber || null,
        subtotal,
        tax,
        serviceCharge,
        fullTotal,
        order.status,
        order.paymentStatus,
        order.specialInstructions,
        order.orderType,
        order.deliveryAddress,
        order.deliveryFee,
        deliveryStatus,
        deliveryStatusUpdatedAt
      ),
  ];

  // Completed POS sales are takeaway-style: paid and done — no kitchen job.
  if (order.status !== "completed") {
    statements.push(
      db
        .prepare(
          `INSERT INTO kitchen_orders (id, order_id, branch_id, order_number, table_number, priority, status, elapsed)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', 0)`
        )
        .bind(
          `ko-${id}`,
          id,
          "default-branch",
          orderNumber,
          data.tableNumber || null,
          data.priority || "normal"
        )
    );
  }

  statements.push(
    ...validatedItems.map((it: any) =>
      db
        .prepare(
          `INSERT INTO order_items (id, order_id, menu_item_id, name, quantity, price, variants, addons, special_instructions, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          it.id,
          id,
          it.menuItemId,
          it.name,
          it.quantity,
          it.price,
          JSON.stringify(it.variants),
          JSON.stringify(it.addons),
          it.specialInstructions,
          order.status === "completed" ? "served" : "pending"
        )
    )
  );

  await db.batch(statements);

  // NOTE: loyalty points are NOT awarded here. Points accrue on payment
  // settlement (see `createPaidSale`) so abandoned/unpaid orders cannot mint
  // points and `total_spent` only ever counts money actually received.

  await notifyRealtime({ type: "orders" });

  // A table with an open order is seated, not available. Only dine-in orders
  // touch the floor plan; takeaway has no table.
  if (data.tableNumber) {
    await setTableStatusByNumber(data.tableNumber, "seated");
  }

  return order;
}

// ---- Loyalty / Royal Points ----
/**
 * Loyalty economics. All amounts are in kyat — the restaurant's operating
 * currency, matching the `dishes.price` column.
 *
 *   • Every KYAT_POINTS_UNIT kyat of settled revenue earns 1 point.
 *   • Every COUPON_POINT_THRESHOLD points earns one spendable
 *     COUPON_VALUE_KYAT coupon.
 *
 * Rates live here rather than inline so the economics are changed in one place.
 */
export const KYAT_POINTS_UNIT = 10000;
export const COUPON_POINT_THRESHOLD = 100;
export const COUPON_VALUE_KYAT = 10000;

/** Points earned by an order of `amountKyat`, floored per complete unit. */
export function pointsForAmount(amountKyat: number): number {
  if (!Number.isFinite(amountKyat) || amountKyat <= 0) return 0;
  return Math.floor(amountKyat / KYAT_POINTS_UNIT);
}

/** Tier thresholds, highest first. Derived from balance alone. */
export function tierForPoints(points: number): "Bronze" | "Silver" | "Gold" | "Diamond" {
  if (points >= 500) return "Diamond";
  if (points >= 200) return "Gold";
  if (points >= COUPON_POINT_THRESHOLD) return "Silver";
  return "Bronze";
}

/** Unique, human-readable coupon code (no ambiguous 0/O/1/I). */
async function generateCouponCode(): Promise<string> {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let suffix = "";
  for (const b of bytes) suffix += alphabet[b % alphabet.length];
  // Retry on the (astronomically unlikely) collision.
  const clash = await getDB()
    .prepare("SELECT 1 FROM coupons WHERE code = ? LIMIT 1")
    .bind(`ROYAL-${suffix}`)
    .first<any>();
  return clash ? `ROYAL-${suffix}${Math.floor(Math.random() * 10)}` : `ROYAL-${suffix}`;
}

/**
 * Award points for a settled (paid) order and issue any newly unlocked coupons.
 * Called from the payment path only — never when an order is merely created.
 */
export async function awardLoyaltyPoints(
  userId: string | undefined,
  orderTotal: number,
  orderId: string,
  orderNumber?: string
): Promise<void> {
  if (!userId) return;

  // Points accrue on the amount actually paid, after any coupon discount, so a
  // discounted order cannot inflate the points balance.
  const pointsEarned = pointsForAmount(orderTotal);

  const db = getDB();
  // Lifetime spend records money received, so it accrues on EVERY settled bill
  // — including one too small to earn a point. Returning early below would
  // have silently skipped bills under the points threshold.
  await db
    .prepare(
      "UPDATE users SET total_spent = total_spent + ?, points = points + ? WHERE id = ?"
    )
    .bind(orderTotal, pointsEarned, userId)
    .run();

  // No points means no new milestone to unlock.
  if (pointsEarned <= 0) return;

  await db
    .prepare(
      "INSERT INTO loyalty_events (id, branch_id, user_id, order_id, points_earned, reason) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .bind(
      `loy-${Date.now()}`,
      "default-branch",
      userId,
      orderId,
      pointsEarned,
      `Earned ${pointsEarned} pts from paid order ${orderNumber || orderId}`
    )
    .run();

  await issueEarnedCoupons(userId, orderId, orderNumber);
}

/**
 * Issue any coupon milestones newly unlocked by the user's current balance.
 *
 * Coupons already issued are counted (used or not) so a redeemed coupon can
 * never be re-issued for the same 100-point block.
 */
async function issueEarnedCoupons(
  userId: string,
  orderId: string | null,
  _orderNumber?: string
): Promise<void> {
  const db = getDB();
  const user = await db
    .prepare("SELECT points FROM users WHERE id = ?")
    .bind(userId)
    .first<any>();
  if (!user) return;

  const milestonesUnlocked = Math.floor(user.points / COUPON_POINT_THRESHOLD);
  if (milestonesUnlocked <= 0) return;

  const { results: existing } = await db
    .prepare("SELECT COUNT(*) as c FROM coupons WHERE user_id = ?")
    .bind(userId)
    .all<any>();
  const owed = milestonesUnlocked - (existing[0]?.c || 0);

  // Generate all the codes first, then write them in one batch rather than
  // round-tripping the database per coupon.
  const codes: string[] = [];
  for (let i = 0; i < owed; i++) {
    codes.push(await generateCouponCode());
  }

  if (codes.length === 0) return;

  const now = Date.now();
  await db.batch([
    ...codes.map((code, i) =>
      db
        .prepare(
          "INSERT INTO coupons (id, branch_id, user_id, code, amount, is_used) VALUES (?, ?, ?, ?, ?, 0)"
        )
        .bind(`cpn-${now}-${i}`, "default-branch", userId, code, COUPON_VALUE_KYAT)
    ),
    ...codes.map((code, i) =>
      db
        .prepare(
          "INSERT INTO loyalty_events (id, branch_id, user_id, order_id, points_earned, coupon_code, reason) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          `loy-cpn-${now}-${i}`,
          "default-branch",
          userId,
          orderId,
          0,
          code,
          `Coupon issued for ${COUPON_POINT_THRESHOLD}-point milestone`
        )
    ),
  ]);
}

/**
 * Validate a coupon code for a user and return its value in kyat, or null if
 * the code is unknown, already used, expired, or belongs to another user.
 */
export async function validateCoupon(
  userId: string | undefined,
  code: string | null | undefined
): Promise<{ code: string; amount: number } | null> {
  if (!userId || !code) return null;
  const row = await getDB()
    .prepare(
      "SELECT code, amount, is_used, expires_at FROM coupons WHERE code = ? AND user_id = ? LIMIT 1"
    )
    .bind(code.trim().toUpperCase(), userId)
    .first<any>();
  if (!row || row.is_used) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return null;
  return { code: row.code, amount: row.amount };
}

/** Mark a coupon as spent. Callers must only call this after a successful sale. */
export async function redeemCoupon(userId: string, code: string): Promise<void> {
  await getDB()
    .prepare("UPDATE coupons SET is_used = 1 WHERE code = ? AND user_id = ?")
    .bind(code.trim().toUpperCase(), userId)
    .run();
  await getDB()
    .prepare(
      "INSERT INTO loyalty_events (id, branch_id, user_id, points_redeemed, coupon_code, reason) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .bind(
      `loy-redeem-${Date.now()}`,
      "default-branch",
      userId,
      COUPON_POINT_THRESHOLD,
      code.trim(),
      `Redeemed coupon ${code.trim()}`
    )
    .run();
}

/** Coupons still available to spend for a user. */
export async function listActiveCoupons(userId: string): Promise<any[]> {
  const { results } = await getDB()
    .prepare(
      `SELECT id, code, amount, expires_at, created_at FROM coupons
       WHERE user_id = ? AND is_used = 0
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY created_at DESC`
    )
    .bind(userId, new Date().toISOString())
    .all<any>();
  return results.map((c: any) => ({
    id: c.id,
    code: c.code,
    amount: c.amount,
    expiresAt: c.expires_at,
    createdAt: c.created_at,
  }));
}

export async function getRoyalCustomers(filters?: { minSpend?: number; minPoints?: number; search?: string; tier?: string }): Promise<any[]> {
  const { results } = await getDB()
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.points, u.total_spent, u.created_at,
              (SELECT COUNT(*) FROM coupons c WHERE c.user_id = u.id) AS coupon_count,
              (SELECT COUNT(*) FROM coupons c WHERE c.user_id = u.id AND c.is_used = 0) AS active_coupon_count,
              (SELECT COALESCE(SUM(o.total), 0)
                 FROM orders o WHERE o.user_id = u.id AND o.payment_status = 'paid') AS verified_spent,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.payment_status = 'paid') AS paid_orders,
              (SELECT MAX(o.created_at) FROM orders o WHERE o.user_id = u.id) AS last_order_at
       FROM users u
       WHERE u.role = 'customer' AND u.is_active = 1
       ORDER BY verified_spent DESC, u.points DESC`
    )
    .all<any>();

  let rows = results.map((r: any) => {
    const points = r.points || 0;
    const verifiedSpent = r.verified_spent || 0;
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      points,
      // Real money: the settled order totals, which already reflect any coupon
      // discount (a discounted order stores the reduced total).
      verifiedSpent,
      // Stand-in for pre-seeded balances not backed by real orders.
      seededSpent: Math.max(0, (r.total_spent || 0) - verifiedSpent),
      paidOrders: r.paid_orders || 0,
      couponCount: r.coupon_count || 0,
      activeCouponCount: r.active_coupon_count || 0,
      tier: tierForPoints(points),
      lastOrderAt: r.last_order_at || null,
      createdAt: r.created_at,
    };
  });

  if (filters?.search) {
    const q = filters.search.toLowerCase();
    rows = rows.filter(
      (r) => r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)
    );
  }
  if (filters?.minPoints !== undefined) {
    rows = rows.filter((r) => r.points >= filters.minPoints!);
  }
  if (filters?.minSpend !== undefined) {
    rows = rows.filter((r) => r.verifiedSpent >= filters.minSpend!);
  }
  if (filters?.tier) {
    rows = rows.filter((r) => r.tier === filters.tier);
  }
  return rows;
}

export async function listOrders(): Promise<any[]> {
  const { results: orders } = await getDB()
    .prepare("SELECT * FROM orders ORDER BY created_at DESC")
    .all<any>();
  return await injectOrderItems(orders);
}

export const DELIVERY_STATUSES = [
  "pending",
  "preparing",
  "out_for_delivery",
  "delivered",
  "failed",
  "cancelled",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
const DELIVERY_STATUS_SET = new Set<string>(DELIVERY_STATUSES);

export function isValidDeliveryStatus(value: string): value is DeliveryStatus {
  return DELIVERY_STATUS_SET.has(value);
}

export function normalizeDeliveryStatus(value: unknown): DeliveryStatus {
  return typeof value === "string" && isValidDeliveryStatus(value) ? value : "pending";
}

export async function updateDeliveryStatus(orderId: string, deliveryStatus: string): Promise<any | null> {
  if (!isValidDeliveryStatus(deliveryStatus)) throw new Error("Invalid delivery status");
  const db = getDB();
  const existing = await db.prepare("SELECT id, order_type FROM orders WHERE id = ?").bind(orderId).first<any>();
  if (!existing) return null;
  const now = new Date().toISOString();
  await db
    .prepare(
      "UPDATE orders SET delivery_status = ?, delivery_status_updated_at = ?, updated_at = ? WHERE id = ?"
    )
    .bind(deliveryStatus, now, now, orderId)
    .run();
  return await db.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first<any>();
}

/** Transitions the kitchen may drive. `served` is deliberately absent. */
export const KITCHEN_ITEM_FLOW: Record<string, string[]> = {
  pending: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["plating", "cancelled"],
  plating: ["ready", "cancelled"],
};

/** Transitions the waiter may drive. Only handing a ready dish over. */
export const WAITER_ITEM_FLOW: Record<string, string[]> = {
  ready: ["served"],
};

/**
 * Order status is now derived from its dishes rather than set directly.
 *
 * Previously the order was the source of truth and every item was bulk-synced
 * to the same status. That cannot express "the starter has gone out but the
 * main is still cooking", which is the normal case for a table order. The
 * order status is the least-advanced status among its live dishes, so it always
 * reflects the dish still holding the table up.
 */
const STATUS_PRECEDENCE = [
  "cancelled",
  "pending",
  "accepted",
  "preparing",
  "plating",
  "ready",
  "served",
];

/** Recompute and persist an order's status from its dishes. */
export async function recomputeOrderStatus(orderId: string): Promise<string | null> {
  const db = getDB();
  const { results } = await db
    .prepare("SELECT status FROM order_items WHERE order_id = ?")
    .bind(orderId)
    .all<any>();
  if (!results || results.length === 0) return null;

  const live = results.map((r: any) => r.status).filter((s: string) => s !== "cancelled");

  // When every dish is cancelled the order is cancelled, not pending. This
  // must flow through the same UPDATE path as any other transition, so the
  // terminal state is actually written rather than merely returned.
  const derived =
    live.length === 0
      ? "cancelled"
      : STATUS_PRECEDENCE.find((s) => live.includes(s)) ?? "pending";

  const current = await db
    .prepare("SELECT status FROM orders WHERE id = ?")
    .bind(orderId)
    .first<any>();
  // A settled or cancelled order is terminal; service states must not reopen it.
  if (current && (current.status === "completed" || current.status === "cancelled")) {
    return current.status;
  }

  if (current && current.status !== derived) {
    await db
      .prepare(
        `UPDATE orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      .bind(derived, orderId)
      .run();
    await db
      .prepare(
        `UPDATE kitchen_orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?`
      )
      .bind(derived, orderId)
      .run();
    await notifyRealtime({ type: "orders", orderId });
  }
  return derived;
}

/**
 * Move a single dish through its status flow.
 *
 * `flow` is chosen by the caller so the kitchen and the waiter each get only the
 * transitions they own. Serving stamps `served_at`, which is what makes the
 * ordered -> served duration measurable.
 */
export async function updateOrderItemStatus(
  itemId: string,
  status: string,
  flow: Record<string, string[]>,
  servedBy?: string
): Promise<any | null> {
  const db = getDB();
  const item = await db
    .prepare("SELECT id, status, order_id FROM order_items WHERE id = ?")
    .bind(itemId)
    .first<any>();
  if (!item) return null;

  const allowed = flow[item.status] || [];
  if (!allowed.includes(status)) return null;

  const now = new Date().toISOString();
  if (status === "served") {
    await db
      .prepare(
        `UPDATE order_items SET status = ?, served_at = ?, served_by = ?,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ?`
      )
      .bind(status, now, servedBy || null, itemId)
      .run();
  } else {
    await db
      .prepare(
        `UPDATE order_items SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      .bind(status, itemId)
      .run();
  }

  await recomputeOrderStatus(item.order_id);
  await notifyRealtime({ type: "orders", orderId: item.order_id, itemId });

  return db
    .prepare("SELECT * FROM order_items WHERE id = ?")
    .bind(itemId)
    .first<any>();
}

/**
 * Bulk-advance every movable dish on an order (used by the kitchen board).
 *
 * Previously this looped over dishes and called `updateOrderItemStatus` for
 * each, and every one of those calls re-ran `recomputeOrderStatus` (2 SELECTs
 * + up to 2 UPDATEs) and broadcast. An m-dish order cost ~6m queries and 2m
 * realtime messages — the bulk path was more expensive than the per-dish path
 * it was written to replace. The updates are batched, the order status is
 * recomputed once, and one notification goes out.
 */
/**
 * Cancel an unpaid order.
 *
 * Moves every dish to cancelled, which makes `recomputeOrderStatus` settle the
 * order on `cancelled` (all dishes cancelled → cancelled). The kitchen ticket
 * is withdrawn and any unpaid bill is voided so the table is free again.
 *
 * Paid orders are refused here — they need a refund, which is a different
 * operation and does not exist yet. Loyalty points are never reversed because
 * they were only ever minted on payment, which has not happened.
 */
/**
 * Reverse a settled payment.
 *
 * Refunds are the inverse of settlement: money goes back, points come off the
 * guest's balance, a coupon that was spent is released for reuse, and the
 * order is marked refunded rather than cancelled (cancellation is for unpaid
 * orders only).
 *
 * Full refund only. Partial refunds would need a payments ledger that does not
 * exist yet; the audit flagged that as a gap and it is deliberately deferred.
 */
export async function refundOrder(data: {
  orderId: string;
  reason?: string;
  refundedBy?: string;
}): Promise<any> {
  const db = getDB();
  const order = await db
    .prepare("SELECT * FROM orders WHERE id = ?")
    .bind(data.orderId)
    .first<any>();
  if (!order) throw new Error("Order not found");
  if (order.payment_status !== "paid") {
    throw new Error("Only paid orders can be refunded");
  }
  if (order.status === "refunded") {
    throw new Error("This order was already refunded");
  }

  // Reverse the loyalty ledger: subtract the points that were earned and the
  // money that was counted. Points never go negative — a guest who spent
  // their points before the refund keeps the remainder at zero.
  const pointsEarned = await db
    .prepare(
      "SELECT COALESCE(SUM(points_earned), 0) AS p FROM loyalty_events WHERE order_id = ?"
    )
    .bind(data.orderId)
    .first<any>();

  const toReverse = pointsEarned?.p || 0;
  if (toReverse > 0) {
    await db
      .prepare(
        "UPDATE users SET points = MAX(0, points - ?), total_spent = MAX(0, total_spent - ?) WHERE id = ?"
      )
      .bind(toReverse, order.total, order.user_id)
      .run();
    await db
      .prepare(
        "INSERT INTO loyalty_events (id, branch_id, user_id, order_id, points_earned, reason) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(
        `loy-refund-${Date.now()}`,
        "default-branch",
        order.user_id,
        data.orderId,
        -toReverse,
        `Refunded ${toReverse} pts for order ${order.order_number}`
      )
      .run();
  }

  // Release a coupon that was spent on this bill so it can be used again.
  if (order.coupon_code) {
    await db
      .prepare(
        "UPDATE coupons SET is_used = 0 WHERE code = ? AND user_id = ?"
      )
      .bind(order.coupon_code, order.user_id)
      .run();
  }

  // Record the refund for the audit trail.
  const refundId = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db
    .prepare(
      `INSERT INTO refunds (id, branch_id, order_id, receipt_id, amount, reason, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?)`
    )
    .bind(
      refundId,
      data.orderId,
      order.receipt_id || null,
      order.total,
      data.reason || null,
      data.refundedBy || null
    )
    .run();

  // Mark the order refunded and the receipt refunded (not void — money did
  // change hands, it was just returned).
  const refundedAt = new Date().toISOString();
  await db
    .prepare(
      `UPDATE orders SET status = 'refunded', payment_status = 'refunded',
              refunded_at = ?, refunded_by = ?, refund_reason = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
    )
    .bind(refundedAt, data.refundedBy || null, data.reason || null, data.orderId)
    .run();

  await db
    .prepare(
      `UPDATE receipts SET status = 'refunded', voided_at = ?, void_reason = ?
        WHERE order_id = ? AND status = 'paid'`
    )
    .bind(refundedAt, data.reason || null, data.orderId)
    .run();

  // Free the table.
  await setTableStatusByNumber(order.table_number, "available");

  await notifyRealtime({ type: "orders", orderId: data.orderId });
  await notifyRealtime({ type: "receipts" });

  return db
    .prepare("SELECT * FROM orders WHERE id = ?")
    .bind(data.orderId)
    .first<any>();
}

export async function cancelOrder(orderId: string): Promise<any | null> {
  const db = getDB();
  const order = await db
    .prepare("SELECT * FROM orders WHERE id = ?")
    .bind(orderId)
    .first<any>();
  if (!order) return null;

  const check = canCancelOrder({
    paymentStatus: order.payment_status,
    status: order.status,
  });
  if (!check.ok) throw new Error(check.reason);

  // Move every dish to cancelled in one batch.
  const { results } = await db
    .prepare("SELECT id FROM order_items WHERE order_id = ?")
    .bind(orderId)
    .all<any>();

  if (results && results.length > 0) {
    await db.batch(
      results.map((r: any) =>
        db
          .prepare(
            `UPDATE order_items SET status = 'cancelled',
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE id = ?`
          )
          .bind(r.id)
      )
    );
  }

  // Withdraw the kitchen ticket.
  await db
    .prepare(
      `UPDATE kitchen_orders SET status = 'cancelled',
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE order_id = ?`
    )
    .bind(orderId)
    .run();

  // Void any unpaid bill so the table is free again.
  const unpaidBill = await db
    .prepare(
      `SELECT id FROM receipts WHERE order_id = ? AND status = 'unpaid' LIMIT 1`
    )
    .bind(orderId)
    .first<any>();
  if (unpaidBill) {
    await voidReceipt({ receiptId: unpaidBill.id, reason: "Order cancelled" });
  }

  // Cancellation frees the table.
  await setTableStatusByNumber(order.table_number, "available");

  await recomputeOrderStatus(orderId);
  await notifyRealtime({ type: "orders", orderId });

  return db.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first<any>();
}

export async function updateOrderStatus(
  id: string,
  status: string
): Promise<any> {
  const db = getDB();
  const { results } = await db
    .prepare("SELECT id, status FROM order_items WHERE order_id = ?")
    .bind(id)
    .all<any>();
  if (!results || results.length === 0) return null;

  const movable = results.filter((item: any) => {
    const allowed = KITCHEN_ITEM_FLOW[item.status] || [];
    return allowed.includes(status);
  });
  if (movable.length === 0) return null;

  // `served` is deliberately absent from KITCHEN_ITEM_FLOW, so this branch is
  // defensive rather than reachable from the kitchen route.
  const statements = movable.map((item: any) =>
    status === "served"
      ? db
          .prepare(
            `UPDATE order_items SET status = ?, served_at = ?,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE id = ?`
          )
          .bind(status, new Date().toISOString(), item.id)
      : db
          .prepare(
            `UPDATE order_items SET status = ?,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE id = ?`
          )
          .bind(status, item.id)
  );
  await db.batch(statements);

  await recomputeOrderStatus(id);
  await notifyRealtime({ type: "orders", orderId: id });

  return db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<any>();
}

async function injectOrderItems(orders: any[]): Promise<any[]> {
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: items } = await getDB()
    .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`)
    .bind(...ids)
    .all<any>();
  const grouped: Record<string, any[]> = {};
  for (const it of items) {
    (grouped[it.order_id] ||= []).push(it);
  }
  return orders.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    tableId: o.table_id,
    tableNumber: o.table_number,
    items: grouped[o.id] || [],
    subtotal: o.subtotal,
    tax: o.tax,
    serviceCharge: o.service_charge,
    total: o.total,
    status: o.status,
    paymentStatus: o.payment_status,
    specialInstructions: o.special_instructions,
    orderType: o.order_type || (o.table_number ? "dine-in" : "takeaway"),
    deliveryAddress: o.delivery_address || null,
    deliveryFee: o.delivery_fee || 0,
    deliveryStatus: o.delivery_status || null,
    deliveryStatusUpdatedAt: o.delivery_status_updated_at || null,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  }));
}

// ---- Kitchen ----
export async function listKitchenOrders(): Promise<any[]> {
  const { results: orders } = await getDB()
    .prepare(
      "SELECT * FROM kitchen_orders ORDER BY created_at DESC, status ASC"
    )
    .all<any>();
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.order_id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: items } = await getDB()
    .prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`)
    .bind(...ids)
    .all<any>();
  const grouped: Record<string, any[]> = {};
  for (const it of items) {
    (grouped[it.order_id] ||= []).push(it);
  }
  return orders.map((o) => ({
    id: o.order_id,
    orderNumber: o.order_number,
    tableNumber: o.table_number,
    priority: o.priority,
    status: o.status,
    // Compute elapsed from created_at so refetches resume from a real baseline
    // instead of resetting to the stored counter.
    elapsed: Math.max(
      0,
      Math.floor((Date.now() - new Date(o.created_at).getTime()) / 1000)
    ),
    createdAt: o.created_at,
    items: grouped[o.order_id] || [],
  }));
}

export async function createKitchenOrder(data: any): Promise<any> {
  void data.orderId;
  void data.id;
  const orderNumber =
    data.orderNumber ||
    (await nextUniqueNumber("order", "orders", "order_number", (n) => `#${n}`));
  const items = data.items || [
    { name: "New Dish", quantity: 1, status: "pending", specialInstructions: "" },
  ];
  const db = getDB();
  const orderId = `ord-${generateToken().slice(0, 8)}`;
  await db
    .prepare(
      `INSERT INTO orders (id, branch_id, order_number, table_number, subtotal, tax, service_charge, total, status, payment_status)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, 'pending')`
    )
    .bind(
      orderId,
      "default-branch",
      orderNumber,
      data.tableNumber || 1,
      data.status || "pending"
    )
    .run();
  await db
    .prepare(
      `INSERT INTO kitchen_orders (id, order_id, branch_id, order_number, table_number, priority, status, elapsed)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(
      `ko-${Date.now()}`,
      orderId,
      "default-branch",
      orderNumber,
      data.tableNumber || 1,
      data.priority || "normal",
      data.status || "pending"
    )
    .run();
  await db.batch(
    items.map((it: any, i: number) =>
      db
        .prepare(
          `INSERT INTO order_items (id, order_id, menu_item_id, name, quantity, price, special_instructions, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          `oi-${Date.now()}-${i}`,
          orderId,
          it.menuItemId || "dish-001",
          it.name || "New Dish",
          it.quantity || 1,
          it.price || 0,
          it.specialInstructions || "",
          it.status || "pending"
        )
    )
  );
  await notifyRealtime({ type: "kitchen" });
  return { id: orderId, orderNumber, tableNumber: data.tableNumber || 1, status: data.status || "pending" };
}


// ---- Staff ----
export async function listStaff(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM staff WHERE is_active = 1 ORDER BY name ASC")
    .all<any>();
  return results.map((s: any) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    role: s.role,
    phone: s.phone,
    isActive: s.is_active === 1,
    shift: s.shift,
  }));
}

export async function createStaff(data: any): Promise<any> {
  const id = data.id || `staff-${Date.now()}`;
  await getDB()
    .prepare(
      `INSERT INTO staff (id, branch_id, name, email, role, phone, is_active, shift)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      data.email || "",
      data.role || "waiter",
      data.phone || "",
      data.isActive === undefined ? 1 : data.isActive ? 1 : 0,
      data.shift || "Evening"
    )
    .run();
  return { id, ...data, createdAt: new Date().toISOString() };
}

// ---- Inventory / Ingredients ----
export async function listSupplies(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM supplies ORDER BY name ASC")
    .all<any>();
  return results.map((s: any) => ({
    id: s.id,
    name: s.name,
    unit: s.unit,
    currentStock: s.current_stock,
    minimumStock: s.minimum_stock,
    cost: s.cost,
    supplier: s.supplier,
    status: s.status,
    lastUpdated: s.last_updated,
  }));
}

export async function createSupply(data: any): Promise<any> {
  const id = data.id || `sup-${Date.now()}`;
  const currentStock = parseFloat(data.currentStock) || 0;
  const minimumStock = parseFloat(data.minimumStock) || 0;
  const stockStatus =
    currentStock <= 0
      ? "critical"
      : currentStock <= minimumStock
      ? "low"
      : "healthy";
  await getDB()
    .prepare(
      `INSERT INTO supplies (id, branch_id, name, unit, current_stock, minimum_stock, cost, supplier, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      data.unit || "pcs",
      currentStock,
      minimumStock,
      parseFloat(data.cost) || 0,
      data.supplier || "",
      stockStatus
    )
    .run();
  if (data.notes || currentStock > 0) {
    await logSupplyTransaction(
      id,
      data.initialType || "adjustment",
      currentStock,
      data.cost,
      data.notes || "Initial stock"
    );
  }
  return { id, ...data, currentStock, minimumStock, status: stockStatus };
}

export async function updateSupply(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    name: "name",
    unit: "unit",
    supplier: "supplier",
    cost: "cost",
    minimumStock: "minimum_stock",
    currentStock: "current_stock",
    status: "status",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(updates[key]);
    }
  }
  if (sets.length === 0) return null;
  sets.push("last_updated = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE supplies SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  await ensureSupplyStatus(id);
  const all = await listSupplies();
  return all.find((s: any) => s.id === id) || null;
}

export async function deleteSupply(id: string): Promise<boolean> {
  await getDB().prepare("DELETE FROM supplies WHERE id = ?").bind(id).run();
  return true;
}

export async function adjustSupplyStock(
  id: string,
  delta: number,
  type: string,
  notes = "",
  createdBy = ""
): Promise<any> {
  const current = await getDB()
    .prepare("SELECT * FROM supplies WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!current) return null;
  const newStock = Math.max(0, (current.current_stock || 0) + delta);
  await getDB()
    .prepare(
      `UPDATE supplies SET current_stock = ?, status = ?, last_updated = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
    )
    .bind(
      newStock,
      newStock <= 0 ? "critical" : newStock <= (current.minimum_stock || 0) ? "low" : "healthy",
      id
    )
    .run();
  await logSupplyTransaction(
    id,
    type,
    delta,
    current.cost,
    notes,
    createdBy
  );
  const all = await listSupplies();
  return all.find((s: any) => s.id === id) || { id, currentStock: newStock };
}

export async function logSupplyTransaction(
  supplyId: string,
  type: string,
  quantity: number,
  unitCost = 0,
  notes = "",
  createdBy = ""
): Promise<any> {
  const id = `txn-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const record = {
    id,
    supplyId,
    type,
    quantity,
    unitCost,
    totalCost: parseFloat(unitCost.toString()) * Math.abs(parseFloat(quantity.toString()) || 0),
    notes,
    createdBy,
    createdAt: new Date().toISOString(),
  };
  await getDB()
    .prepare(
      `INSERT INTO supply_transactions (id, branch_id, supply_id, type, quantity, unit_cost, total_cost, reference, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      supplyId,
      type,
      quantity,
      record.unitCost,
      record.totalCost,
      "",
      notes,
      createdBy
    )
    .run();
  return record;
}

export async function listSupplyTransactions(supplyId?: string): Promise<any[]> {
  const sql = supplyId
    ? "SELECT * FROM supply_transactions WHERE supply_id = ? ORDER BY created_at DESC"
    : "SELECT * FROM supply_transactions ORDER BY created_at DESC";
  const { results } = supplyId
    ? await getDB().prepare(sql).bind(supplyId).all<any>()
    : await getDB().prepare(sql).all<any>();
  return results.map((t: any) => ({
    id: t.id,
    supplyId: t.supply_id,
    type: t.type,
    quantity: t.quantity,
    unitCost: t.unit_cost,
    totalCost: t.total_cost,
    notes: t.notes,
    createdBy: t.created_by,
    createdAt: t.created_at,
  }));
}


async function ensureSupplyStatus(id: string): Promise<void> {
  const row = await getDB()
    .prepare("SELECT * FROM supplies WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row) return;
  const status =
    (row.current_stock || 0) <= 0
      ? "critical"
      : (row.current_stock || 0) <= (row.minimum_stock || 0)
      ? "low"
      : "healthy";
  if (row.status !== status) {
    await getDB()
      .prepare("UPDATE supplies SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }
}

// ---- Analytics ----
export async function getAnalytics(): Promise<any> {
  const today = new Date().toISOString().slice(0, 10);
  const [resRows, orderRows, kitchenRow, revenueRow, recentOrders, coversRow, receiptsRow, lowStockRow] =
    await Promise.all([
      getDB()
        .prepare("SELECT COUNT(*) as c FROM reservations WHERE date = ?")
        .bind(today)
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM orders WHERE created_at >= ?")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM kitchen_orders WHERE status IN ('pending', 'preparing', 'plating')")
        .first<any>(),
      getDB()
        .prepare("SELECT COALESCE(SUM(total), 0) as s, COALESCE(AVG(total), 0) as a FROM orders WHERE created_at >= ? AND status != 'cancelled'")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT oi.name, SUM(oi.quantity) as orders FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' GROUP BY oi.name ORDER BY orders DESC LIMIT 5")
        .all<any>(),
      getDB()
        .prepare("SELECT COALESCE(SUM(capacity), 0) as s FROM tables WHERE status = 'seated'")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM receipts WHERE created_at >= ?")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM supplies WHERE current_stock < minimum_stock")
        .first<any>(),
    ]);

  // Weekly revenue from daily_sales
  // Weekly revenue is derived from receipts that actually exist, rather than
  // from `daily_sales`, which nothing ever wrote to — that chart was
  // permanently empty. Grouping paid receipts by day gives the same number
  // without a separate rollup table to keep in sync.
  const { results: weeklyRows } = await getDB()
    .prepare(
      `SELECT substr(COALESCE(paid_at, created_at), 1, 10) AS day,
              COALESCE(SUM(total), 0) AS revenue
         FROM receipts
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= ?
        GROUP BY day
        ORDER BY day ASC
        LIMIT 7`
    )
    .bind(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
    .all<any>();
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weeklyRevenue = (weeklyRows || []).map((w: any) => ({
    day: dayNames[new Date(w.day).getDay()],
    revenue: w.revenue,
  }));

  // Occupancy is real covers, not a fabricated formula: seated tables' capacity
  // divided by total table capacity. `currentCovers` below is the seated sum.
  const totalCapacity = await getDB()
    .prepare("SELECT COALESCE(SUM(capacity), 0) as s FROM tables")
    .first<any>();
  const occupancy =
    totalCapacity?.s && totalCapacity.s > 0
      ? Math.round(((coversRow?.s || 0) / totalCapacity.s) * 1000) / 10
      : 0;

  return {
    todayReservations: resRows?.c || 0,
    todayOrders: orderRows?.c || 0,
    todayReceipts: receiptsRow?.c || 0,
    currentCovers: coversRow?.s || 0,
    kitchenQueue: kitchenRow?.c || 0,
    revenue: revenueRow?.s || 0,
    averageOrderValue: Math.round(revenueRow?.a || 0),
    occupancy,
    lowStockCount: lowStockRow?.c || 0,
    popularDishes: (recentOrders?.results || []).map((d: any) => ({
      name: d.name,
      orders: d.orders,
    })),
    weeklyRevenue,
  };
}

// ---- Receipts (POS — E-receipts & physical receipts) ----

/**
 * POS checkout — one atomic D1 batch: paid+completed order, its items, and the
 * receipt. If any statement fails nothing is written (no orphaned paid orders).
 * Completed sales skip the kitchen queue (no `kitchen_orders` row, items are
 * `served` immediately) and the receipt number is generated from the `receipt`
 * counter inside the same call as the batch (self-seeding via nextCounter).
 */
export async function createPaidSale(data: any): Promise<{
  order: any;
  receipt: any;
}> {
  const id = data.id || `ord-${generateToken().slice(0, 8)}`;
  const orderNumber =
    data.orderNumber ||
    (await nextUniqueNumber("order", "orders", "order_number", (n) => `#${n}`));
  const validatedItems = (data.items || []).map((item: any, i: number) => ({
    id: item.id || `oi-${id}-${i}`,
    menuItemId: item.menuItemId || item.id || "dish-001",
    name: item.name || "Unknown",
    quantity: Math.max(1, parseInt(item.quantity) || 1),
    price: Math.max(0, parseInt(item.price) || 0),
    variants: item.variants || [],
    addons: item.addons || [],
    specialInstructions: item.specialInstructions || "",
  }));

  const grossSubtotal = validatedItems.reduce(
    (s: number, it: any) => s + it.price * it.quantity,
    0
  );
  const now = new Date().toISOString();

  // Resolve and apply a coupon discount BEFORE totals are finalised, so tax,
  // service charge, the receipt and the loyalty points all reflect the amount
  // the guest actually pays.
  let discount = 0;
  let appliedCoupon: { code: string; amount: number } | null = null;
  if (data.couponCode && data.userId) {
    appliedCoupon = await validateCoupon(data.userId, data.couponCode);
    if (!appliedCoupon) {
      throw new Error("Invalid, expired or already-used coupon code");
    }
    // Never discount past zero.
    discount = Math.min(appliedCoupon.amount, grossSubtotal);
  }

  const { subtotal, tax, serviceCharge, total } = computeTotals(
    grossSubtotal,
    discount
  );

  const orderType = data.orderType || "dine-in";
  const deliveryFee = Math.max(0, parseInt(data.deliveryFee) || 0);
  const fullTotal = total + deliveryFee;
  const deliveryStatus = orderType === "delivery" ? normalizeDeliveryStatus(data.deliveryStatus) : null;
  const deliveryStatusUpdatedAt = deliveryStatus ? now : null;

  const order = {
    id,
    orderNumber,
    tableId: data.tableId,
    tableNumber: data.tableNumber || null,
    orderType,
    deliveryAddress: data.deliveryAddress || null,
    deliveryFee,
    deliveryStatus,
    deliveryStatusUpdatedAt,
    items: validatedItems.map((it: any) => ({ ...it, status: "served" })),
    subtotal,
    discount,
    couponCode: appliedCoupon?.code ?? null,
    tax,
    serviceCharge,
    total: fullTotal,
    status: "completed",
    paymentStatus: "paid",
    specialInstructions: data.specialInstructions || "",
    createdAt: now,
    updatedAt: now,
  };

  const year = new Date().getFullYear();
  const receiptNo = await nextUniqueNumber(
    "receipt",
    "receipts",
    "receipt_no",
    (n) => `R-${year}-${String(n).padStart(4, "0")}`
  );
  const receiptId = data.receiptId || newPublicId("rec");
  const receipt = {
    id: receiptId,
    receiptNo,
    orderId: id,
    orderNumber,
    customerName: data.customerName || "Guest",
    tableNumber: data.tableNumber || null,
    subtotal,
    discount,
    couponCode: appliedCoupon?.code ?? null,
    tax,
    serviceCharge,
    total: fullTotal,
    paymentMethod: data.paymentMethod || "cash",
    receiptType: data.receiptType || "e",
    createdBy: data.createdBy || "",
    items: validatedItems.map((it: any) => ({
      id: it.id,
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      variants: it.variants,
      addons: it.addons,
    })),
    createdAt: now,
  };

  const db = getDB();
  const statements = [
    db
      .prepare(
        `INSERT INTO orders (id, branch_id, order_number, user_id, table_number, subtotal, tax, service_charge, total, status, payment_status, special_instructions, discount, coupon_code, order_type, delivery_address, delivery_fee, delivery_status, delivery_status_updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        "default-branch",
        orderNumber,
        data.userId || null,
        order.tableNumber,
        subtotal,
        tax,
        serviceCharge,
        fullTotal,
        "completed",
        "paid",
        order.specialInstructions,
        discount,
        appliedCoupon?.code ?? null,
        order.orderType,
        order.deliveryAddress,
        order.deliveryFee,
        deliveryStatus,
        deliveryStatusUpdatedAt
      ),
    ...validatedItems.map((it: any) =>
      db
        .prepare(
          `INSERT INTO order_items (id, order_id, menu_item_id, name, quantity, price, variants, addons, special_instructions, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          it.id,
          id,
          it.menuItemId,
          it.name,
          it.quantity,
          it.price,
          JSON.stringify(it.variants),
          JSON.stringify(it.addons),
          it.specialInstructions,
          "served"
        )
    ),
    db
      .prepare(
        `INSERT INTO receipts (id, branch_id, receipt_no, order_id, order_number, customer_name, table_number, subtotal, discount, coupon_code, tax, service_charge, total, payment_method, receipt_type, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        receipt.id,
        "default-branch",
        receipt.receiptNo,
        order.id,
        order.orderNumber,
        receipt.customerName,
        order.tableNumber,
        subtotal,
        discount,
        appliedCoupon?.code ?? null,
        tax,
        serviceCharge,
        fullTotal,
        receipt.paymentMethod,
        receipt.receiptType,
        receipt.createdBy
      ),
  ];

  await db.batch(statements);

  // Loyalty settles AFTER the sale is durably recorded, so a failed batch
  // never mints points. Points accrue on the amount actually paid (any coupon
  // discount is already reflected in `fullTotal`).
  if (data.userId) {
    if (appliedCoupon) {
      await redeemCoupon(data.userId, appliedCoupon.code);
    }
    await awardLoyaltyPoints(data.userId, fullTotal, id, orderNumber);
  }

  // Decrement stock for every dish that has a recipe link. Runs after the sale
  // is durably recorded, so a failed batch never moves stock.
  await decrementStockForOrder(id, orderNumber);

  await notifyRealtime({ type: "orders" });
  await notifyRealtime({ type: "receipts" });
  return { order, receipt };
}

/**
 * Settle a table order that a waiter opened.
 *
 * The POS normally *creates* a sale; this settles one that already exists, so a
 * table's bill closes without retyping every dish. The order's stored amounts
 * are authoritative — they were built from the dishes when the waiter ordered,
 * and re-pricing here could disagree with what the guest was quoted.
 */
export async function settleExistingOrder(data: {
  orderId: string;
  paymentMethod?: string;
  receiptType?: string;
  createdBy?: string;
  /** Royal account to credit. A walk-in table settles with none. */
  customerId?: string;
  /** Coupon code to spend; only valid alongside `customerId`. */
  couponCode?: string;
}): Promise<{ order: any; receipt: any }> {
  const db = getDB();
  const order = await db
    .prepare("SELECT * FROM orders WHERE id = ?")
    .bind(data.orderId)
    .first<any>();

  if (!order) throw new Error("Order not found");
  if (order.payment_status === "paid") {
    throw new Error("This table has already been settled");
  }
  if (order.status === "cancelled") {
    throw new Error("This order was cancelled");
  }

  const items = await db
    .prepare(
      `SELECT id, name, quantity, price, variants, addons FROM order_items WHERE order_id = ?`
    )
    .bind(data.orderId)
    .all<any>();

  const lines = items.results || [];

  // A table bill is anonymous unless the cashier attached an account. Once
  // attached, the account is sticky: it stays on the order afterwards so the
  // guest's history shows what they ate.
  const customerId = data.customerId || order.user_id || null;
  let customerName: string | null = null;
  if (customerId) {
    const customer = await db
      .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'customer'")
      .bind(customerId)
      .first<any>();
    if (!customer) throw new Error("That customer account was not found");
    customerName = customer.name || null;
  }

  // Re-price from the dish lines rather than trusting the stored subtotal, so
  // the discount lands on the same base the guest was quoted.
  const grossSubtotal = lines.reduce(
    (s: number, it: any) => s + it.price * it.quantity,
    0
  );

  // The discount is applied BEFORE totals are finalised, exactly as the online
  // checkout does. Subtracting from a finished total would leave tax and
  // service charge computed on the undiscounted figure and overcharge the guest.
  let discount = 0;
  let appliedCoupon: { code: string; amount: number } | null = null;
  if (data.couponCode) {
    if (!customerId) {
      throw new Error("A customer account is required to redeem a coupon");
    }
    appliedCoupon = await validateCoupon(customerId, data.couponCode);
    if (!appliedCoupon) {
      throw new Error("Invalid, expired or already-used coupon code");
    }
    discount = Math.min(appliedCoupon.amount, grossSubtotal);
  }

  const { subtotal, tax, serviceCharge, total } = computeTotals(
    grossSubtotal,
    discount
  );

  const settledAt = new Date().toISOString();
  const updated = await db
    .prepare(
      `UPDATE orders SET payment_status = 'paid', status = 'completed',
              subtotal = ?, tax = ?, service_charge = ?, total = ?,
              discount = ?, coupon_code = ?, user_id = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ? RETURNING *`
    )
    .bind(
      subtotal,
      tax,
      serviceCharge,
      total,
      discount,
      appliedCoupon?.code ?? order.coupon_code ?? null,
      customerId,
      data.orderId
    )
    .first<any>();

  // The kitchen ticket is finished with the bill.
  await db
    .prepare(
      `UPDATE kitchen_orders SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?`
    )
    .bind(data.orderId)
    .run();

  const receiptNo = await nextUniqueNumber(
    "receipt",
    "receipts",
    "receipt_no",
    (n) => `R-${new Date().getFullYear()}-${String(n).padStart(4, "0")}`
  );
  const receiptId = newPublicId("rec");
  const receipt = {
    id: receiptId,
    receiptNo,
    orderId: data.orderId,
    orderNumber: order.order_number,
    customerName: customerName || "Guest",
    tableNumber: order.table_number,
    subtotal,
    discount,
    couponCode: appliedCoupon?.code ?? null,
    tax,
    serviceCharge,
    total,
    paymentMethod: data.paymentMethod || "cash",
    receiptType: data.receiptType || "e",
    createdBy: data.createdBy || "",
    items: lines.map((it: any) => ({
      id: it.id,
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      variants: safeJson(it.variants),
      addons: safeJson(it.addons),
    })),
    createdAt: settledAt,
  };

  await db
    .prepare(
      `INSERT INTO receipts (id, branch_id, receipt_no, order_id, order_number, customer_name, table_number, subtotal, discount, coupon_code, tax, service_charge, total, payment_method, receipt_type, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      receipt.id,
      receipt.receiptNo,
      order.id,
      order.order_number,
      receipt.customerName,
      order.table_number,
      subtotal,
      discount,
      appliedCoupon?.code ?? null,
      tax,
      serviceCharge,
      total,
      receipt.paymentMethod,
      receipt.receiptType,
      receipt.createdBy
    )
    .run();

  // Royal points accrue on what the guest actually paid, after any discount.
  // Runs only on this payment path — an unsettled table mints nothing.
  if (customerId) {
    if (appliedCoupon) {
      await redeemCoupon(customerId, appliedCoupon.code);
    }
    await awardLoyaltyPoints(customerId, total, order.id, order.order_number);
  }

  // Decrement stock for every dish that has a recipe link.
  await decrementStockForOrder(order.id, order.order_number);

  // Payment closes the table.
  await setTableStatusByNumber(order.table_number, "available");

  await notifyRealtime({ type: "orders" });
  await notifyRealtime({ type: "receipts" });
  return { order: updated, receipt };
}

/**
 * Issue a bill for a table that has already eaten.
 *
 * Creates an UNPAID receipt and marks the order billed, so the waiter can no
 * longer append dishes to it. No money moves and no points are minted here —
 * payment happens later via `payReceipt`, and a bill that is voided in the
 * meantime costs nothing but the reprint.
 *
 * Re-prices from the dish lines rather than the stored subtotal, so the coupon
 * discount lands on the base the guest was quoted, and tax and service are
 * computed on the discounted figure.
 */
export async function issueTableBill(data: {
  orderId: string;
  issuedBy?: string;
  customerId?: string;
  couponCode?: string;
  /** Split the bill equally among this many guests. Defaults to 1. */
  splitCount?: number;
}): Promise<{ receipt: any; order: any; receipts?: any[] }> {
  const db = getDB();

  const order = await db
    .prepare("SELECT * FROM orders WHERE id = ?")
    .bind(data.orderId)
    .first<any>();
  if (!order) throw new Error("Order not found");

  // An unpaid bill already on this table blocks a second one.
  const existingBill = await db
    .prepare(
      `SELECT id, status FROM receipts
        WHERE order_id = ? AND status = 'unpaid' LIMIT 1`
    )
    .bind(data.orderId)
    .first<any>();

  const check = canIssueBill(
    {
      paymentStatus: order.payment_status,
      status: order.status,
    },
    existingBill as any
  );
  if (!check.ok) throw new Error(check.reason);

  const { results: itemRows } = await db
    .prepare(
      `SELECT id, name, quantity, price, variants, addons, special_instructions
         FROM order_items WHERE order_id = ? ORDER BY created_at ASC`
    )
    .bind(data.orderId)
    .all<any>();
  const lines = itemRows || [];
  if (lines.length === 0) throw new Error("This table has nothing to bill");

  // The account is captured now so the guest's name and any coupon can be
  // printed on the bill the waiter hands over.
  const customerId = data.customerId || order.user_id || null;
  let customerName: string | null = null;
  if (customerId) {
    const customer = await db
      .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'customer'")
      .bind(customerId)
      .first<any>();
    if (!customer) throw new Error("That customer account was not found");
    customerName = customer.name || null;
  }

  const grossSubtotal = lines.reduce(
    (s: number, it: any) => s + it.price * it.quantity,
    0
  );

  // Discount before totals, exactly as the online checkout does — subtracting
  // from a finished total would leave tax and service charge computed on the
  // undiscounted figure.
  let discount = 0;
  let appliedCoupon: { code: string; amount: number } | null = null;
  if (data.couponCode) {
    if (!customerId) {
      throw new Error("A customer account is required to redeem a coupon");
    }
    appliedCoupon = await validateCoupon(customerId, data.couponCode);
    if (!appliedCoupon) {
      throw new Error("Invalid, expired or already-used coupon code");
    }
    discount = Math.min(appliedCoupon.amount, grossSubtotal);
  }

  const { subtotal, tax, serviceCharge, total } = computeTotals(
    grossSubtotal,
    discount
  );

  const splitCount = Math.max(1, Math.min(10, data.splitCount || 1));

  const billedAt = new Date().toISOString();

  // Split the total into N shares. The first N-1 get floor(total/N); the last
  // gets the remainder, so the shares always sum to the total exactly.
  const baseShare = Math.floor(total / splitCount);
  const shares: number[] = [];
  for (let i = 0; i < splitCount; i++) {
    if (i === splitCount - 1) {
      shares.push(total - baseShare * (splitCount - 1));
    } else {
      shares.push(baseShare);
    }
  }

  const receipts: any[] = [];
  const statements: any[] = [];

  // Equal split: N-1 shares get floor(total/N); the last gets the remainder so
  // the shares always sum to the total. Subtotal, tax, service and discount are
  // split the same way, with the last share absorbing rounding.
  for (let i = 0; i < splitCount; i++) {
    const isLast = i === splitCount - 1;
    const shareTotal = isLast
      ? total - baseShare * (splitCount - 1)
      : baseShare;

    const shareSubtotal = isLast
      ? subtotal - Math.round(subtotal / splitCount) * (splitCount - 1)
      : Math.round(subtotal / splitCount);
    const shareTax = isLast
      ? tax - Math.round(tax / splitCount) * (splitCount - 1)
      : Math.round(tax / splitCount);
    const shareService = isLast
      ? serviceCharge - Math.round(serviceCharge / splitCount) * (splitCount - 1)
      : Math.round(serviceCharge / splitCount);
    const shareDiscount = isLast
      ? discount - Math.round(discount / splitCount) * (splitCount - 1)
      : Math.round(discount / splitCount);

    const receiptNo = await nextUniqueNumber(
      "receipt",
      "receipts",
      "receipt_no",
      (n) => `R-${new Date().getFullYear()}-${String(n).padStart(4, "0")}`
    );
    const receiptId = newPublicId("rec");

    const receipt = {
      id: receiptId,
      receiptNo,
      orderId: data.orderId,
      orderNumber: order.order_number,
      customerName: customerName || "Guest",
      tableNumber: order.table_number,
      subtotal: shareSubtotal,
      discount: shareDiscount,
      couponCode: i === 0 ? appliedCoupon?.code ?? null : null,
      tax: shareTax,
      serviceCharge: shareService,
      total: shareTotal,
      status: "unpaid",
      paymentMethod: null,
      receiptType: "e",
      createdBy: data.issuedBy || "",
      items: lines.map((it: any) => ({
        id: it.id,
        name: it.name,
        quantity: it.quantity,
        price: it.price,
        variants: safeJson(it.variants),
        addons: safeJson(it.addons),
        specialInstructions: it.special_instructions || "",
      })),
      billedAt,
      paidAt: null,
      splitIndex: i + 1,
      splitCount,
    };

    receipts.push(receipt);

    statements.push(
      db
        .prepare(
          `INSERT INTO receipts
             (id, branch_id, receipt_no, order_id, order_number, customer_name,
              table_number, subtotal, discount, coupon_code, tax, service_charge,
              total, payment_method, receipt_type, created_by, status,
              billed_at, issued_by)
           VALUES (?, 'default-branch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?)`
        )
        .bind(
          receipt.id,
          receipt.receiptNo,
          order.id,
          order.order_number,
          receipt.customerName,
          order.table_number,
          shareSubtotal,
          shareDiscount,
          i === 0 ? appliedCoupon?.code ?? null : null,
          shareTax,
          shareService,
          shareTotal,
          "cash",
          receipt.receiptType,
          receipt.createdBy,
          billedAt,
          data.issuedBy || null
        )
    );
  }

  // The bill is locked in: the stored figures become what the guest owes, and
  // the tab is stamped with the account so a later append cannot change it.
  statements.push(
    db
      .prepare(
        `UPDATE orders SET subtotal = ?, tax = ?, service_charge = ?, total = ?,
                discount = ?, coupon_code = ?, user_id = ?,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`
      )
      .bind(
        subtotal,
        tax,
        serviceCharge,
        total,
        discount,
        appliedCoupon?.code ?? null,
        customerId,
        order.id
      )
  );

  await db.batch(statements);

  await setTableStatusByNumber(order.table_number, "seated");
  await notifyRealtime({ type: "receipts" });

  return { receipt: receipts[0], receipts, order };
}

/**
 * Take payment for an issued bill.
 *
 * This is the only place a table receipt earns points or spends a coupon: the
 * moment of payment is the only moment money is actually received, and points
 * on an unpaid tab would be minted for a bill that might be voided.
 *
 * Idempotent by refusal rather than by no-op — a double-tap at the till
 * returns a conflict instead of paying twice and minting points twice.
 */
/**
 * Record a (possibly partial) payment against an issued bill.
 *
 * A bill can be settled in more than one transaction — part cash, part card,
 * or in instalments. The bill becomes `paid` only when the sum of payments
 * reaches the total, and points are minted at that moment and not before.
 *
 * Returns the running total paid and whether the bill is now fully settled.
 */
export async function recordPayment(data: {
  receiptId: string;
  amount: number;
  method: string;
  createdBy?: string;
  /** Optional tip on top of the payment amount. */
  tipAmount?: number;
}): Promise<{
  paymentId: string;
  paidSoFar: number;
  total: number;
  fullyPaid: boolean;
  pointsEarned: number;
  pointsBalance: number | null;
  tipAmount: number;
}> {
  const db = getDB();
  const receipt = await db
    .prepare("SELECT * FROM receipts WHERE id = ?")
    .bind(data.receiptId)
    .first<any>();

  if (!receipt) throw new Error("Receipt not found");
  if (receipt.status === "paid") {
    throw new Error("This bill has already been paid");
  }
  if (receipt.status === "void" || receipt.status === "refunded") {
    throw new Error("This bill is no longer payable");
  }

  const amount = Math.max(0, Math.round(data.amount));
  if (amount <= 0) throw new Error("Payment amount must be positive");

  const tipAmount = Math.max(0, Math.round(data.tipAmount || 0));

  const paymentId = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO payments (id, branch_id, receipt_id, amount, method, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?)`
    )
    .bind(paymentId, data.receiptId, amount, data.method, data.createdBy || null)
    .run();

  // Record a tip, if any.
  if (tipAmount > 0) {
    const tipId = `tip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await db
      .prepare(
        `INSERT INTO tips (id, branch_id, receipt_id, amount, created_by)
         VALUES (?, 'default-branch', ?, ?, ?, ?)`
      )
      .bind(tipId, data.receiptId, tipAmount, data.createdBy || null)
      .run();
  }

  // How much has been paid so far?
  const { results: payments } = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE receipt_id = ?")
    .bind(data.receiptId)
    .all<any>();
  const paidSoFar = payments?.[0]?.paid || amount;

  const fullyPaid = paidSoFar >= receipt.total;

  let pointsEarned = 0;
  let pointsBalance: number | null = null;

  if (fullyPaid) {
    // Points and coupon settle now, not before — partial payments do not mint.
    const customerId = await orderCustomerId(receipt.order_id);
    if (customerId) {
      if (receipt.coupon_code) {
        await redeemCoupon(customerId, receipt.coupon_code);
      }
      pointsBalance = await awardLoyaltyPointsReturningBalance(
        customerId,
        receipt.total,
        receipt.order_id,
        receipt.order_number
      );
      pointsEarned = pointsForAmount(receipt.total);
    }

    const paidAt = new Date().toISOString();
    await db.batch([
      db
        .prepare(
          `UPDATE receipts SET status = 'paid', paid_at = ?, payment_method = ?,
                  points_earned = ?, points_balance = ?
            WHERE id = ?`
        )
        .bind(paidAt, data.method, pointsEarned, pointsBalance, receipt.id),
      db
        .prepare(
          `UPDATE orders SET payment_status = 'paid', status = 'completed',
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ?`
        )
        .bind(receipt.order_id),
      db
        .prepare(
          `UPDATE kitchen_orders SET status = 'completed',
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE order_id = ?`
        )
        .bind(receipt.order_id),
    ]);

    await setTableStatusByNumber(
      await (async () => {
        const r = await db
          .prepare("SELECT table_number FROM orders WHERE id = ?")
          .bind(receipt.order_id)
          .first<any>();
        return r?.table_number;
      })(),
      "available"
    );

    await decrementStockForOrder(receipt.order_id, receipt.order_number);
  }

  await notifyRealtime({ type: "receipts" });
  if (fullyPaid) await notifyRealtime({ type: "orders" });

  return {
    paymentId,
    paidSoFar,
    total: receipt.total,
    fullyPaid,
    pointsEarned,
    pointsBalance,
    tipAmount,
  };
}

/**
 * Mark an issued bill fully paid in one step (the common case).
 *
 * Kept for backward compatibility with the existing `payReceipt` callers and
 * the POS "settle" flow. Internally records a single payment for the full
 * amount.
 */
export async function payReceipt(data: {
  receiptId: string;
  paymentMethod?: string;
  receiptType?: string;
  createdBy?: string;
  tipAmount?: number;
}): Promise<{ receipt: any; pointsEarned: number }> {
  // Full payment in one step: delegate to recordPayment with the full amount.
  const receipt = await getDB()
    .prepare("SELECT total FROM receipts WHERE id = ?")
    .bind(data.receiptId)
    .first<any>();
  if (!receipt) throw new Error("Receipt not found");

  const result = await recordPayment({
    receiptId: data.receiptId,
    amount: receipt.total,
    method: data.paymentMethod || "cash",
    createdBy: data.createdBy,
    tipAmount: data.tipAmount,
  });

  // Update receipt_type if specified.
  if (data.receiptType) {
    await getDB()
      .prepare("UPDATE receipts SET receipt_type = ? WHERE id = ?")
      .bind(data.receiptType, data.receiptId)
      .run();
  }

  const updated = await getDB()
    .prepare("SELECT * FROM receipts WHERE id = ?")
    .bind(data.receiptId)
    .first<any>();

  return { receipt: updated, pointsEarned: result.pointsEarned };
}

/**
 * Void an unpaid bill, freeing the table for further orders.
 *
 * Soft: the row stays so the register records that a bill was raised and
 * withdrawn. Nothing was paid, so nothing needs unwinding — no points were
 * minted and no coupon redeemed.
 */
export async function voidReceipt(data: {
  receiptId: string;
  reason?: string;
}): Promise<any> {
  const db = getDB();
  const receipt = await db
    .prepare("SELECT * FROM receipts WHERE id = ?")
    .bind(data.receiptId)
    .first<any>();

  if (!receipt) throw new Error("Receipt not found");
  if (receipt.status !== "unpaid") {
    throw new Error(
      receipt.status === "paid"
        ? "A paid bill cannot be voided"
        : "This bill is already void"
    );
  }

  const voided = await db
    .prepare(
      `UPDATE receipts SET status = 'void', voided_at = ?, void_reason = ?
        WHERE id = ? RETURNING *`
    )
    .bind(new Date().toISOString(), data.reason || null, data.receiptId)
    .first<any>();

  // The table is open again: the order keeps its original totals so the waiter
  // can add more, and a fresh bill re-prices from the dish lines.
  await db
    .prepare(
      `UPDATE orders SET coupon_code = NULL,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND payment_status = 'pending'`
    )
    .bind(receipt.order_id)
    .run();

  await notifyRealtime({ type: "receipts" });
  return voided;
}

/** The customer a bill should credit, if the order has one attached. */
async function orderCustomerId(orderId: string): Promise<string | null> {
  const row = await getDB()
    .prepare("SELECT user_id FROM orders WHERE id = ?")
    .bind(orderId)
    .first<any>();
  return row?.user_id || null;
}

/**
 * Award points and report the resulting balance.
 *
 * `awardLoyaltyPoints` deliberately returns nothing, but a receipt needs to
 * print the balance the guest was left with — and a reprint months later must
 * show what it was then, not what it is now. So the balance is read back here
 * and stored on the receipt.
 */
async function awardLoyaltyPointsReturningBalance(
  userId: string,
  orderTotal: number,
  orderId: string,
  orderNumber?: string
): Promise<number> {
  await awardLoyaltyPoints(userId, orderTotal, orderId, orderNumber);
  const row = await getDB()
    .prepare("SELECT points FROM users WHERE id = ?")
    .bind(userId)
    .first<any>();
  return row?.points ?? 0;
}

export async function getReceipt(id: string): Promise<any | null> {
  // A guest may still hold a link from before the entropy fix. Those ids carry
  // only 32 bits and stay resolvable so an emailed e-receipt keeps working; the
  // caller is told which kind it got so it can warn about the weak ones.
  const row = await getDB()
    .prepare("SELECT * FROM receipts WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row) return null;
  let items: any[] = [];
  let orderMeta: any = null;
  let payments: any[] = [];
  if (row.order_id) {
    const db = getDB();
    const [itemsRes, orderRow, paymentsRes] = await Promise.all([
      db
        .prepare("SELECT * FROM order_items WHERE order_id = ?")
        .bind(row.order_id)
        .all<any>(),
      db
        .prepare(
          "SELECT order_type, delivery_address, delivery_fee, delivery_status, delivery_status_updated_at, status, payment_status, refunded_at, refund_reason FROM orders WHERE id = ?"
        )
        .bind(row.order_id)
        .first<any>(),
      db
        .prepare(
          "SELECT id, amount, method, tip_amount, created_by, created_at FROM payments WHERE receipt_id = ? ORDER BY created_at ASC"
        )
        .bind(row.id)
        .all<any>(),
    ]);
    items = (itemsRes.results || []).map((it: any) => ({
      id: it.id,
      name: it.name,
      quantity: it.quantity,
      price: it.price,
      variants: safeJson(it.variants),
      addons: safeJson(it.addons),
    }));
    orderMeta = orderRow;
    payments = (paymentsRes.results || []).map((p: any) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      tipAmount: p.tip_amount || 0,
      createdBy: p.created_by || null,
      createdAt: p.created_at,
    }));
  } else {
    const { results } = await getDB()
      .prepare(
        "SELECT id, amount, method, tip_amount, created_by, created_at FROM payments WHERE receipt_id = ? ORDER BY created_at ASC"
      )
      .bind(row.id)
      .all<any>();
    payments = (results || []).map((p: any) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      tipAmount: p.tip_amount || 0,
      createdBy: p.created_by || null,
      createdAt: p.created_at,
    }));
  }
  return {
    id: row.id,
    receiptNo: row.receipt_no,
    orderId: row.order_id,
    orderNumber: row.order_number,
    customerName: row.customer_name,
    tableNumber: row.table_number,
    subtotal: row.subtotal,
    discount: row.discount || 0,
    couponCode: row.coupon_code || null,
    tax: row.tax,
    serviceCharge: row.service_charge,
    total: row.total,
    paymentMethod: row.payment_method,
    receiptType: row.receipt_type,
    createdBy: row.created_by,
    createdAt: row.created_at,
    status: row.status || "paid",
    legacyId: isLegacyPublicId(row.id),
    billedAt: row.billed_at,
    paidAt: row.paid_at,
    pointsEarned: row.points_earned || 0,
    pointsBalance: row.points_balance ?? null,
    orderType: orderMeta?.order_type || (row.table_number ? "dine-in" : "takeaway"),
    deliveryAddress: orderMeta?.delivery_address || null,
    deliveryFee: orderMeta?.delivery_fee || 0,
    deliveryStatus: orderMeta?.delivery_status || null,
    refundedAt: orderMeta?.refunded_at || row.voided_at || null,
    refundReason: orderMeta?.refund_reason || row.void_reason || null,
    payments,
    items,
  };
}

export async function listReceipts(
  opts: { limit?: number; from?: string } = {}
): Promise<any[]> {
  const limit = opts.limit || 100;
  let sql = `SELECT r.*, o.status AS order_status, o.payment_status AS order_payment_status, o.refunded_at, o.refund_reason
               FROM receipts r
               LEFT JOIN orders o ON o.id = r.order_id`;
  const params: any[] = [];
  if (opts.from) {
    sql += " WHERE r.created_at >= ?";
    params.push(opts.from);
  }
  sql += " ORDER BY r.created_at DESC LIMIT ?";
  params.push(limit);
  const { results } = await getDB().prepare(sql).bind(...params).all<any>();
  return results.map((r: any) => ({
    id: r.id,
    receiptNo: r.receipt_no,
    orderId: r.order_id,
    orderNumber: r.order_number,
    customerName: r.customer_name,
    tableNumber: r.table_number,
    subtotal: r.subtotal,
    discount: r.discount || 0,
    couponCode: r.coupon_code || null,
    tax: r.tax,
    serviceCharge: r.service_charge,
    total: r.total,
    paymentMethod: r.payment_method,
    receiptType: r.receipt_type,
    createdBy: r.created_by,
    createdAt: r.created_at,
    status: r.status || "paid",
    orderStatus: r.order_status || null,
    paymentStatus: r.order_payment_status || null,
    refundedAt: r.refunded_at || null,
    refundReason: r.refund_reason || null,
  }));
}

// ---- Sales report (revenue + receipts by day / week / month) ----
export type SalesPeriod = "daily" | "weekly" | "monthly";

// Buckets use the UTC date portion of stored timestamps (all writes are UTC ISO).
function salesBucketKey(dateStr: string, period: SalesPeriod): string {
  const day = dateStr.slice(0, 10);
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (period === "daily") return day;
  if (period === "weekly") {
    const dow = dt.getUTCDay();
    const diff = (dow + 6) % 7; // days since Monday
    return new Date(Date.UTC(y, m - 1, d - diff)).toISOString().slice(0, 10);
  }
  return day.slice(0, 7); // YYYY-MM
}

const SALES_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SALES_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function salesLabel(key: string, period: SalesPeriod): string {
  const [y, m, d] = key.split("-").map(Number);
  if (period === "daily") {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return `${SALES_DAYS[dt.getUTCDay()]} ${d}`;
  }
  if (period === "weekly") {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return `${SALES_MONTHS[dt.getUTCMonth()]} ${d}`;
  }
  return SALES_MONTHS[m - 1];
}

function buildSalesBuckets(period: SalesPeriod): string[] {
  const keys: string[] = [];
  const now = new Date();
  const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === "daily") {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(todayUTC.getTime() - i * 86400000);
      keys.push(d.toISOString().slice(0, 10));
    }
    return keys;
  }
  if (period === "weekly") {
    const dow = todayUTC.getUTCDay();
    const thisMonday = new Date(todayUTC.getTime() - ((dow + 6) % 7) * 86400000);
    for (let i = 3; i >= 0; i--) {
      const d = new Date(thisMonday.getTime() - i * 7 * 86400000);
      keys.push(d.toISOString().slice(0, 10));
    }
    return keys;
  }
  // monthly — last 6 months including current
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  return keys;
}

export async function getSalesReport(period: SalesPeriod = "daily"): Promise<any> {
  const buckets = buildSalesBuckets(period);
  const firstKey = buckets[0];
  const fromPrefix = period === "monthly" ? firstKey : firstKey;

  const [receipts, paidOrders] = await Promise.all([
    getDB()
      .prepare("SELECT created_at, total FROM receipts WHERE created_at >= ?")
      .bind(fromPrefix)
      .all<any>(),
    getDB()
      .prepare("SELECT created_at, total, payment_status FROM orders WHERE created_at >= ? AND payment_status = 'paid'")
      .bind(fromPrefix)
      .all<any>(),
  ]);

  const bucketMap: Record<string, { revenue: number; receipts: number; orders: number }> = {};
  for (const key of buckets) {
    bucketMap[key] = { revenue: 0, receipts: 0, orders: 0 };
  }
  const rows = receipts.results || [];
  for (const r of rows) {
    const key = salesBucketKey(r.created_at, period);
    if (bucketMap[key]) {
      bucketMap[key].revenue += r.total || 0;
      bucketMap[key].receipts += 1;
    }
  }
  const orderRows = paidOrders.results || [];
  for (const o of orderRows) {
    const key = salesBucketKey(o.created_at, period);
    if (bucketMap[key]) bucketMap[key].orders += 1;
  }

  const data = buckets.map((key) => ({
    key,
    label: salesLabel(key, period),
    ...bucketMap[key],
  }));

  const revenue = data.reduce((s, b) => s + b.revenue, 0);
  const receiptCount = data.reduce((s, b) => s + b.receipts, 0);
  const orders = data.reduce((s, b) => s + b.orders, 0);
  return {
    period,
    buckets: data,
    totals: {
      revenue,
      receipts: receiptCount,
      orders,
      averageRevenue: data.length ? Math.round(revenue / data.length) : 0,
      averageReceipts: data.length ? +(receiptCount / data.length).toFixed(1) : 0,
    },
  };
}

// ---- Helpers ----
function safeJson(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ---- Gift cards ----

/**
 * Sell a gift card.
 *
 * Creates a gift card with a unique code and stores the purchase as a receipt
 * so the money is accounted for. A gift card can be redeemed against any bill
 * until its balance reaches zero.
 */
async function recordGiftCardEvent(data: {
  giftCardId: string;
  eventType: "sold" | "redeemed" | "voided" | "expired";
  amount: number;
  receiptId?: string | null;
  note?: string | null;
  createdBy?: string | null;
}): Promise<void> {
  const db = getDB();
  const id = `gce-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO gift_card_events (id, branch_id, gift_card_id, event_type, amount, receipt_id, note, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      data.giftCardId,
      data.eventType,
      Math.max(0, Math.round(data.amount)),
      data.receiptId || null,
      data.note || null,
      data.createdBy || null
    )
    .run();
}

export async function createGiftCard(data: {
  amount: number;
  purchaserName?: string;
  purchaserEmail?: string;
  createdBy?: string;
  paymentMethod?: string;
  note?: string;
}): Promise<any> {
  const db = getDB();
  const amount = Math.max(0, Math.round(data.amount));
  if (amount <= 0) throw new Error("Gift card amount must be positive");

  const id = `gift-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const code = `GC-${generateToken().slice(0, 8).toUpperCase()}`;
  const purchaserName = data.purchaserName?.trim() || null;
  const purchaserEmail = data.purchaserEmail?.trim().toLowerCase() || null;
  const createdBy = data.createdBy || null;
  const noteParts = [data.paymentMethod ? `Payment: ${data.paymentMethod}` : null, data.note?.trim() || null].filter(Boolean);
  const note = noteParts.length > 0 ? noteParts.join(" · ") : null;

  await db
    .prepare(
      `INSERT INTO gift_cards (id, branch_id, code, balance, original_amount, status, purchaser_name, purchaser_email, purchased_at, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, 'active', ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)`
    )
    .bind(id, code, amount, amount, purchaserName, purchaserEmail, createdBy)
    .run();

  await recordGiftCardEvent({
    giftCardId: id,
    eventType: "sold",
    amount,
    note,
    createdBy,
  });

  return db.prepare("SELECT * FROM gift_cards WHERE id = ?").bind(id).first<any>();
}

/**
 * Validate a gift card code for redemption.
 *
 * Returns the card and its balance if it is active and has a positive balance.
 */
export async function validateGiftCard(code: string): Promise<any | null> {
  const db = getDB();
  const card = await db
    .prepare("SELECT * FROM gift_cards WHERE code = ?")
    .bind(code.trim().toUpperCase())
    .first<any>();
  if (!card || card.status !== "active" || (card.balance || 0) <= 0) return null;
  return card;
}

/**
 * Redeem a gift card against a receipt.
 *
 * Applies the gift card balance toward the bill (up to the remaining total),
 * records it as a payment via the canonical recordPayment path (so loyalty
 * points, coupon redemption, stock decrement and table release all happen when
 * the bill becomes fully paid), then decrements the card.
 */
export async function redeemGiftCard(data: {
  receiptId: string;
  code: string;
  createdBy?: string;
}): Promise<{ giftCard: any; appliedAmount: number; fullyPaid: boolean; pointsEarned: number }> {
  const db = getDB();
  const receipt = await db
    .prepare("SELECT * FROM receipts WHERE id = ?")
    .bind(data.receiptId)
    .first<any>();
  if (!receipt) throw new Error("Receipt not found");
  if (receipt.status !== "unpaid") {
    throw new Error(
      receipt.status === "paid"
        ? "This bill has already been paid"
        : "This bill is no longer payable"
    );
  }

  const card = await validateGiftCard(data.code);
  if (!card) throw new Error("Invalid, expired or empty gift card code");

  // Determine how much of the bill is still unpaid by summing existing payments.
  const { results: payments } = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE receipt_id = ?")
    .bind(data.receiptId)
    .all<any>();
  const paidSoFar = payments?.[0]?.paid || 0;
  const remaining = Math.max(0, receipt.total - paidSoFar);

  const applyAmount = Math.min(card.balance, remaining);
  if (applyAmount <= 0) throw new Error("No remaining balance to pay on this bill");

  // Reserve the card balance first (conditional) so balances cannot go negative
  // and a concurrent redemption cannot double-spend the same funds.
  const newBalance = card.balance - applyAmount;
  const newStatus = newBalance <= 0 ? "redeemed" : card.status;
  const reserved = await db
    .prepare(
      `UPDATE gift_cards SET balance = ?, status = ?,
              redeemed_at = CASE WHEN ? <= 0 THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE redeemed_at END,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ? AND status = 'active' AND balance >= ?`
    )
    .bind(newBalance, newStatus, newBalance, card.id, applyAmount)
    .run();
  const changes = (reserved as any)?.meta?.changes;
  if (changes === 0) {
    throw new Error("Gift card balance changed; please try again");
  }

  // Record payment through the canonical path so points/coupon/stock/table are
  // settled exactly once when the bill becomes fully paid.
  let paymentResult: { fullyPaid: boolean; pointsEarned: number };
  try {
    paymentResult = await recordPayment({
      receiptId: data.receiptId,
      amount: applyAmount,
      method: "giftcard",
      createdBy: data.createdBy,
    });
  } catch (e) {
    // Restore reserved balance if payment recording failed.
    await db
      .prepare(
        `UPDATE gift_cards SET balance = balance + ?, status = 'active',
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
           WHERE id = ?`
      )
      .bind(applyAmount, card.id)
      .run();
    throw e;
  }

  await recordGiftCardEvent({
    giftCardId: card.id,
    eventType: "redeemed",
    amount: applyAmount,
    receiptId: data.receiptId,
    note: `Redeemed against receipt ${receipt.receipt_no || data.receiptId}`,
    createdBy: data.createdBy || null,
  });

  await notifyRealtime({ type: "receipts" });

  return {
    giftCard: {
      id: card.id,
      code: card.code,
      balance: newBalance,
      status: newStatus,
    },
    appliedAmount: applyAmount,
    fullyPaid: paymentResult.fullyPaid,
    pointsEarned: paymentResult.pointsEarned,
  };
}

function mapGiftCardRow(r: any) {
  return {
    id: r.id,
    code: r.code,
    balance: r.balance,
    originalAmount: r.original_amount,
    status: r.status,
    purchaserName: r.purchaser_name,
    purchaserEmail: r.purchaser_email,
    purchasedAt: r.purchased_at,
    redeemedAt: r.redeemed_at,
    voidedAt: r.voided_at || null,
    voidedBy: r.voided_by || null,
    voidReason: r.void_reason || null,
    createdBy: r.created_by || null,
    createdAt: r.created_at,
  };
}

export async function listGiftCards(): Promise<any[]> {
  const db = getDB();
  const { results } = await db
    .prepare(
      `SELECT id, code, balance, original_amount, status, purchaser_name, purchaser_email, purchased_at, redeemed_at, voided_at, voided_by, void_reason, created_by, created_at
         FROM gift_cards
         ORDER BY created_at DESC`
    )
    .all<any>();
  return (results || []).map(mapGiftCardRow);
}

export async function getGiftCardDetail(id: string): Promise<{ card: any; events: any[] } | null> {
  const db = getDB();
  const row = await db
    .prepare(
      `SELECT id, code, balance, original_amount, status, purchaser_name, purchaser_email, purchased_at, redeemed_at, voided_at, voided_by, void_reason, created_by, created_at
         FROM gift_cards WHERE id = ?`
    )
    .bind(id)
    .first<any>();
  if (!row) return null;
  const { results } = await db
    .prepare(
      `SELECT e.id, e.event_type, e.amount, e.receipt_id, e.note, e.created_by, e.created_at,
              r.receipt_no
         FROM gift_card_events e
         LEFT JOIN receipts r ON r.id = e.receipt_id
        WHERE e.gift_card_id = ?
        ORDER BY e.created_at DESC`
    )
    .bind(id)
    .all<any>();
  return {
    card: mapGiftCardRow(row),
    events: (results || []).map((e: any) => ({
      id: e.id,
      eventType: e.event_type,
      amount: e.amount,
      receiptId: e.receipt_id,
      receiptNo: e.receipt_no || null,
      note: e.note,
      createdBy: e.created_by,
      createdAt: e.created_at,
    })),
  };
}

export async function voidGiftCard(data: {
  id: string;
  reason: string;
  voidedBy?: string;
  status?: "voided" | "expired";
}): Promise<any> {
  const db = getDB();
  const reason = data.reason.trim();
  if (!reason) throw new Error("Void reason is required");

  const row = await db.prepare("SELECT * FROM gift_cards WHERE id = ?").bind(data.id).first<any>();
  if (!row) throw new Error("Gift card not found");
  if (row.status === "voided") throw new Error("Gift card is already voided");
  if (row.status === "expired") throw new Error("Gift card is already expired");
  if (row.status === "redeemed") throw new Error("A fully redeemed gift card cannot be voided/expired");

  const nextStatus = data.status === "expired" ? "expired" : "voided";
  const result = await db
    .prepare(
      `UPDATE gift_cards
          SET status = ?, voided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), voided_by = ?, void_reason = ?
        WHERE id = ? AND status = 'active'`
    )
    .bind(nextStatus, data.voidedBy || null, reason, data.id)
    .run();
  const changes = (result as any)?.meta?.changes;
  if (changes === 0) {
    // Re-read to give a clear conflict message.
    const latest = await db.prepare("SELECT status FROM gift_cards WHERE id = ?").bind(data.id).first<any>();
    if (!latest) throw new Error("Gift card not found");
    if (latest.status === "redeemed") throw new Error("Gift card was redeemed and cannot be voided/expired");
    if (latest.status === "voided" || latest.status === "expired") throw new Error(`Gift card is already ${latest.status}`);
    throw new Error("Gift card could not be updated");
  }

  await recordGiftCardEvent({
    giftCardId: data.id,
    eventType: nextStatus,
    amount: row.balance || 0,
    note: reason,
    createdBy: data.voidedBy || null,
  });

  return getGiftCardDetail(data.id);
}