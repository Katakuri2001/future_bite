import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, requirePOS } from "@/lib/auth";
import { getGiftCardDetail, voidGiftCard } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Gift card detail + audit history.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await requirePOS(request);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  try {
    const detail = await getGiftCardDetail(id);
    if (!detail) {
      return NextResponse.json({ success: false, error: "Gift card not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: detail });
  } catch (e) {
    console.error("gift-cards/[id] GET error:", e);
    return NextResponse.json({ success: false, error: "Could not load gift card" }, { status: 500 });
  }
}

/**
 * Void/expire a gift card (admin/manager). Voided cards cannot be redeemed.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const schema = z.object({
    action: z.enum(["void", "expire"]).default("void"),
    reason: z.string().trim().min(3, "Reason is required").max(300),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message || "Invalid request";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }

  const { id } = await params;
  try {
    const detail = await voidGiftCard({
      id,
      reason: parsed.data.reason,
      voidedBy: auth.session.name || auth.session.email || "admin",
      status: parsed.data.action === "expire" ? "expired" : "voided",
    });
    return NextResponse.json({
      success: true,
      data: detail,
      message: parsed.data.action === "expire" ? "Gift card expired" : "Gift card voided",
    });
  } catch (e: any) {
    const message = String(e?.message || e);
    const conflict = /not found|already|redeemed/i.test(message);
    return NextResponse.json(
      { success: false, error: message },
      { status: conflict ? 409 : 500 }
    );
  }
}
