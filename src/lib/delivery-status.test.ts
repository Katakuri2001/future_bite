import { describe, expect, it } from "vitest";
import { DELIVERY_STATUSES, isValidDeliveryStatus } from "./db";

// Note: db.ts imports getCloudflareContext at module scope in some setups,
// but these exports are pure. If this import fails in test env, the test
// will surface it.
describe("delivery status validation", () => {
  it("accepts all supported delivery statuses", () => {
    for (const status of DELIVERY_STATUSES) {
      expect(isValidDeliveryStatus(status)).toBe(true);
    }
  });

  it("rejects unknown statuses", () => {
    expect(isValidDeliveryStatus("shipped")).toBe(false);
    expect(isValidDeliveryStatus("")).toBe(false);
    expect(isValidDeliveryStatus("DELIVERED")).toBe(false);
  });
});
