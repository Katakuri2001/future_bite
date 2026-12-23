import { describe, it, expect } from "vitest";
import { canTransitionReceipt } from "./receipt-lifecycle";
import { pointsForAmount, tierForPoints } from "./db/loyalty";

// ---- Receipt/refund state rules ----
describe("receipt/refund state rules", () => {
  it("allows unpaid -> paid (settlement)", () => {
    expect(canTransitionReceipt("unpaid", "paid")).toBe(true);
  });

  it("allows unpaid -> void (cancel before money moves)", () => {
    expect(canTransitionReceipt("unpaid", "void")).toBe(true);
  });

  it("refuses voiding or refunding a paid receipt (money already taken)", () => {
    expect(canTransitionReceipt("paid", "void")).toBe(false);
    expect(canTransitionReceipt("paid", "refunded")).toBe(false);
    expect(canTransitionReceipt("paid", "unpaid")).toBe(false);
  });

  it("treats void as terminal", () => {
    expect(canTransitionReceipt("void", "paid")).toBe(false);
    expect(canTransitionReceipt("void", "unpaid")).toBe(false);
  });

  it("rejects unknown states", () => {
    expect(canTransitionReceipt("unknown", "paid")).toBe(false);
    expect(canTransitionReceipt("unpaid", "nonsense")).toBe(false);
  });
});

// ---- Loyalty points only on paid settlement (amount actually paid) ----
describe("loyalty points settlement invariants", () => {
  it("awards points per full 10,000 kyat of the amount actually paid", () => {
    expect(pointsForAmount(10000)).toBe(1);
    expect(pointsForAmount(39999)).toBe(3);
    expect(pointsForAmount(40000)).toBe(4);
  });

  it("awards no points for zero/negative/invalid amounts (nothing paid)", () => {
    expect(pointsForAmount(0)).toBe(0);
    expect(pointsForAmount(-5000)).toBe(0);
    expect(pointsForAmount(NaN)).toBe(0);
    expect(pointsForAmount(Infinity)).toBe(0);
  });

  it("reflects discount: points are based on discounted total, not gross", () => {
    const gross = 50000; // 5 points if no discount
    const discounted = gross - 10000; // guest actually paid 40,000
    expect(pointsForAmount(gross)).toBe(5);
    expect(pointsForAmount(discounted)).toBe(4);
  });

  it("derives tier from balance thresholds", () => {
    expect(tierForPoints(0)).toBe("Bronze");
    expect(tierForPoints(99)).toBe("Bronze");
    expect(tierForPoints(100)).toBe("Silver");
    expect(tierForPoints(200)).toBe("Gold");
    expect(tierForPoints(500)).toBe("Diamond");
  });
});
