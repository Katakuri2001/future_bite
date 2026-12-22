import { NextRequest, NextResponse } from "next/server";
import { requireSession, requireStaff } from "@/lib/auth";
import { cancelOrder, getDB } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";

/**
 * GET: customer-facing order detail/tracking for the signed-in owner only.
 * PATCH: cancel an unpaid order (staff).
 */

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const userId = auth.session.userId;
  const db = getDB();

  const order = await db
    .prepare(
      `SELECT id, order_number, table_number, subtotal, discount, tax, service_charge, total,
              status, payment_status, created_at, updated_at,
              order_type, delivery_address, delivery_fee, delivery_status, delivery_status_updated_at
       FROM orders WHERE id = ? AND user_id = ?`
    )
    .bind(id, userId)
    .first<any>();

  if (!order) {
    return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
  }

  const { results: items } = await db
    .prepare("SELECT name, quantity, price, special_instructions FROM order_items WHERE order_id = ? ORDER BY created_at ASC")
    .bind(id)
    .all<any>();

  return NextResponse.json({
    success: true,
    data: {
      id: order.id,
      orderNumber: order.order_number,
      tableNumber: order.table_number,
      subtotal: order.subtotal,
      discount: order.discount || 0,
      tax: order.tax,
      serviceCharge: order.service_charge,
      total: order.total,
      status: order.status,
      paymentStatus: order.payment_status,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      orderType: order.order_type || (order.table_number ? "dine-in" : "takeaway"),
      deliveryAddress: order.delivery_address || null,
      deliveryFee: order.delivery_fee || 0,
      deliveryStatus: order.delivery_status || null,
      deliveryStatusUpdatedAt: order.delivery_status_updated_at || null,
      items: (items || []).map((it: any) => ({
        name: it.name,
        quantity: it.quantity,
        price: it.price,
        specialInstructions: it.special_instructions || "",
      })),
    },
  });
}

export async function PATCH(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requireStaff(request);
  if (auth instanceof NextResponse) return auth;

  const id = request.nextUrl.pathname.split("/").pop();
  if (!id) {
    return NextResponse.json(
      { success: false, error: "Order id is required" },
      { status: 400 }
    );
  }

  try {
    await request.json();
  } catch {
    // A body is optional for cancellation.
  }

  try {
    const order = await cancelOrder(id);
    if (!order) {
      return NextResponse.json(
        { success: false, error: "Order not found" },
        { status: 404 }
      );
    }
    return NextResponse.json({
      success: true,
      data: {
        id: order.id,
        orderNumber: order.order_number,
        status: order.status,
        paymentStatus: order.payment_status,
      },
      message: "Order cancelled",
    });
  } catch (e: any) {
    const message = String((e && (e.message || e)) || e);
    const conflict = /already|refund|cancel/i.test(message);
    return NextResponse.json(
      { success: false, error: message },
      { status: conflict ? 409 : 500 }
    );
  }
}
