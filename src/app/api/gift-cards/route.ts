import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePOS } from "@/lib/auth";
import { createGiftCard, redeemGiftCard, listGiftCards, validateGiftCard } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";

const createSchema = z.object({
  amount: z.number().int().positive().max(100000),
  purchaserName: z.string().max(100).optional(),
  purchaserEmail: z.string().email().optional(),
});

/**
 * Sell a gift card.
 *
 * Creates a gift card with a unique code at the given amount. The card can be
 * redeemed against any future bill until its balance reaches zero.
 */
export async function POST(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requirePOS(request);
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

  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Amount is required" },
      { status: 400 }
    );
  }

  try {
    const card = await createGiftCard({
      amount: parsed.data.amount,
      purchaserName: parsed.data.purchaserName,
      purchaserEmail: parsed.data.purchaserEmail,
    });
    return NextResponse.json({
      success: true,
      data: {
        id: card.id,
        code: card.code,
        balance: card.balance,
        status: card.status,
      },
      message: `Gift card ${card.code} created for ${card.balance} kyat`,
    });
  } catch (e: any) {
    console.error("gift-cards POST error:", e);
    return NextResponse.json(
      { success: false, error: "Could not create gift card" },
      { status: 500 }
    );
  }
}

/**
 * Redeem a gift card against a receipt (partial redemptions allowed).
 */
export async function PATCH(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const auth = await requirePOS(request);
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

  const schema = z.object({
    receiptId: z.string().min(1),
    code: z.string().min(1),
  });

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "receiptId and code are required" },
      { status: 400 }
    );
  }

  try {
    const result = await redeemGiftCard({
      receiptId: parsed.data.receiptId,
      code: parsed.data.code,
      createdBy: auth.session.name || "cashier",
    });

    return NextResponse.json({
      success: true,
      data: {
        giftCard: result.giftCard,
        appliedAmount: result.appliedAmount,
        fullyPaid: result.fullyPaid,
        pointsEarned: result.pointsEarned,
      },
      message: result.fullyPaid
        ? `Bill paid — ${result.appliedAmount} kyat applied from gift card ${result.giftCard.code}`
        : `Applied ${result.appliedAmount} kyat from gift card ${result.giftCard.code}`,
    });
  } catch (e: any) {
    const message = String((e && (e.message || e)) || e);
    const conflict = /not found|already|expired|empty|no remaining/i.test(
      message
    );
    return NextResponse.json(
      { success: false, error: message },
      { status: conflict ? 409 : 500 }
    );
  }
}

/**
 * List gift cards (staff only), or validate a single card by code.
 */
export async function GET(request: NextRequest) {
  const auth = await requirePOS(request);
  if (auth instanceof NextResponse) return auth;

  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    try {
      const card = await validateGiftCard(code);
      return NextResponse.json({
        success: true,
        data: card
          ? {
              id: card.id,
              code: card.code,
              balance: card.balance,
              status: card.status,
            }
          : null,
        message: card ? null : "Invalid, expired or empty gift card code",
      });
    } catch {
      return NextResponse.json(
        { success: false, error: "Could not validate gift card" },
        { status: 500 }
      );
    }
  }

  try {
    const data = await listGiftCards();
    return NextResponse.json({ success: true, data });
  } catch (e) {
    console.error("gift-cards GET error:", e);
    return NextResponse.json(
      { success: false, error: "Could not load gift cards" },
      { status: 500 }
    );
  }
}