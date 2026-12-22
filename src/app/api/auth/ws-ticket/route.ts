import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/db";
import { generateToken, getKV } from "@/lib/db";
import { getToken } from "@/lib/auth";
import { enforceRequestRateLimit } from "@/lib/request-throttle";

/**
 * Issue a short-lived ticket for the realtime WebSocket.
 *
 * The browser needs a credential to open the WS connection (which goes to a
 * separate origin, so the httpOnly session cookie is not sent). Returning the
 * session token would defeat the httpOnly protection, so we mint a single-
 * purpose ticket stored in KV with a short TTL instead.
 */
export async function GET(request: NextRequest) {
  const limited = await enforceRequestRateLimit(request, {
    scope: "ws-ticket",
    limit: 60,
    windowSeconds: 300,
    message: "Too many realtime connection attempts. Please wait and try again.",
  });
  if (limited) return limited;

  const token = getToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(token);
  if (!session) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const ticket = generateToken();
    await getKV().put(`ws-ticket:${ticket}`, session.userId, { expirationTtl: 120 });
    return NextResponse.json({ success: true, data: { ticket } });
  } catch {
    // Local dev may not have KV; fall back to no ticket (client will connect
    // without one and the realtime worker allows LOCAL_MODE).
    return NextResponse.json({ success: true, data: { ticket: null } });
  }
}
