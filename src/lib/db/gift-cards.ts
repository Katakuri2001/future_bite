import { getDB, generateToken, notifyRealtime } from "./shared";
import { recordPayment } from "./receipts";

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
    // Only restore the reserved balance if no payment row was actually recorded.
    // Restoring blindly after a mid-flow failure would leave a recorded payment
    // AND return funds to the card (money mismatch).
    const paidRow = await db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE receipt_id = ?")
      .bind(data.receiptId)
      .first<any>();
    const paidAfter = paidRow?.paid || 0;
    if (paidAfter <= paidSoFar) {
      await db
        .prepare(
          `UPDATE gift_cards SET balance = balance + ?, status = 'active',
                  redeemed_at = CASE WHEN balance + ? > 0 THEN NULL ELSE redeemed_at END,
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
             WHERE id = ?`
        )
        .bind(applyAmount, applyAmount, card.id)
        .run();
    }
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
