import { describe, it, expect, vi, beforeEach } from "vitest";

const firstMock = vi.fn();
const allMock = vi.fn();
const runMock = vi.fn();
const bindMock = vi.fn(() => ({ first: firstMock, all: allMock, run: runMock }));
const prepareMock = vi.fn(() => ({ bind: bindMock }));

vi.mock("./shared", () => ({
  getDB: () => ({ prepare: prepareMock }),
  generateToken: () => "deadbeefcafe",
  notifyRealtime: vi.fn(async () => {}),
  safeJson: (v: string | null) => (v ? JSON.parse(v) : []),
}));

const recordPaymentMock = vi.fn();
vi.mock("./receipts", () => ({
  recordPayment: (...args: unknown[]) => recordPaymentMock(...args),
}));

import { validateGiftCard, voidGiftCard, redeemGiftCard } from "./gift-cards";

function resetDb() {
  vi.clearAllMocks();
  // default bind chain returns this-shaped object each call
  bindMock.mockImplementation(() => ({ first: firstMock, all: allMock, run: runMock }));
  prepareMock.mockImplementation(() => ({ bind: bindMock }));
}

describe("gift card validation/redeem/void invariants", () => {
  beforeEach(() => {
    resetDb();
  });

  it("validateGiftCard rejects unknown, inactive, or empty-balance cards", async () => {
    firstMock.mockResolvedValueOnce(null);
    expect(await validateGiftCard("GC-NONE")).toBeNull();

    firstMock.mockResolvedValueOnce({ id: "g1", status: "voided", balance: 5000 });
    expect(await validateGiftCard("gc-void")).toBeNull();

    firstMock.mockResolvedValueOnce({ id: "g2", status: "active", balance: 0 });
    expect(await validateGiftCard("GC-ZERO")).toBeNull();
  });

  it("validateGiftCard normalizes code (trim + uppercase) and accepts active balance", async () => {
    const card = { id: "g3", code: "GC-ABCD1234", status: "active", balance: 15000 };
    firstMock.mockResolvedValueOnce(card);

    const result = await validateGiftCard("  gc-abcd1234  ");

    expect(prepareMock).toHaveBeenCalled();
    expect(bindMock).toHaveBeenCalledWith("GC-ABCD1234");
    expect(result).toEqual(card);
  });

  it("voidGiftCard refuses empty reason, missing card, and non-voidable statuses", async () => {
    await expect(
      voidGiftCard({ id: "g1", reason: "   ", voidedBy: "admin" })
    ).rejects.toThrow(/reason is required/i);

    // not found
    firstMock.mockResolvedValueOnce(null);
    await expect(
      voidGiftCard({ id: "g-missing", reason: "mistake", voidedBy: "admin" })
    ).rejects.toThrow(/not found/i);

    // already voided
    firstMock.mockResolvedValueOnce({ id: "g1", status: "voided", balance: 1000 });
    await expect(
      voidGiftCard({ id: "g1", reason: "mistake", voidedBy: "admin" })
    ).rejects.toThrow(/already voided/i);

    // fully redeemed cannot be voided
    firstMock.mockResolvedValueOnce({ id: "g2", status: "redeemed", balance: 0 });
    await expect(
      voidGiftCard({ id: "g2", reason: "mistake", voidedBy: "admin" })
    ).rejects.toThrow(/fully redeemed/i);
  });

  it("redeemGiftCard refuses when receipt is not payable or card is invalid/empty", async () => {
    // receipt paid
    firstMock.mockResolvedValueOnce({ id: "r1", status: "paid", total: 10000, receipt_no: "R-1" });
    await expect(
      redeemGiftCard({ receiptId: "r1", code: "GC-1" })
    ).rejects.toThrow(/already been paid/i);

    // receipt void
    resetDb();
    firstMock.mockResolvedValueOnce({ id: "r2", status: "void", total: 10000, receipt_no: "R-2" });
    await expect(
      redeemGiftCard({ receiptId: "r2", code: "GC-1" })
    ).rejects.toThrow(/no longer payable/i);

    // invalid card (validateGiftCard returns null)
    resetDb();
    // First call: select receipt -> unpaid
    firstMock.mockResolvedValueOnce({ id: "r3", status: "unpaid", total: 10000, receipt_no: "R-3" });
    // Second call: select gift card by code -> not found
    firstMock.mockResolvedValueOnce(null);
    await expect(
      redeemGiftCard({ receiptId: "r3", code: "GC-NOPE" })
    ).rejects.toThrow(/invalid, expired or empty/i);
  });
});
