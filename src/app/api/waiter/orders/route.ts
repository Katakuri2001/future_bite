import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireWaiter } from "@/lib/auth";
import { takeTableOrder } from "@/lib/waiter";
import { assertSameOrigin } from "@/lib/csrf";

/**
 * Take a table order, or add dishes to the table's open bill.
 *
 * Ids and quantities only — prices are always resolved from the database, so a
 * caller cannot dictate what a dish costs.
 */
const orderSchema = z.object({
  tableNumber: z.number().int().positive(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1),
        quantity: z.number().int().positive().max(50),
        specialInstructions: z.string().max(500).optional().default(""),
      })
    )
    .min(1)
    .max(50),
});

export async function POST(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requireWaiter(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid order",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    const result = await takeTableOrder({
      tableNumber: parsed.data.tableNumber,
      items: parsed.data.items,
      waiterId: auth.session.userId,
    });
    return NextResponse.json({ success: true, data: result });
  } catch (e: any) {
    const message = String((e && (e.message || e)) || e);
    // Our own domain messages are safe to surface; anything else is a database
    // or infrastructure failure and must not leak schema or query details.
    const safe =
      message.startsWith("Dish not found") ||
      message.includes("unavailable") ||
      message.includes("not found");
    if (safe) {
      return NextResponse.json(
        { success: false, error: message },
        { status: 409 }
      );
    }
    console.error("waiter/orders error:", e);
    return NextResponse.json(
      { success: false, error: "Could not place that order" },
      { status: 500 }
    );
  }
}