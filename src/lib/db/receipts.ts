import { canIssueBill } from "../receipt-lifecycle";
import { newPublicId, isLegacyPublicId } from "../public-id";
import { computeTotals } from "../pricing";
import { getDB, generateToken, notifyRealtime, safeJson } from "./shared";
import { nextUniqueNumber } from "./counters";
import { setTableStatusByNumber } from "./tables";
import { decrementStockForOrder } from "./inventory";
import { awardLoyaltyPoints, redeemCoupon, validateCoupon, pointsForAmount } from "./loyalty";
import { normalizeDeliveryStatus } from "./order-status";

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
        `INSERT INTO receipts (id, branch_id, receipt_no, order_id, order_number, customer_name, table_number, subtotal, discount, coupon_code, tax, service_charge, delivery_fee, total, payment_method, receipt_type, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        deliveryFee,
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
  const deliveryFee = Math.max(0, parseInt(order.delivery_fee) || 0);
  const fullTotal = total + deliveryFee;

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
      fullTotal,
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
    deliveryFee,
    total: fullTotal,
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
      `INSERT INTO receipts (id, branch_id, receipt_no, order_id, order_number, customer_name, table_number, subtotal, discount, coupon_code, tax, service_charge, delivery_fee, total, payment_method, receipt_type, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      deliveryFee,
      fullTotal,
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
    await awardLoyaltyPoints(customerId, fullTotal, order.id, order.order_number);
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
  const deliveryFee = Math.max(0, parseInt(order.delivery_fee) || 0);
  const fullTotal = total + deliveryFee;

  const splitCount = Math.max(1, Math.min(10, data.splitCount || 1));

  const billedAt = new Date().toISOString();

  // Split the total into N shares. The first N-1 get floor(total/N); the last
  // gets the remainder, so the shares always sum to the total exactly.
  const baseShare = Math.floor(fullTotal / splitCount);
  const shares: number[] = [];
  for (let i = 0; i < splitCount; i++) {
    if (i === splitCount - 1) {
      shares.push(fullTotal - baseShare * (splitCount - 1));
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
      ? fullTotal - baseShare * (splitCount - 1)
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
    const shareDelivery = isLast
      ? deliveryFee - Math.round(deliveryFee / splitCount) * (splitCount - 1)
      : Math.round(deliveryFee / splitCount);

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
              delivery_fee, total, payment_method, receipt_type, created_by, status,
              billed_at, issued_by)
           VALUES (?, 'default-branch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?, ?)`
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
          shareDelivery,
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
        fullTotal,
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

  // How much has been paid so far (before this payment)?
  const paidRow = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE receipt_id = ?")
    .bind(data.receiptId)
    .first<any>();
  const paidBefore = paidRow?.paid || 0;
  const remaining = Math.max(0, receipt.total - paidBefore);
  if (remaining <= 0) {
    // Already fully paid by prior payments but receipt status lags; treat as paid.
    throw new Error("This bill has already been paid");
  }

  // Cap to remaining to avoid accidental over-recording on duplicate submissions.
  const appliedAmount = Math.min(amount, remaining);

  const paymentId = `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  // Insert payment only while the receipt is still unpaid and not already fully
  // paid (guards concurrent settlement / duplicate submissions).
  const ins = await db
    .prepare(
      `INSERT INTO payments (id, branch_id, receipt_id, amount, method, created_by)
       SELECT ?, 'default-branch', ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM receipts WHERE id = ? AND status = 'unpaid')
          AND (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE receipt_id = ?) < (SELECT total FROM receipts WHERE id = ?)`
    )
    .bind(
      paymentId,
      data.receiptId,
      appliedAmount,
      data.method,
      data.createdBy || null,
      data.receiptId,
      data.receiptId,
      data.receiptId
    )
    .run();
  const inserted = ((ins as any)?.meta?.changes ?? 1) as number;
  if (inserted === 0) {
    const latest = await db
      .prepare("SELECT status FROM receipts WHERE id = ?")
      .bind(data.receiptId)
      .first<any>();
    if (latest?.status === "paid") {
      throw new Error("This bill has already been paid");
    }
    throw new Error("This bill is no longer payable");
  }

  // Record a tip, if any (only after the payment was accepted).
  if (tipAmount > 0) {
    const tipId = `tip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await db
      .prepare(
        `INSERT INTO tips (id, branch_id, receipt_id, amount, created_by)
         VALUES (?, 'default-branch', ?, ?, ?)`
      )
      .bind(tipId, data.receiptId, tipAmount, data.createdBy || null)
      .run();
  }

  // How much has been paid so far?
  const { results: payments } = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE receipt_id = ?")
    .bind(data.receiptId)
    .all<any>();
  const paidSoFar = payments?.[0]?.paid || appliedAmount;

  const fullyPaid = paidSoFar >= receipt.total;

  let pointsEarned = 0;
  let pointsBalance: number | null = null;

  if (fullyPaid) {
    // Claim settlement atomically. Only the winner runs side effects, preventing
    // double-awarded points / double-decremented stock on concurrent calls.
    const paidAt = new Date().toISOString();
    const claim = await db
      .prepare(
        `UPDATE receipts SET status = 'paid', paid_at = ?, payment_method = ?
          WHERE id = ? AND status = 'unpaid'`
      )
      .bind(paidAt, data.method, receipt.id)
      .run();
    const claimed = ((claim as any)?.meta?.changes ?? 0) as number;

    if (claimed > 0) {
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

      await db.batch([
        db
          .prepare(
            `UPDATE receipts SET points_earned = ?, points_balance = ?
              WHERE id = ?`
          )
          .bind(pointsEarned, pointsBalance, receipt.id),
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

      const orderRow = await db
        .prepare("SELECT table_number FROM orders WHERE id = ?")
        .bind(receipt.order_id)
        .first<any>();
      await setTableStatusByNumber(orderRow?.table_number, "available");

      await decrementStockForOrder(receipt.order_id, receipt.order_number);
    } else {
      // Another concurrent call settled first. Do not run side effects.
      const settled = await db
        .prepare("SELECT points_earned, points_balance, status FROM receipts WHERE id = ?")
        .bind(receipt.id)
        .first<any>();
      pointsEarned = settled?.points_earned || 0;
      pointsBalance = settled?.points_balance ?? null;
    }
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
    deliveryFee: row.delivery_fee ?? orderMeta?.delivery_fee ?? 0,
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
    deliveryFee: r.delivery_fee || 0,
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
