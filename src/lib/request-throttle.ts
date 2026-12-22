import { NextResponse } from "next/server";
import { getKV } from "./db";
import { checkRateLimit, ipKey, type RateRecord } from "./rate-limit";

type ThrottleOptions = {
  /** KV key scope (e.g. "waitlist", "reservations"). */
  scope: string;
  /** Max attempts per window per IP. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
  message?: string;
};

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Generic per-IP rate limit for public/mutating endpoints.
 * Fails open if KV is unavailable (matches auth-throttle behavior).
 */
export async function enforceRequestRateLimit(
  request: Request,
  options: ThrottleOptions
): Promise<NextResponse | null> {
  const key = `rl:${options.scope}:${ipKey(clientIp(request))}`;
  let kv: KVNamespace;
  try {
    kv = getKV();
  } catch {
    return null;
  }

  let raw: string | null = null;
  try {
    raw = await kv.get(key);
  } catch {
    return null;
  }

  let record: RateRecord | null = null;
  if (raw) {
    try {
      record = JSON.parse(raw) as RateRecord;
    } catch {
      record = null;
    }
  }

  const decision = checkRateLimit(
    key,
    record,
    options.windowSeconds,
    options.limit
  );
  if (!decision.allowed) {
    return NextResponse.json(
      {
        success: false,
        error:
          options.message ||
          "Too many requests. Please wait a few minutes and try again.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(decision.retryAfterSeconds),
          "X-RateLimit-Limit": String(options.limit),
          "X-RateLimit-Remaining": "0",
        },
      }
    );
  }

  try {
    await kv.put(key, JSON.stringify(decision.record), {
      expirationTtl: options.windowSeconds + 60,
    });
  } catch {
    // Do not fail the request if counting fails.
  }

  return null;
}
