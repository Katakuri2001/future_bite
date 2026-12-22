import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { deleteSessionsForUser } from "@/lib/db";
import { assertSameOrigin } from "@/lib/csrf";
import { sessionCookieOptions } from "@/lib/auth-security";

/**
 * Logout from all devices: invalidates every session for the authenticated user,
 * including the current one, then clears the session cookie.
 */
export async function POST(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const auth = await requireSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const revoked = await deleteSessionsForUser(auth.session.userId);
    const res = NextResponse.json({
      success: true,
      data: { revokedSessions: revoked },
    });
    res.cookies.set("token", "", { ...sessionCookieOptions(0), httpOnly: true });
    return res;
  } catch (e) {
    console.error("logout-all error:", e);
    return NextResponse.json(
      { success: false, error: "Could not log out from all devices" },
      { status: 500 }
    );
  }
}
