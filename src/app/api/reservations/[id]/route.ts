import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { getDB, setTableStatusByNumber } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";
import { canTransitionReservation, isSeatConflict } from "@/lib/reservation-lifecycle";

const schema = z.object({
  status: z.enum(["confirmed", "seated", "completed", "cancelled", "no-show"]),
  override: z.boolean().optional(),
});

/**
 * Advance a reservation through its lifecycle: confirmed -> seated -> completed,
 * or cancelled / no-show when the guest does not arrive.
 *
 * Staff only.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requireStaff(request);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "status must be confirmed/seated/completed/cancelled/no-show" },
      { status: 400 }
    );
  }

  const { status, override } = parsed.data;

  try {
    const db = getDB();
    const current = await db
      .prepare("SELECT * FROM reservations WHERE id = ?")
      .bind(id)
      .first<any>();
    if (!current) {
      return NextResponse.json(
        { success: false, error: "Reservation not found" },
        { status: 404 }
      );
    }

    const transition = canTransitionReservation(current.status, status);
    if (!transition.ok) {
      return NextResponse.json(
        { success: false, error: transition.reason },
        { status: 409 }
      );
    }

    // Seating onto an occupied table is a real-world conflict (double-seating).
    // Surface it clearly; staff can override when they know it's intentional.
    if (status === "seated" && current.table_number != null) {
      const table = await db
        .prepare("SELECT number, status FROM tables WHERE number = ?")
        .bind(current.table_number)
        .first<{ number: number; status: string }>();
      if (table && isSeatConflict(table.status) && !override) {
        return NextResponse.json(
          {
            success: false,
            error: `Table ${table.number} is currently ${table.status}. Override to seat anyway.`,
            conflict: true,
            tableNumber: table.number,
            tableStatus: table.status,
          },
          { status: 409 }
        );
      }
    }

    await db
      .prepare(
        `UPDATE reservations SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`
      )
      .bind(status, id)
      .run();

    if (status === "seated" && current.table_number != null) {
      await setTableStatusByNumber(Number(current.table_number), "seated");
    }

    const updated = await db
      .prepare("SELECT * FROM reservations WHERE id = ?")
      .bind(id)
      .first<any>();

    return NextResponse.json({
      success: true,
      data: {
        id: updated.id,
        status: updated.status,
        orderNumber: updated.order_number,
        tableNumber: updated.table_number,
        customerName: updated.customer_name,
      },
      message: `Reservation ${status}.`,
    });
  } catch (e) {
    console.error("reservations PATCH error:", e);
    return NextResponse.json(
      { success: false, error: "Could not update that reservation." },
      { status: 500 }
    );
  }
}