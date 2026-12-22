export const DELIVERY_STATUSES = [
  "pending",
  "preparing",
  "out_for_delivery",
  "delivered",
  "failed",
  "cancelled",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export function isValidDeliveryStatus(value: string): value is DeliveryStatus {
  return (DELIVERY_STATUSES as readonly string[]).includes(value);
}

export function normalizeDeliveryStatus(value: unknown): DeliveryStatus {
  return typeof value === "string" && isValidDeliveryStatus(value) ? value : "pending";
}
