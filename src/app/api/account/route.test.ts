import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const firstMock = vi.fn();
const allMock = vi.fn();
const bindMock = vi.fn(() => ({ first: firstMock, all: allMock }));
const prepareMock = vi.fn(() => ({ bind: bindMock }));

const requireSessionMock = vi.fn();
const listActiveCouponsMock = vi.fn();

vi.mock("@/lib/db", () => ({
  getDB: () => ({ prepare: prepareMock }),
  listActiveCoupons: (...args: any[]) => listActiveCouponsMock(...args),
}));

vi.mock("@/lib/auth", () => ({
  requireSession: (...args: any[]) => requireSessionMock(...args),
}));

import { GET } from "./route";

describe("GET /api/account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bindMock.mockImplementation(() => ({ first: firstMock, all: allMock }));
    prepareMock.mockImplementation(() => ({ bind: bindMock }));
    requireSessionMock.mockResolvedValue({ session: { userId: "u1", email: "a@b.com" } });
    listActiveCouponsMock.mockResolvedValue([{ code: "C1", amount: 1000, expiresAt: null }]);
  });

  it("maps loyalty lifetime totals and events from the correct queries", async () => {
    // Promise.all order: profile.first, coupons, orders.all, reservations.all, events.all, totals.first
    firstMock
      .mockResolvedValueOnce({
        id: "u1",
        email: "a@b.com",
        name: "A",
        role: "customer",
        phone: null,
        points: 120,
        total_spent: 50000,
        created_at: "2026-01-01",
      })
      // totals.first (6th query)
      .mockResolvedValueOnce({ earned: 300, redeemed: 100 });

    allMock
      // orders.all
      .mockResolvedValueOnce({ results: [] })
      // reservations.all
      .mockResolvedValueOnce({ results: [] })
      // events.all
      .mockResolvedValueOnce({
        results: [
          { points_earned: 10, coupon_code: null, reason: "order", created_at: "2026-01-02" },
        ],
      });

    const res = await GET(new NextRequest("https://futurebite.example/api/account"));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.data.loyalty.lifetimeEarned).toBe(300);
    expect(json.data.loyalty.lifetimeRedeemed).toBe(100);
    expect(json.data.loyalty.events).toEqual([
      { pointsEarned: 10, couponCode: null, reason: "order", createdAt: "2026-01-02" },
    ]);
    // sanity: points come from profile, not swapped
    expect(json.data.loyalty.points).toBe(120);
  });
});
