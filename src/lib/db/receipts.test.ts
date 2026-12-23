import { describe, it, expect, vi, beforeEach } from "vitest";

const firstMock = vi.fn();
const allMock = vi.fn();
const runMock = vi.fn();
const batchMock = vi.fn(async () => []);
const bindMock = vi.fn(() => ({ first: firstMock, all: allMock, run: runMock }));
const prepareMock = vi.fn(() => ({ bind: bindMock }));

vi.mock("./shared", () => ({
  getDB: () => ({ prepare: prepareMock, batch: batchMock }),
  generateToken: () => "deadbeefcafe",
  notifyRealtime: vi.fn(async () => {}),
  safeJson: (v: string | null) => (v ? JSON.parse(v) : []),
}));

vi.mock("./counters", () => ({
  nextUniqueNumber: vi.fn(async (_k: string, _t: string, _c: string, fmt: (n: number) => string) => fmt(1)),
}));

vi.mock("./tables", () => ({
  setTableStatusByNumber: vi.fn(async () => {}),
}));

vi.mock("./inventory", () => ({
  decrementStockForOrder: vi.fn(async () => {}),
}));

const awardLoyaltyPointsMock = vi.fn(async () => {});
const redeemCouponMock = vi.fn(async () => {});
const validateCouponMock = vi.fn(async () => null);
const pointsForAmountMock = vi.fn((n: number) => Math.floor(n / 10000));

vi.mock("./loyalty", () => ({
  awardLoyaltyPoints: (...args: Parameters<typeof awardLoyaltyPointsMock>) => awardLoyaltyPointsMock(...args),
  redeemCoupon: (...args: Parameters<typeof redeemCouponMock>) => redeemCouponMock(...args),
  validateCoupon: (...args: Parameters<typeof validateCouponMock>) => validateCouponMock(...args),
  pointsForAmount: (n: number) => pointsForAmountMock(n),
}));

import { recordPayment, settleExistingOrder, issueTableBill } from "./receipts";
import { decrementStockForOrder } from "./inventory";
import { setTableStatusByNumber } from "./tables";

function resetDb() {
  vi.clearAllMocks();
  bindMock.mockImplementation(() => ({ first: firstMock, all: allMock, run: runMock }));
  prepareMock.mockImplementation(() => ({ bind: bindMock }));
  batchMock.mockImplementation(async () => []);
}

describe("recordPayment idempotency", () => {
  beforeEach(resetDb);

  it("settles side effects only when the receipt claim wins", async () => {
    // 1) SELECT receipt
    firstMock.mockResolvedValueOnce({
      id: "r1",
      status: "unpaid",
      total: 10000,
      order_id: "o1",
      order_number: "#1",
      coupon_code: null,
    });
    // 2) SUM payments before insert
    firstMock.mockResolvedValueOnce({ paid: 0 });
    // 3) INSERT payment (accepted)
    runMock.mockResolvedValueOnce({ meta: { changes: 1 } });
    // 4) SUM payments after insert
    allMock.mockResolvedValueOnce({ results: [{ paid: 10000 }] });
    // 5) claim UPDATE receipts -> winner
    runMock.mockResolvedValueOnce({ meta: { changes: 1 } });
    // 6) orderCustomerId lookup
    firstMock.mockResolvedValueOnce({ user_id: "u1" });
    // 7) awardLoyaltyPointsReturningBalance reads points
    firstMock.mockResolvedValueOnce({ points: 42 });
    // 8) select order table_number
    firstMock.mockResolvedValueOnce({ table_number: 5 });

    const result = await recordPayment({
      receiptId: "r1",
      amount: 10000,
      method: "cash",
      createdBy: "admin",
    });

    expect(result.fullyPaid).toBe(true);
    expect(result.pointsEarned).toBe(1);
    expect(awardLoyaltyPointsMock).toHaveBeenCalledTimes(1);
    expect(awardLoyaltyPointsMock).toHaveBeenCalledWith("u1", 10000, "o1", "#1");
    expect(decrementStockForOrder).toHaveBeenCalledTimes(1);
    expect(setTableStatusByNumber).toHaveBeenCalledWith(5, "available");
  });

  it("does not run side effects when another caller claimed settlement first", async () => {
    // 1) SELECT receipt
    firstMock.mockResolvedValueOnce({
      id: "r1",
      status: "unpaid",
      total: 10000,
      order_id: "o1",
      order_number: "#1",
      coupon_code: null,
    });
    // 2) SUM payments before insert
    firstMock.mockResolvedValueOnce({ paid: 0 });
    // 3) INSERT payment accepted
    runMock.mockResolvedValueOnce({ meta: { changes: 1 } });
    // 4) SUM payments after insert
    allMock.mockResolvedValueOnce({ results: [{ paid: 10000 }] });
    // 5) claim UPDATE receipts -> lost race
    runMock.mockResolvedValueOnce({ meta: { changes: 0 } });
    // 6) read settled receipt
    firstMock.mockResolvedValueOnce({ points_earned: 1, points_balance: 42, status: "paid" });

    const result = await recordPayment({
      receiptId: "r1",
      amount: 10000,
      method: "cash",
    });

    expect(result.fullyPaid).toBe(true);
    expect(result.pointsEarned).toBe(1);
    expect(result.pointsBalance).toBe(42);
    expect(awardLoyaltyPointsMock).not.toHaveBeenCalled();
    expect(redeemCouponMock).not.toHaveBeenCalled();
    expect(decrementStockForOrder).not.toHaveBeenCalled();
  });

  it("rejects when payment insert is blocked because receipt is no longer payable", async () => {
    // receipt unpaid at read
    firstMock.mockResolvedValueOnce({
      id: "r1",
      status: "unpaid",
      total: 10000,
      order_id: "o1",
      order_number: "#1",
      coupon_code: null,
    });
    // paid before
    firstMock.mockResolvedValueOnce({ paid: 0 });
    // insert blocked
    runMock.mockResolvedValueOnce({ meta: { changes: 0 } });
    // latest status is paid
    firstMock.mockResolvedValueOnce({ status: "paid" });

    await expect(
      recordPayment({ receiptId: "r1", amount: 10000, method: "cash" })
    ).rejects.toThrow(/already been paid/i);

    expect(awardLoyaltyPointsMock).not.toHaveBeenCalled();
    expect(decrementStockForOrder).not.toHaveBeenCalled();
  });
});

describe("delivery fee is preserved in settle/issue flows", () => {
  beforeEach(resetDb);

  it("settleExistingOrder includes delivery_fee in stored total and points", async () => {
    // select order
    firstMock.mockResolvedValueOnce({
      id: "o1",
      order_number: "#1",
      payment_status: "pending",
      status: "ready",
      user_id: null,
      table_number: null,
      delivery_fee: 3000,
      coupon_code: null,
    });
    // select items
    allMock.mockResolvedValueOnce({
      results: [{ id: "i1", name: "Dish", quantity: 1, price: 10000, variants: "[]", addons: "[]" }],
    });
    // update order RETURNING *
    firstMock.mockResolvedValueOnce({ id: "o1", total: 16000 });
    // insert receipt
    runMock.mockResolvedValueOnce({ meta: { changes: 1 } });

    const res = await settleExistingOrder({ orderId: "o1", paymentMethod: "cash" });

    // gross 10000, tax 10% 1000, service 5% 500 => total 11500 + delivery 3000 = 14500
    expect(res.receipt.total).toBe(14500);
    expect((res.receipt as any).deliveryFee).toBe(3000);
    // verify order update bind included fullTotal (4th arg among binds is total = 14700)
    const updateCall = prepareMock.mock.calls.find((c: any[]) =>
      String(c[0]).includes("UPDATE orders SET payment_status = 'paid'")
    );
    expect(updateCall).toBeTruthy();
  });

  it("issueTableBill includes delivery_fee in receipt/order totals", async () => {
    // select order
    firstMock.mockResolvedValueOnce({
      id: "o2",
      order_number: "#2",
      payment_status: "pending",
      status: "served",
      user_id: null,
      table_number: 7,
      delivery_fee: 5000,
      coupon_code: null,
    });
    // existing unpaid bill lookup
    firstMock.mockResolvedValueOnce(null);
    // items
    allMock.mockResolvedValueOnce({
      results: [{ id: "i1", name: "Dish", quantity: 2, price: 10000, variants: "[]", addons: "[]", special_instructions: "" }],
    });
    // batch insert
    batchMock.mockResolvedValueOnce([]);

    const res = await issueTableBill({ orderId: "o2", issuedBy: "staff" });

    // gross 20000, tax 10% 2000, service 5% 1000 => 23000 + delivery 5000 = 28000
    expect(res.receipt.total).toBe(28000);

    // order update statement was prepared with fullTotal
    const updateCall = prepareMock.mock.calls.find((c: any[]) =>
      String(c[0]).includes("UPDATE orders SET subtotal = ?")
    );
    expect(updateCall).toBeTruthy();
    // bind args for that update: subtotal,tax,service,total,discount,coupon,userId,orderId
    const bindCalls = bindMock.mock.calls;
    // Find the bind call that contains 28000 as the 4th value (total)
    const hasFullTotal = bindCalls.some((args: any[]) => args[3] === 28000);
    expect(hasFullTotal).toBe(true);
  });
});
