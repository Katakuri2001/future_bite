import { SESSION_MAX_AGE_SECONDS, isSessionExpired, sessionTtlSeconds } from "../auth-security";
import { getDB, getKV, generateToken } from "./shared";
import type { DbUser, SafeUser, SessionRecord, UserRole } from "./types";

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
