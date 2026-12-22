import { canCancelOrder } from "../order-cancel";
import { newPublicId, isLegacyPublicId } from "../public-id";
import { computeTotals } from "../pricing";
import { getDB, generateToken, notifyRealtime } from "./shared";
import { nextUniqueNumber } from "./counters";
import { getDishesByIds, getAddonsByIds } from "./menu";
import { setTableStatusByNumber } from "./tables";
import { decrementStockForOrder, autoHideSoldOutDishes } from "./inventory";
import { normalizeDeliveryStatus, isValidDeliveryStatus } from "./order-status";
import { voidReceipt } from "./receipts";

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

export async function listOrders(): Promise<any[]> {
  const { results: orders } = await getDB()
    .prepare("SELECT * FROM orders ORDER BY created_at DESC")
    .all<any>();
  return await injectOrderItems(orders);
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
