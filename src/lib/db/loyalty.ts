import { getDB } from "./shared";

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

