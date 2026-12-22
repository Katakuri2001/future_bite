import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { cleanupExpiredSessions } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";

/** Admin/scheduled maintenance: remove expired session rows from D1. */
export async function POST(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const deleted = await cleanupExpiredSessions();
    return NextResponse.json({ success: true, data: { deleted } });
  } catch (e) {
    console.error("session cleanup error:", e);
    return NextResponse.json(
      { success: false, error: "Could not clean up sessions" },
      { status: 500 }
    );
  }
}
