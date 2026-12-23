import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  findUserByEmail: vi.fn(),
  verifyPassword: vi.fn(),
  createSession: vi.fn(),
  deleteSessionsForUser: vi.fn(),
  sanitizeUser: vi.fn((u: any) => ({ id: u.id, email: u.email, name: u.name, role: u.role })),
  enforceAuthRateLimit: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  findUserByEmail: mocks.findUserByEmail,
  verifyPassword: mocks.verifyPassword,
  createSession: mocks.createSession,
  deleteSessionsForUser: mocks.deleteSessionsForUser,
  sanitizeUser: mocks.sanitizeUser,
}));

vi.mock("@/lib/auth-throttle", () => ({
  enforceAuthRateLimit: mocks.enforceAuthRateLimit,
}));

import { POST } from "./route";

function loginRequest(
  body: unknown,
  headers: Record<string, string> = { origin: "https://futurebite.example", host: "futurebite.example" }
) {
  return new NextRequest("https://futurebite.example/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("POST /api/auth/login", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enforceAuthRateLimit.mockResolvedValue(null);
    mocks.findUserByEmail.mockResolvedValue({
      id: "user-1",
      email: "a@b.com",
      name: "A",
      role: "customer",
      password_hash: "hashed",
    });
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.createSession.mockResolvedValue("session-token-abc");
    mocks.deleteSessionsForUser.mockResolvedValue(0);
  });

  it("returns user data without exposing the session token and sets an httpOnly cookie", async () => {
    const res = await POST(loginRequest({ email: "a@b.com", password: "pw" }));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json).toEqual({
      success: true,
      data: { user: { id: "user-1", email: "a@b.com", name: "A", role: "customer" } },
    });
    // The session token must never be handed to JS-readable response body.
    expect(JSON.stringify(json)).not.toContain("session-token-abc");
    expect(json.token).toBeUndefined();
    expect(json.data.token).toBeUndefined();

    const setCookie = res.headers.get("set-cookie") || "";
    expect(setCookie).toContain("token=session-token-abc");
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("secure");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("path=/");
    expect(setCookie.toLowerCase()).toMatch(/max-age=86400/);
  });

  it("rejects a cross-origin mutating request (CSRF/origin guard)", async () => {
    const res = await POST(
      loginRequest(
        { email: "a@b.com", password: "pw" },
        { origin: "https://evil.example", host: "futurebite.example" }
      )
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(String(json.error).toLowerCase()).toContain("cross-origin");
    expect(mocks.findUserByEmail).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("returns 429 when the auth rate limit is exhausted", async () => {
    mocks.enforceAuthRateLimit.mockResolvedValueOnce(
      NextResponse.json(
        { success: false, error: "Too many attempts. Please wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": "42", "X-RateLimit-Remaining": "0" } }
      )
    );

    const res = await POST(loginRequest({ email: "a@b.com", password: "pw" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mocks.findUserByEmail).not.toHaveBeenCalled();
  });

  it("returns 401 for invalid credentials without creating a session", async () => {
    mocks.verifyPassword.mockResolvedValueOnce(false);

    const res = await POST(loginRequest({ email: "a@b.com", password: "wrong" }));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
